import { assert, describe, expect, expectTypeOf, it } from "vitest";
import {
  Blob,
  Closure,
  DataObject,
  encodeObject,
  encodeSchema,
  type Link,
  type LinkItem,
  LinkValue,
  Morphism,
  Morphisms,
  ObjectValue,
  objectFormat,
  SchemaObject,
  schemaRoot,
  TaggedObject,
} from "../src/index.ts";
import { schemaTaking } from "./documents.ts";

const plain = encodeSchema({ title: "Plain", fields: { text: { type: "string" } } });
const linked = encodeSchema({ title: "Linked", fields: { body: { type: "link" } } });
const linkedPlain: SchemaObject<{
  readonly title: "Linked";
  readonly fields: { readonly body: LinkItem<DataObject<typeof plain>> };
}> = new SchemaObject(linked);
const linkedNoted = encodeSchema({
  title: "Linked",
  fields: { body: { type: "link" }, note: { type: "string", optional: true } },
});
const titled = encodeSchema({ title: "Titled", fields: { title: { type: "string" }, body: { type: "link" } } });

const textBlob = (text: string) => new Blob(new TextEncoder().encode(text));

const plainToLinked = new Morphism(plain, linked, ({ root }) => {
  const body = textBlob(root.data.text);
  return new Closure(encodeObject(linked, { body: new LinkValue(body) }), [body, linked, schemaRoot]);
});
const linkedToTitled = new Morphism(
  linked,
  titled,
  ({ root, blobs }) =>
    new Closure(encodeObject(titled, { title: "untitled", body: root.data.body }), [
      ...blobs.values(),
      titled,
      schemaRoot,
    ]),
);
const linkedToPlain = new Morphism(linked, plain, (closure) => {
  const body = closure.get(closure.root.data.body.link);
  assert.exists(body);
  return new Closure(encodeObject(plain, { text: new TextDecoder().decode(body.bytes) }), [plain, schemaRoot]);
});
const plainToLinkedNoted = new Morphism(plain, linkedNoted, ({ root }) => {
  const body = textBlob(root.data.text);
  return new Closure(encodeObject(linkedNoted, { body: new LinkValue(body) }), [body, linkedNoted, schemaRoot]);
});

const closureOf = <S extends SchemaObject>(root: DataObject<S>, ...blobs: Blob[]) =>
  new Closure(root, [...blobs, root.schema, schemaRoot]);
const linksOf = (...blobs: Blob[]) => new Set<Link<unknown>>(blobs.map(({ link }) => link));

const hello = encodeObject(plain, { text: "hello" });
const helloText = textBlob("hello");
const linkedHello = encodeObject(linked, { body: new LinkValue(helloText) });
const linkedNotedHello = encodeObject(linkedNoted, { body: new LinkValue(helloText) });

describe("a morphism", () => {
  it("maps the closure of an object of its source to the closure of an object of its target", () => {
    const image = plainToLinked.mapClosure(closureOf(hello));
    expect(image.root.link).toBe(linkedHello.link);
    expect(new Set(image.blobs.keys())).toEqual(linksOf(linkedHello, helloText, linked, schemaRoot));
  });

  it("maps a closure by what the object links to", () => {
    const image = linkedToPlain.mapClosure(closureOf(linkedHello, helloText));
    expect(image.root.link).toBe(hello.link);
    expect(new Set(image.blobs.keys())).toEqual(linksOf(hello, plain, schemaRoot));
  });

  it("refuses the closure of an object written to a schema of other fields than its source, also at compile time", () => {
    // @ts-expect-error: an object of Linked holds no text.
    expect(() => plainToLinked.mapClosure(closureOf(linkedHello, helloText))).toThrow(
      `${linkedHello.link} is written to ${linked.link}, not to ${plain.link}`,
    );
  });

  it("refuses the closure of an object written to a schema of another title than its source, also at compile time", () => {
    const quoted = encodeSchema({ title: "Quoted", fields: { body: { type: "link" } } });
    const quotedHello = encodeObject(quoted, { body: new LinkValue(helloText) });
    // @ts-expect-error: an object of Quoted is not one of Linked, though both hold the same fields.
    expect(() => linkedToTitled.mapClosure(closureOf(quotedHello, helloText))).toThrow(
      `${quotedHello.link} is written to ${quoted.link}, not to ${linked.link}`,
    );
  });

  it("refuses the closure of an object written to a schema that the compiler takes for its source, of the same title and a field more", () => {
    expect(() => linkedToTitled.mapClosure(closureOf(linkedNotedHello, helloText))).toThrow(
      `${linkedNotedHello.link} is written to ${linkedNoted.link}, not to ${linked.link}`,
    );
  });

  it("refuses an image written to a schema that the compiler takes for its target", () => {
    const toLinkedNoted = new Morphism(plain, linked, (closure) => plainToLinkedNoted.mapClosure(closure));
    expect(() => toLinkedNoted.mapClosure(closureOf(hello))).toThrow(
      `the image of ${hello.link} is written to ${linkedNoted.link}, not to ${linked.link}`,
    );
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
    expect(new Set(image.blobs.keys())).toEqual(new Set(imageInTurn.blobs.keys()));
  });

  it("keeps a blob that the first made where the image of the second still links to it", () => {
    const image = plainToTitled.mapClosure(closureOf(hello));
    expect(image.get(helloText.link)?.bytes).toEqual(helloText.bytes);
  });

  it("is refused where the second maps from another schema than the target of the first, one that the compiler takes for it", () => {
    expect(() => plainToLinkedNoted.followedBy(linkedToTitled)).toThrow(
      `a morphism from ${linked.link} cannot follow one to ${linkedNoted.link}`,
    );
  });

  it("is made where the target of the first types a link more narrowly than the source of the second does", () => {
    const plainToLinkedPlain = new Morphism(
      plain,
      linkedPlain,
      ({ root, blobs }) =>
        new Closure(encodeObject(linkedPlain, { body: new LinkValue(root) }), [
          ...blobs.values(),
          linkedPlain,
          schemaRoot,
        ]),
    );
    const composed = plainToLinkedPlain.followedBy(linkedToTitled);
    expectTypeOf(composed).toEqualTypeOf<Morphism<typeof plain, typeof titled>>();
    expect(composed.mapClosure(closureOf(hello)).root.data.body.link).toBe(hello.link);
  });

  it("is refused at compile time where the source of the second types a link more narrowly than the target of the first does", () => {
    const linkedPlainToPlain = new Morphism(linkedPlain, plain, (closure) => {
      const body = closure.get(closure.root.data.body.link);
      assert.instanceOf(body, TaggedObject);
      return new Closure(new DataObject(body, plain), closure.blobs.values());
    });
    // @ts-expect-error: the first gives a link to any blob, and the second takes a link to an object of Plain.
    plainToLinked.followedBy(linkedPlainToPlain);
  });
});

