import { assert, describe, expect, expectTypeOf, it } from "vitest";
import {
  Blob,
  Closure,
  type DataObject,
  encodeObject,
  encodeSchema,
  type Link,
  LinkValue,
  Morphism,
  Morphisms,
  type SchemaObject,
  type ValueMap,
} from "../src/index.ts";
import { schemaTaking } from "./documents.ts";

type PlainData = { readonly text: string };
type LinkedData = { readonly body: LinkValue<unknown> };
type TitledData = { readonly title: string; readonly body: LinkValue<unknown> };

const plain: SchemaObject<PlainData> = encodeSchema({ title: "Plain", fields: { text: { type: "string" } } });
const linked: SchemaObject<LinkedData> = encodeSchema({ title: "Linked", fields: { body: { type: "link" } } });
const linkedAgain: SchemaObject<LinkedData> = encodeSchema({
  title: "Linked again",
  fields: { body: { type: "link" } },
});
const titled: SchemaObject<TitledData> = encodeSchema({
  title: "Titled",
  fields: { title: { type: "string" }, body: { type: "link" } },
});

const textBlob = (text: string) => new Blob(new TextEncoder().encode(text));

const plainToLinked = new Morphism(plain, linked, ({ root }) => {
  const body = textBlob(root.data.text);
  return new Closure(encodeObject(linked, { body: new LinkValue(body.link) }), [body, ...linked.blobs]);
});
const linkedToTitled = new Morphism(
  linked,
  titled,
  ({ root, blobs }) =>
    new Closure(encodeObject(titled, { title: "untitled", body: root.data.body }), [
      ...blobs.values(),
      ...titled.blobs,
    ]),
);
const linkedToPlain = new Morphism(linked, plain, (closure) => {
  const body = closure.get(closure.root.data.body.link);
  assert.exists(body);
  return new Closure(encodeObject(plain, { text: new TextDecoder().decode(body.bytes) }), plain.blobs);
});
const linkedAgainToTitled = new Morphism(
  linkedAgain,
  titled,
  ({ root, blobs }) =>
    new Closure(encodeObject(titled, { title: "again", body: root.data.body }), [...blobs.values(), ...titled.blobs]),
);

const closureOf = <F extends ValueMap>(root: DataObject<F>, ...blobs: Blob[]) =>
  new Closure(root, [...blobs, ...root.schema.blobs]);
const linksIn = (closure: Closure<DataObject>) => new Set(closure.blobs.keys());
const linksOf = (...blobs: Blob[]) => new Set<Link<unknown>>(blobs.map(({ link }) => link));

const hello = encodeObject(plain, { text: "hello" });
const helloText = textBlob("hello");
const linkedHello = encodeObject(linked, { body: new LinkValue(helloText.link) });

describe("a morphism", () => {
  it("maps the closure of an object of its source to the closure of an object of its target", () => {
    const image = plainToLinked.mapClosure(closureOf(hello));
    expect(image.root.link).toBe(linkedHello.link);
    expect(linksIn(image)).toEqual(linksOf(linkedHello, helloText, ...linked.blobs));
  });

  it("maps a closure by what the object links to", () => {
    const image = linkedToPlain.mapClosure(closureOf(linkedHello, helloText));
    expect(image.root.link).toBe(hello.link);
    expect(linksIn(image)).toEqual(linksOf(hello, ...plain.blobs));
  });

  it("refuses a closure of an object written to a schema other than its source", () => {
    expect(() => plainToLinked.mapClosure(closureOf(linkedHello, helloText))).toThrow(
      `the object is written to ${linked.link}, not to ${plain.link}`,
    );
  });

  it("refuses an image written to a schema other than its target, of the same fields", () => {
    const toLinkedAgain = new Morphism(plain, linked, ({ root }) => {
      const body = textBlob(root.data.text);
      return new Closure(encodeObject(linkedAgain, { body: new LinkValue(body.link) }), [body, ...linkedAgain.blobs]);
    });
    expect(() => toLinkedAgain.mapClosure(closureOf(hello))).toThrow(
      `the image of ${hello.link} is written to ${linkedAgain.link}, not to ${linked.link}`,
    );
  });

  it("from any source is, to the compiler, a morphism from any value map", () => {
    expectTypeOf(plainToLinked).toExtend<Morphism<ValueMap, LinkedData>>();
  });
});

