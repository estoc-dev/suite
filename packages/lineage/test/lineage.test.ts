import {
  BareLink,
  type Blob,
  Closure,
  DecodedObject,
  ExtendedScope,
  encodeObject,
  ObjectValue,
  objectFormat,
  Reference,
  type Scope,
  schemaRoot,
  TaggedObject,
} from "@estoc/object";
import { link, optional, schema, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import { Lineage, type LineageNodeObject, lineageNodeSchema, readLineage } from "../src/index.ts";

const noBlobs: Scope = { get: async () => undefined };

const note = schema("Note", { text: string() });
const first = encodeObject(note, { text: "first" });
const second = encodeObject(note, { text: "second" });
const third = encodeObject(note, { text: "third" });
const linksOf = (blobs: Iterable<Blob>) => Array.from(blobs, (blob) => blob.link);
const readClosureBlobs = async (object: TaggedObject) => [...(await Closure.readFrom(object)).blobs.values()];
const nodeSchemaTitled = <const T extends string>(title: T) =>
  schema(title, { previous: optional(link<LineageNodeObject>()), item: link() });

describe("a lineage", () => {
  it("is refused when its head does not name the lineage it is given as previous", () => {
    const trunk = Lineage.startingWith(first);
    const branch = trunk.appending(second);
    expect(() => new Lineage(branch.object, Lineage.startingWith(third))).toThrow("does not follow");
    expect(() => new Lineage(branch.object, undefined)).toThrow("does not follow");
    expect(() => new Lineage(trunk.object, Lineage.startingWith(third))).toThrow("does not follow");
  });

  it("is refused when its head is written to another schema of the same fields", () => {
    const trunk = Lineage.startingWith(first);
    const head = encodeObject(nodeSchemaTitled("Draft Node"), {
      previous: Reference.fromBlob(trunk.object),
      item: Reference.fromBlob(second),
    });
    // @ts-expect-error: an object of Draft Node is not one of Lineage Node.
    expect(() => new Lineage(head, trunk)).toThrow(`is written to ${head.type}, not to ${lineageNodeSchema.link}`);
  });

  it("takes a head written to a Lineage Node schema built apart, whose link is the same", async () => {
    const trunk = Lineage.startingWith(first);
    const head = encodeObject(nodeSchemaTitled("Lineage Node"), {
      previous: Reference.fromBlob(trunk.object),
      item: Reference.fromBlob(second),
    });
    const lineage = new Lineage(head, trunk).appending(first);
    expect(lineage.link).toBe(trunk.appending(second).appending(first).link);
    expect((await readLineage(lineage.object)).items).toEqual([first.link, second.link, first.link]);
  });

  it("reads as its closure its nodes, the closure of its schema and the closures of its items", async () => {
    const lineage = Lineage.startingWith(first).appending(second).appending(second);
    expect(new Set(linksOf(await readClosureBlobs(lineage.object)))).toEqual(
      new Set(linksOf([...lineage.nodes, lineageNodeSchema, schemaRoot, first, second, note, schemaRoot])),
    );
  });
});

describe("a lineage started with an item", () => {
  it("is one node, its first and its head, which names no node before it", () => {
    const lineage = Lineage.startingWith(first);
    expect(lineage.nodes).toEqual([lineage.object]);
    expect(lineage.first).toBe(lineage.object);
    expect(lineage.previous).toBeUndefined();
    expect(lineage.object.data).toEqual({ item: Reference.fromBlob(first) });
    expect(lineage.items).toEqual([first.link]);
  });

  it("has the first node of every lineage started with that item", () => {
    const lineage = Lineage.startingWith(first).appending(second);
    expect(Lineage.startingWith(first).first.link).toBe(lineage.first.link);
    expect(Lineage.startingWith(second).first.link).not.toBe(lineage.first.link);
  });
});

describe("appending an item", () => {
  it("has the lineage it appends to as previous, whose head its own head names", () => {
    const initialLineage = Lineage.startingWith(first);
    const extendedLineage = initialLineage.appending(second);
    expect(extendedLineage.previous).toBe(initialLineage);
    expect(linksOf(extendedLineage.nodes)).toEqual([initialLineage.link, extendedLineage.link]);
    expect(extendedLineage.first).toBe(initialLineage.first);
    expect(extendedLineage.object.data).toEqual({
      previous: Reference.fromBlob(initialLineage.object),
      item: Reference.fromBlob(second),
    });
    expect(extendedLineage.items).toEqual([first.link, second.link]);
  });

  it("leaves the lineage it appends to as it is", () => {
    const lineage = Lineage.startingWith(first);
    lineage.appending(second);
    expect(lineage.nodes).toEqual([lineage.object]);
    expect(lineage.items).toEqual([first.link]);
  });

  it("forks two lineages from one head, which share the nodes up to it", () => {
    const trunk = Lineage.startingWith(first).appending(second);
    const branch = trunk.appending(third);
    const otherBranch = trunk.appending(first);
    expect(linksOf(branch.nodes).slice(0, 2)).toEqual(linksOf(trunk.nodes));
    expect(linksOf(otherBranch.nodes).slice(0, 2)).toEqual(linksOf(trunk.nodes));
    expect(branch.link).not.toBe(otherBranch.link);
  });

  it("puts an item appended twice in two nodes, and keeps both in items", () => {
    const lineage = Lineage.startingWith(first).appending(second).appending(second);
    expect(new Set(linksOf(lineage.nodes)).size).toBe(3);
    expect(lineage.items).toEqual([first.link, second.link, second.link]);
  });
});

describe("reading a lineage", () => {
  it("gives back the nodes and items of one built by appending, from its closure", async () => {
    const builtLineage = Lineage.startingWith(first).appending(second).appending(third);
    const loadedLineage = await readLineage((await Closure.readFrom(builtLineage.object)).root);
    expect(loadedLineage.previous?.link).toBe(builtLineage.previous?.link);
    expect(linksOf(loadedLineage.nodes)).toEqual(linksOf(builtLineage.nodes));
    expect(loadedLineage.first.link).toBe(builtLineage.first.link);
    expect(loadedLineage.items).toEqual(builtLineage.items);
  });

  it("refuses a lineage when the scope gives no blob for a node on the way", async () => {
    const middle = Lineage.startingWith(first).appending(second);
    const lineage = middle.appending(third);
    const blobs = new ExtendedScope(
      noBlobs,
      (await readClosureBlobs(lineage.object)).filter(({ link }) => link !== middle.link),
    );
    await expect(readLineage(new TaggedObject(new DecodedObject(lineage.object.bytes), blobs))).rejects.toThrow(
      `no blob is given for ${middle.link}`,
    );
  });

  it("refuses a lineage whose previous names an object of another schema", async () => {
    const head = new DecodedObject(
      objectFormat.encode(
        new ObjectValue(lineageNodeSchema.link, {
          previous: new BareLink(first.link),
          item: new BareLink(second.link),
        }),
      ),
    );
    const blobs = new ExtendedScope(noBlobs, [lineageNodeSchema, schemaRoot, first, note]);
    await expect(readLineage(new TaggedObject(head, blobs))).rejects.toThrow(
      `the object is written to ${note.link}, not to ${lineageNodeSchema.link}`,
    );
  });
});
