import { hexToBytes } from "@noble/hashes/utils.js";
import { describe, expect, expectTypeOf, it } from "vitest";
import {
  AbsentBlob,
  Bytes,
  Closure,
  encodeObject,
  encodeSchema,
  type Link,
  LinkValue,
  type TypedObject,
  type UntypedObject,
} from "../src/index.ts";

const pointer = encodeSchema({ title: "Pointer", fields: { to: { type: "link" } } });
const pointerTo = (link: Link<unknown>) => encodeObject(pointer, { to: new LinkValue(link) });
const readerOf = (...blobs: Bytes<unknown>[]) => new Map(blobs.map((blob) => [blob.link, blob] as const));

const elsewhere = pointerTo(pointer.link);
const text = new Bytes(new TextEncoder().encode(`see ${elsewhere.link}`));
const inner = pointerTo(text.link);
const outer = pointerTo(inner.link);
const reader = readerOf(outer, inner, text, elsewhere, ...pointer.blobs);

describe("the closure of an object", () => {
  it("holds the object, what it links to and theirs in turn, its schema and the schema root", async () => {
    const closure = await Closure.readFrom(reader, outer.link);
    expect(closure.root.link).toBe(outer.link);
    expect(new Set(closure.blobs.keys())).toEqual(
      new Set([outer, inner, text, ...pointer.blobs].map(({ link }) => link)),
    );
  });

  it("gives a blob in it for the link, and none for a blob the reader holds outside it", async () => {
    const closure = await Closure.readFrom(reader, outer.link);
    expect(closure.get(text.link)?.bytes).toEqual(text.bytes);
    expect(closure.get(elsewhere.link)).toBeUndefined();
  });

  it("follows the links of an object whose data is not a map", async () => {
    // why: written out by hand, as nothing in the package writes data that is not a map of fields.
    const linkHex = (link: Link<unknown>) => `da656f66215820${link.slice("sha256:".length)}`;
    const listing = new Bytes(hexToBytes(`da656f663f82${linkHex(pointer.link)}81${linkHex(inner.link)}`));
    const closure = await Closure.readFrom(readerOf(listing, inner, text, ...pointer.blobs), listing.link);
    expect(new Set(closure.blobs.keys())).toEqual(
      new Set([listing, inner, text, ...pointer.blobs].map(({ link }) => link)),
    );
  });

  it("is refused for a blob that is not an object", async () => {
    await expect(Closure.readFrom(reader, text.link)).rejects.toThrow(
      `${text.link} is not an object, and only an object has a closure`,
    );
  });

  it("is refused where the reader gives no blob for a link in it, by an error that has the link", async () => {
    const reading = Closure.readFrom(readerOf(outer, ...pointer.blobs), outer.link);
    await expect(reading).rejects.toBeInstanceOf(AbsentBlob);
    await expect(reading).rejects.toMatchObject({ link: inner.link });
  });

  it("is, to the compiler, what `readFrom` made and no object that holds each public member of one", () => {
    expectTypeOf<Pick<Closure<UntypedObject>, keyof Closure<UntypedObject>>>().not.toExtend<Closure<UntypedObject>>();
  });

  it("of a typed object is, to the compiler, a closure of an untyped one", () => {
    expectTypeOf<Closure<TypedObject>>().toExtend<Closure<UntypedObject>>();
  });
});