describe("a morphism followed by another", () => {
  const plainToTitled = plainToLinked.followedBy(linkedToTitled);

  it("maps from the source of the first to the target of the second", () => {
    expect(plainToTitled.source).toBe(plain);
    expect(plainToTitled.target).toBe(titled);
  });

  it("gives the image that the second gives of the image of the first", () => {
    const image = plainToTitled.mapClosure(closureOf(hello));
    const imageInTurn = linkedToTitled.mapClosure(plainToLinked.mapClosure(closureOf(hello)));
    expect(image.root.link).toBe(imageInTurn.root.link);
    expect(linksIn(image)).toEqual(linksIn(imageInTurn));
  });

  it("keeps a blob that the first made where the image of the second still links to it", () => {
    const image = plainToTitled.mapClosure(closureOf(hello));
    expect(image.get(helloText.link)?.bytes).toEqual(helloText.bytes);
  });

  it("is refused where the second maps from another schema than the target of the first, of the same fields", () => {
    expect(() => plainToLinked.followedBy(linkedAgainToTitled)).toThrow(
      `a morphism from ${linkedAgain.link} cannot follow one to ${linked.link}`,
    );
  });
});

describe("morphisms", () => {
  const toTitled = new Morphisms(titled, [linkedToTitled, plainToLinked.followedBy(linkedToTitled)]);

  it("map the closure of each object with the morphism from the schema it names", () => {
    const fromPlain = toTitled.mapClosure(closureOf(hello));
    const fromLinked = toTitled.mapClosure(closureOf(linkedHello, helloText));
    expect(fromPlain.root.data).toEqual({ title: "untitled", body: new LinkValue(helloText.link) });
    expect(fromLinked.root.link).toBe(fromPlain.root.link);
  });

  it("give the closure of an object of their target with the same object and blobs", () => {
    const titledHello = closureOf(
      encodeObject(titled, { title: "hello", body: new LinkValue(helloText.link) }),
      helloText,
    );
    const image = toTitled.mapClosure(titledHello);
    expect(image.root.link).toBe(titledHello.root.link);
    expect(linksIn(image)).toEqual(linksIn(titledHello));
  });

  it("give the morphism from a schema by its link, and none from their target or a schema not theirs", () => {
    expect(toTitled.morphismFrom(linked.link)).toBe(linkedToTitled);
    expect(toTitled.morphismFrom(titled.link)).toBeUndefined();
    expect(toTitled.morphismFrom(linkedAgain.link)).toBeUndefined();
  });

  it("refuse a closure of an object written to a schema not theirs", () => {
    const other = schemaTaking("text");
    const object = encodeObject(other, { text: "hello" });
    expect(() => toTitled.mapClosure(closureOf(object))).toThrow(`${other.link} is not a schema mapped here`);
  });

  it("refuse two morphisms from one schema", () => {
    expect(() => new Morphisms(titled, [linkedToTitled, linkedToTitled])).toThrow(
      `${linked.link} is given two morphisms`,
    );
  });

  it("refuse a morphism to another schema than their target, of the same fields", () => {
    expect(() => new Morphisms(linkedAgain, [plainToLinked])).toThrow(
      `the morphism from ${plain.link} maps to ${linked.link}, not to ${linkedAgain.link}`,
    );
  });

  it("refuse a morphism from their target", () => {
    const linkedToLinked = new Morphism(linked, linked, (closure) => closure);
    expect(() => new Morphisms(linked, [linkedToLinked])).toThrow(
      `${linked.link} is the target, and the closure of its object is given as it is`,
    );
  });
});
