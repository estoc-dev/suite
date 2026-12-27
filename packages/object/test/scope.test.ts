import { assert, describe, expect, it } from "vitest";
import {
  AbsentLinkedBlob,
  BareLink,
  type Blob,
  DecodedObject,
  decodeBlob,
  ExtendedScope,
  emptyScope,
  encodeSchema,
  type Link,
  ObjectValue,
  objectFormat,
  Reference,
  Scope,
  schemaRoot,
  TaggedObject,
} from "../src/index.ts";

const blob = decodeBlob(new TextEncoder().encode("a blob"));
const other = decodeBlob(new TextEncoder().encode("another"));
const sameBytes = decodeBlob(blob.bytes);

const pointer = encodeSchema({ title: "Pointer", fields: { to: { type: "link" } } });
const pointerTo = (link: Link<unknown>) =>
  new DecodedObject(objectFormat.encode(new ObjectValue(pointer.link, { to: new BareLink(link) })));
const inner = pointerTo(blob.link);
const outer = pointerTo(inner.link);

function scopeTellingReads(blobs: readonly Blob[]) {
  const held = new Map(blobs.map((held) => [held.link, held]));
  const linksRead: Link<unknown>[] = [];
  const scope = new Scope(async (link) => {
    linksRead.push(link);
    return held.get(link);
  });
  return { scope, linksRead };
}

async function readObjectAt(link: Link<unknown>, scope: Scope): Promise<TaggedObject> {
  const read = await new Reference(link, scope).read();
  assert.instanceOf(read, TaggedObject);
  return read;
}

describe("the blob at a link", () => {
  const scope = new Scope(async (link) => (link === blob.link || link === other.link ? blob : undefined));

  it("is the one that the scope gives, or none", async () => {
    expect(await scope.get(blob.link)).toBe(blob);
    expect(await emptyScope.get(blob.link)).toBeUndefined();
  });

  it("is refused where the link does not name it", async () => {
    await expect(scope.get(other.link)).rejects.toThrow(`the blob given for ${other.link} is another blob`);
  });
});

describe("a scope joined with another", () => {
  it("gives the blobs of both, and for a link that both give a blob for, that of the scope it is joined with", async () => {
    const lower = await emptyScope.readExtended([blob, other]);
    const joined = lower.joinedWith(await emptyScope.readExtended([sameBytes]));
    expect(await joined.get(other.link)).toBe(other);
    expect(await joined.get(blob.link)).toBe(sameBytes);
    expect(await joined.get(pointer.link)).toBeUndefined();
  });
});

describe("a scope read extended with blobs", () => {
  it("gives the blobs, whose objects read what they link to of the scope as well", async () => {
    const lower = await emptyScope.readExtended([inner, blob, pointer, schemaRoot]);
    const extended = await lower.readExtended([outer]);
    const innerRead = await (await readObjectAt(outer.link, extended)).readLinkedBlob(inner.link);
    assert.instanceOf(innerRead, TaggedObject);
    expect(await innerRead.readLinkedBlob(blob.link)).toBe(blob);
  });

  it("is refused where an object among the blobs links to a blob that is not among them and that the scope does not give", async () => {
    const lower = await emptyScope.readExtended([pointer, schemaRoot]);
    const reading = lower.readExtended([outer, inner]);
    await expect(reading).rejects.toBeInstanceOf(AbsentLinkedBlob);
    await expect(reading).rejects.toMatchObject({ link: blob.link, linkingObject: inner.link });
  });

  it("is refused only once each blob that the scope is asked for is read, though the reading of one has failed", async () => {
    const lower = await emptyScope.readExtended([inner, blob, pointer, schemaRoot]);
    const laterRead = Promise.withResolvers<void>();
    const scope = new Scope(async (link) => {
      if (link === inner.link) throw new Error("the blob cannot be read");
      if (link === pointer.link) await laterRead.promise;
      return lower.get(link);
    });
    let isOver = false;
    const reading = scope.readExtended([outer]).finally(() => {
      isOver = true;
    });
    const refusal = expect(reading).rejects.toThrow("the blob cannot be read");
    await new Promise((resolve) => setTimeout(resolve));
    expect(isOver).toBe(false);
    laterRead.resolve();
    await refusal;
  });

  it("asks the scope for the links that lead out of the blobs, and not for what the blobs there link to", async () => {
    const { scope, linksRead } = scopeTellingReads([inner, blob, pointer, schemaRoot]);
    await scope.readExtended([outer]);
    expect(linksRead.toSorted()).toEqual([inner.link, pointer.link].toSorted());
  });

  it("is extended again, and an object there reads a blob of each extension and of the scope under them", async () => {
    const lowest = await emptyScope.readExtended([blob, pointer, schemaRoot]);
    const middle = await lowest.readExtended([inner]);
    const outermost = pointerTo(outer.link);
    const highest = await middle.readExtended([outermost, outer]);
    const outerRead = await (await readObjectAt(outermost.link, highest)).readLinkedBlob(outer.link);
    assert.instanceOf(outerRead, TaggedObject);
    const innerRead = await outerRead.readLinkedBlob(inner.link);
    assert.instanceOf(innerRead, TaggedObject);
    expect(await innerRead.readLinkedBlob(blob.link)).toBe(blob);
  });
});

describe("a scope extended with blobs", () => {
  it("gives each of the blobs for its link, and does not ask the scope for it", async () => {
    const { scope: lowerScope, linksRead } = scopeTellingReads([sameBytes]);
    expect(await new ExtendedScope(lowerScope, [blob]).get(blob.link)).toBe(blob);
    expect(linksRead).toEqual([]);
  });

  it("gives what the scope gives for a link of none of the blobs, and none where the scope gives none", async () => {
    const scope = new ExtendedScope(new ExtendedScope(emptyScope, [other]), [blob]);
    expect(await scope.get(other.link)).toBe(other);
    expect(await new ExtendedScope(emptyScope, [blob]).get(other.link)).toBeUndefined();
  });

  it("is refused a blob that the scope gives for a link that does not name it", async () => {
    const scope = new ExtendedScope(new Scope(async () => blob), []);
    await expect(scope.get(other.link)).rejects.toThrow(`the blob given for ${other.link} is another blob`);
  });
});