describe("morphisms", () => {
  const fromLinked = new Morphisms(titled).adding(linkedToTitled);
  const toTitled = fromLinked.adding(plainToLinked.followedBy(linkedToTitled));

  it("map the closure of each object with the morphism from the schema it names", async () => {
    const fromPlain = toTitled.mapClosure(await Closure.readFrom<TaggedObject>(hello));
    const fromLinkedHello = toTitled.mapClosure(closureOf(linkedHello, helloText));
    expect(fromPlain.root.data).toEqual({ title: "untitled", body: new LinkValue(helloText) });
    expect(fromLinkedHello.root.link).toBe(fromPlain.root.link);
  });

  it("give the closure of an object of their target with the same object and blobs", () => {
    const titledHello = closureOf(encodeObject(titled, { title: "hello", body: new LinkValue(helloText) }), helloText);
    const image = toTitled.mapClosure(titledHello);
    expect(image.root.link).toBe(titledHello.root.link);
    expect(new Set(image.blobs.keys())).toEqual(new Set(titledHello.blobs.keys()));
  });

  it("are left as they were by adding a morphism", () => {
    expect(() => fromLinked.mapClosure(closureOf(hello))).toThrow(`${plain.link} is not a schema mapped here`);
  });

  it("map, within a morphism from a schema they do not map, the image of a morphism to one they map", () => {
    const plainToTitled = new Morphism(plain, titled, (closure) =>
      fromLinked.mapClosure(plainToLinked.mapClosure(closure)),
    );
    const image = fromLinked.adding(plainToTitled).mapClosure(closureOf(hello));
    expect(image.root.data).toEqual({ title: "untitled", body: new LinkValue(helloText) });
  });

  it("refuse a closure of an object written to a schema not theirs", () => {
    const other = schemaTaking("text");
    const object = encodeObject(other, { text: "hello" });
    expect(() => toTitled.mapClosure(closureOf(object))).toThrow(`${other.link} is not a schema mapped here`);
  });

  it("refuse an object whose data does not fit the schema it names, whether a source or their target", () => {
    const misfitOf = (schema: SchemaObject) =>
      new Closure(new TaggedObject(new Blob(objectFormat.encode(new ObjectValue(schema.link, {}))), new Map()), [
        schema,
        schemaRoot,
      ]);
    expect(() => toTitled.mapClosure(misfitOf(linked))).toThrow("the data does not fit its schema");
    expect(() => toTitled.mapClosure(misfitOf(titled))).toThrow("the data does not fit its schema");
  });

  it("refuse two morphisms from one schema", () => {
    expect(() => fromLinked.adding(linkedToTitled)).toThrow(`${linked.link} is given two morphisms`);
  });

  it("refuse a morphism to another schema than their target, one that the compiler takes for it", () => {
    expect(() => new Morphisms(linked).adding(plainToLinkedNoted)).toThrow(
      `the morphism from ${plain.link} maps to ${linkedNoted.link}, not to ${linked.link}`,
    );
  });

  it("refuse a morphism from their target", () => {
    const linkedToLinked = new Morphism(linked, linked, (closure) => closure);
    expect(() => new Morphisms(linked).adding(linkedToLinked)).toThrow(
      `${linked.link} is the target, and the closure of its object is given as it is`,
    );
  });

  it("refuse, at compile time, a morphism to a target whose type lacks a field their target requires", () => {
    const readTitled = new SchemaObject(new Blob(titled.bytes));
    const toReadTitled = new Morphism(
      linked,
      readTitled,
      ({ root, blobs }) =>
        new Closure(encodeObject(readTitled, { title: "read", body: root.data.body }), [
          ...blobs.values(),
          readTitled,
          schemaRoot,
        ]),
    );
    // @ts-expect-error: a schema read from its bytes tells the compiler none of its fields.
    new Morphisms(titled).adding(toReadTitled);
  });

  it("map each closure to a closure of the type of their target", () => {
    expectTypeOf(toTitled.mapClosure).returns.toEqualTypeOf<Closure<DataObject<typeof titled>>>();
  });
});
