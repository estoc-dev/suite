import {
  blobsOf,
  decodeObject,
  type EncodedObject,
  encodeObject,
  type Link,
  LinkValue,
  linkOf,
  ObjectValue,
  objectFormat,
  readObjectFitting,
  rootSchema,
  type Schema,
} from "@estoc/object";
import { array, integer, link, optional, schema, string } from "@estoc/schema";
import { BlobsBackend, recordSchema, Store } from "@estoc/store";
import { afterEach, assert, describe, expect, expectTypeOf, it, vi } from "vitest";
import { memoryDatabase } from "../../store/test/databases.ts";
import {
  anyMemberObject,
  CollectionQueryable,
  heldBlobs,
  heldObjectSchema,
  heldObjects,
  indexOver,
  linkedBlob,
  memberObjectOf,
  recordedStatements,
  type UniformCollection,
  type ValuePath,
} from "../src/index.ts";
import { mappingNamed, mappingTaking } from "../src/mapping.ts";
import { failuresOf, functionGiving, functionsMade, indexOverObjects, recordedStatementsIn } from "./objects.ts";

const place = schema("Place", { city: string() });
const person = schema("Person", { name: string(), home: link(), nickname: optional(string()) });
const card = schema("Card", { title: string(), owner: link(), tags: array(string()) });
const schemas = [place, person, card].flatMap(({ blobs }) => blobs);

const cardRow = schema("Card Row", { card: link(), title: string(), owner: link() });
const titled = schema("Titled", { title: string() });

const memberCard = memberObjectOf(card);
const cardPaths = { card: memberCard.link, title: memberCard.field("title"), owner: memberCard.field("owner") };
const cardRows = recordedStatements.rowsTaking(cardRow, cardPaths);

const lisbon = encodeObject(place, { city: "Lisbon" });
const ada = encodeObject(person, { name: "Ada", home: new LinkValue(lisbon.link) });
const cardOf = (title: string, owned: Link<unknown> = ada.link) =>
  encodeObject(card, { title, owner: new LinkValue(owned), tags: [] });
const closure = [lisbon.bytes, ada.bytes, ...schemas];

async function queryableRecording(...statements: readonly EncodedObject[]): Promise<CollectionQueryable> {
  const queryable = new CollectionQueryable(new Store(new BlobsBackend(memoryDatabase())), functionsMade());
  await queryable.store.commit({
    statements: statements.map(({ link }) => link),
    blobs: [...statements.map(({ bytes }) => bytes), ...closure],
  });
  return queryable;
}

async function rowDataOf<F>(objects: AsyncIterable<{ readonly data: F }>): Promise<F[]> {
  const rows: F[] = [];
  for await (const { data } of objects) rows.push(data);
  return rows;
}

const titlesIn = async (queryable: CollectionQueryable, index: UniformCollection<{ readonly title: string }>) =>
  (await rowDataOf(index.boundTo(queryable.collectionOf(await queryable.store.snapshot())).orderedBy("title"))).map(
    ({ title }) => title,
  );

afterEach(() => {
  vi.restoreAllMocks();
});

describe("an index of rows taken along paths, reading the statements recorded", () => {
  it("holds a row of each statement of the schema, with what each path takes of it", async () => {
    const [first, second] = [cardOf("b"), cardOf("a")];
    const queryable = await queryableRecording(first, second, lisbon);
    expect(
      await rowDataOf(cardRows.boundTo(queryable.collectionOf(await queryable.store.snapshot())).orderedBy("title")),
    ).toEqual([
      { card: new LinkValue(second.link), title: "a", owner: new LinkValue(ada.link) },
      { card: new LinkValue(first.link), title: "b", owner: new LinkValue(ada.link) },
    ]);
  });

  it("holds no row of a statement of the schema that the store holds and did not record", async () => {
    const queryable = await queryableRecording(cardOf("recorded"));
    const held = cardOf("held");
    await queryable.store.commit({ roots: [held.link], blobs: [held.bytes, ...closure] });
    expect(await titlesIn(queryable, cardRows)).toEqual(["recorded"]);
  });

  it.each([
    ["every row holds", string()],
    ["a row may leave out", optional(string())],
  ])("holds the value that a path reaches under a field named __proto__ that %s", async (_, field) => {
    const labeled = schema("Labeled", { ["__proto__"]: field });
    const labels = recordedStatements.rowsTaking(labeled, { ["__proto__"]: memberCard.field("title") });
    const queryable = await queryableRecording(cardOf("a"), cardOf("b"));
    const rows = await rowDataOf(
      labels.boundTo(queryable.collectionOf(await queryable.store.snapshot())).orderedBy("__proto__"),
    );
    expect(rows.map((row) => Object.entries(row))).toEqual([[["__proto__", "a"]], [["__proto__", "b"]]]);
  });

  it("reads the statements with their closures, and no other blob held", async () => {
    const requestedLinks: Link<unknown>[] = [];
    const queryable = new CollectionQueryable(
      new Store(
        new (class extends BlobsBackend {
          override get(link: Link<unknown>) {
            requestedLinks.push(link);
            return super.get(link);
          }
        })(memoryDatabase()),
      ),
    );
    const [statement, other] = [cardOf("a"), encodeObject(place, { city: "Porto" })];
    await queryable.store.commit({ statements: [statement.link], blobs: [statement.bytes, ...closure] });
    await queryable.store.commit({ roots: [other.link], blobs: [other.bytes, ...closure] });
    await recordedStatementsIn(queryable);
    requestedLinks.length = 0;
    expect(await titlesIn(queryable, cardRows)).toEqual(["a"]);
    const requestedBlobs = [...requestedLinks];
    const statementClosure = await queryable.store.closure(statement.link);
    expect(requestedBlobs).toContain(statement.link);
    expect(requestedBlobs.filter((link) => !statementClosure.has(link))).toEqual([]);
  });

  it("decodes a statement once, to write it and for all the indexes of a union that read it", async () => {
    const titleOf = (path: ValuePath<string>) => recordedStatements.rowsTaking(titled, { title: path });
    const titles = titleOf(memberCard.field("title")).union(
      titleOf(memberObjectOf(place).field("city")),
      titleOf(memberObjectOf(schema("Trip", { name: string() })).field("name")),
    );
    // why: written out by hand, so that nothing has decoded them before the store does.
    const people = ["Grace", "Edsger", "Barbara"].map((name) =>
      objectFormat.encode(new ObjectValue(person.link, { name, home: new LinkValue(lisbon.link) })),
    );
    const statements = people.map((bytes) => linkOf(bytes));
    const decode = vi.spyOn(objectFormat, "decode");
    const queryable = new CollectionQueryable(new Store(new BlobsBackend(memoryDatabase())));
    await queryable.store.commit({ statements, blobs: [...people, ...closure] });
    expect(await titlesIn(queryable, titles)).toEqual([]);
    const decodedLinks = decode.mock.calls.map(([bytes]) => linkOf(bytes));
    expect(decodedLinks.filter((decoded) => statements.includes(decoded)).sort()).toEqual(statements.sort());
  });

  it("holds the rows of an index that a function gives the rows of as well, in a union with it", async () => {
    const shouted = indexOverObjects(recordedStatements, card, titled, ({ data }) => [
      { title: data.title.toUpperCase() },
    ]);
    const titles = recordedStatements.rowsTaking(titled, { title: memberCard.field("title") });
    const queryable = await queryableRecording(cardOf("a"));
    expect(await titlesIn(queryable, titles.union(shouted))).toEqual(["A", "a"]);
  });
});

describe("an index of rows taken along paths from the Records", () => {
  const record = memberObjectOf(recordSchema);
  const recorded = schema("Recorded", { record: link(), statement: link() });
  const statementsOfRecords = heldBlobs.rowsTaking(recorded, {
    record: record.link,
    statement: record.field("object"),
  });

  it("holds under the link of a Record the link of the blob that records the statement", async () => {
    const statement = cardOf("a");
    const queryable = await queryableRecording(statement);
    const [row, ...others] = await rowDataOf(
      statementsOfRecords.boundTo(queryable.collectionOf(await queryable.store.snapshot())).orderedBy("statement"),
    );
    expect(others).toEqual([]);
    expect(row?.statement).toEqual(new LinkValue(statement.link));
    const bytes = await queryable.store.get(row?.record.link as Link<unknown>);
    expect(decodeObject(bytes as Uint8Array, recordSchema).data.object).toEqual(new LinkValue(statement.link));
  });
});

describe("an index of rows taken along paths, reading every blob held", () => {
  const heldTitles = heldBlobs.rowsTaking(titled, { title: memberCard.field("title") });

  it("holds a row of each object of the schema among the blobs held, recorded or not", async () => {
    const queryable = await queryableRecording(cardOf("recorded"));
    const [held, deep] = [cardOf("held"), cardOf("deep")];
    const carrying = encodeObject(person, { name: "Bo", home: new LinkValue(deep.link) });
    await queryable.store.commit({
      roots: [held.link, carrying.link],
      blobs: [held.bytes, carrying.bytes, deep.bytes, ...closure],
    });
    expect(await titlesIn(queryable, heldTitles)).toEqual(["deep", "held", "recorded"]);
  });

  it("holds no row of an object that names the schema and does not fit it, which is no failure", async () => {
    const untitled = objectFormat.encode(new ObjectValue(card.link, { owner: new LinkValue(ada.link), tags: [] }));
    const queryable = await queryableRecording(cardOf("a"));
    await queryable.store.commit({ roots: [linkOf(untitled)], blobs: [untitled] });
    expect(await titlesIn(queryable, heldTitles)).toEqual(["a"]);
    expect(await failuresOf(heldTitles.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([]);
  });

  it("holds no row where its paths take an object as two schemas, one that names either and does not fit it among them, whichever path is given first", async () => {
    const names = schema("Names", { name: string(), city: string() });
    const [name, city] = [memberObjectOf(person).field("name"), memberObjectOf(place).field("city")];
    const nameless = objectFormat.encode(new ObjectValue(person.link, { home: new LinkValue(lisbon.link) }));
    const queryable = await queryableRecording(cardOf("a"));
    await queryable.store.commit({ roots: [linkOf(nameless)], blobs: [nameless] });
    for (const index of [heldBlobs.rowsTaking(names, { name, city }), heldBlobs.rowsTaking(names, { city, name })]) {
      expect(await rowDataOf(index.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([]);
      expect(await failuresOf(index.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([]);
    }
  });
});

describe("an index of rows taken along paths, reading the rows of another index", () => {
  const rowTitle = { title: memberObjectOf(cardRow).field("title") };
  const titlesOfRecordedCards = cardRows.rowsTaking(titled, rowTitle);

  it("holds a row of each row of that index, and none of an object of their schema that the store holds", async () => {
    const queryable = await queryableRecording(cardOf("recorded"));
    const [card, owner] = [new LinkValue(lisbon.link), new LinkValue(ada.link)];
    const held = encodeObject(cardRow, { card, title: "held", owner });
    await queryable.store.commit({ roots: [held.link], blobs: [held.bytes, ...cardRow.blobs, ...closure] });
    expect(await titlesIn(queryable, titlesOfRecordedCards)).toEqual(["recorded"]);
    expect(await titlesIn(queryable, heldBlobs.rowsTaking(titled, rowTitle))).toEqual(["held"]);
  });

  it("takes the link of a row, which the store does not hold, and is joined at it to what the row holds", async () => {
    const pointers = cardRows.rowsTaking(schema("Pointer", { row: link() }), { row: anyMemberObject.link });
    const queryable = await queryableRecording(cardOf("recorded"));
    const [pointer] = await rowDataOf(pointers.boundTo(queryable.collectionOf(await queryable.store.snapshot())));
    assert(pointer !== undefined);
    expect(await queryable.store.get(pointer.row.link)).toBeUndefined();
    expect(
      await rowDataOf(
        pointers
          .rowsJoinedAt("row", linkedBlob.rowsTaking(titled, rowTitle))
          .boundTo(queryable.collectionOf(await queryable.store.snapshot())),
      ),
    ).toEqual([{ row: pointer.row, title: "recorded" }]);
  });
});

describe("an index of rows taken along paths from every object held", () => {
  const written = schema("Written", { object: link(), schema: link<Schema>() });
  const schemasOfObjects = heldBlobs.rowsTaking(written, {
    object: anyMemberObject.link,
    schema: anyMemberObject.schema,
  });
  const image = new TextEncoder().encode("an image");
  const statement = cardOf("a");

  async function queryableHoldingAnImage(): Promise<CollectionQueryable> {
    const queryable = await queryableRecording(statement);
    await queryable.store.commit({ roots: [linkOf(image)], blobs: [image] });
    return queryable;
  }

  it("holds a row of each object with the schema it is written to, its own link for one written to itself", async () => {
    const queryable = await queryableHoldingAnImage();
    const schemaOf = async (object: Link<unknown>) =>
      (
        await rowDataOf(
          schemasOfObjects
            .rowsWhere("object", new LinkValue(object))
            .boundTo(queryable.collectionOf(await queryable.store.snapshot())),
        )
      ).map(({ schema }) => schema.link);
    expect(await schemaOf(statement.link)).toEqual([card.link]);
    expect(await schemaOf(card.link)).toEqual([rootSchema.link]);
    expect(await schemaOf(rootSchema.link)).toEqual([rootSchema.link]);
  });

  it("holds no row of a blob that is not an object", async () => {
    const held = schema("Held", { object: link() });
    const objects = heldBlobs.rowsTaking(held, { object: anyMemberObject.link });
    const queryable = await queryableHoldingAnImage();
    const links = (await rowDataOf(objects.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).map(
      ({ object }) => object.link,
    );
    expect(links).toContain(statement.link);
    expect(links).not.toContain(linkOf(image));
    expect(await failuresOf(objects.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([]);
  });

  it("decodes an object once, to write it and for its link and its schema", async () => {
    // why: written out by hand, so that nothing has decoded it before the store does.
    const braga = objectFormat.encode(new ObjectValue(place.link, { city: "Braga" }));
    const decode = vi.spyOn(objectFormat, "decode");
    const queryable = await queryableHoldingAnImage();
    await queryable.store.commit({ roots: [linkOf(braga)], blobs: [braga] });
    await rowDataOf(schemasOfObjects.boundTo(queryable.collectionOf(await queryable.store.snapshot())));
    expect(decode.mock.calls.filter(([bytes]) => linkOf(bytes) === linkOf(braga))).toHaveLength(1);
  });
});

describe("a union of indexes", () => {
  const aliased = schema("Aliased", { title: string(), alias: optional(string()) });
  const title = memberCard.field("title");
  const refusal = "the collections in a union hold rows of one schema, and one of these holds rows of another";

  it("is refused where they hold rows of two schemas, whichever comes first", () => {
    const [titles, aliases] = [
      heldBlobs.rowsTaking(titled, { title }),
      heldBlobs.rowsTaking(aliased, { title, alias: title }),
    ];
    expect(() => titles.union(aliases)).toThrow(refusal);
    expect(() => aliases.union(titles)).toThrow(refusal);
  });

  it("is refused where a function gives the rows of one of another schema", () => {
    const shouted = indexOverObjects(recordedStatements, card, aliased, ({ data }) => [{ title: data.title }]);
    expect(() => heldBlobs.rowsTaking(titled, { title }).union(shouted)).toThrow(refusal);
  });
});

describe("the definition of an index", () => {
  const linkTo = ({ link }: { readonly link: Link<unknown> }) => new LinkValue(link);

  it("is that of the mapping that gives its rows", () => {
    expect(cardRows.definition.link).toBe(mappingTaking(cardRow, cardPaths).definition.link);
  });

  it("is written to a store with the schemas, where its paths are read at its link", async () => {
    const { definition, rowSchema } = heldObjects;
    const queryable = new CollectionQueryable(new Store(new BlobsBackend(memoryDatabase())));
    await queryable.store.commit({ roots: [definition.link], blobs: [...blobsOf(definition), ...rowSchema.blobs] });
    const written = await readObjectFitting(queryable.store, definition.link, definition.schema);
    expect(written?.data).toEqual({
      rows: linkTo(heldObjectSchema),
      paths: { schema: { take: "schema" }, object: { take: "link" } },
    });
  });

  it("has the same link for the same rows and paths, and another for other paths or rows of another schema", () => {
    const again = heldBlobs.rowsTaking(cardRow, {
      owner: memberObjectOf(card).field("owner"),
      title: memberObjectOf(card).field("title"),
      card: memberObjectOf(card).link,
    });
    expect(again.definition.link).toBe(cardRows.definition.link);
    const title = memberCard.field("title");
    const titles = heldBlobs.rowsTaking(titled, { title });
    const cities = heldBlobs.rowsTaking(titled, { title: memberObjectOf(place).field("city") });
    expect(cities.definition.link).not.toBe(titles.definition.link);
    const retitled = schema("Retitled", { title: string() });
    expect(heldBlobs.rowsTaking(retitled, { title }).definition.link).not.toBe(titles.definition.link);
  });

  it("has the same link whatever the index reads", () => {
    for (const collection of [heldBlobs, linkedBlob, cardRows])
      expect(collection.rowsTaking(cardRow, cardPaths).definition.link).toBe(cardRows.definition.link);
  });

  it("says, of rows that a function gives, its name and the schema of the rows", () => {
    const untitled = functionGiving(titled, () => []);
    const { definition } = indexOver(recordedStatements, untitled);
    expect(definition.link).toBe(mappingNamed(untitled.name, titled).definition.link);
    expect(definition.data).toEqual({ name: untitled.name, rows: linkTo(titled) });
  });

  it("is of no union, of indexes alone or with other rows", async () => {
    const titles = recordedStatements.rowsTaking(titled, { title: memberCard.field("title") });
    const names = recordedStatements.rowsTaking(titled, { title: memberObjectOf(person).field("name") });
    const [ofIndexes, withSelection] = [titles.union(names), titles.union(names.rowsWhere("title", "Ada"))];
    expectTypeOf(ofIndexes).not.toHaveProperty("definition");
    expectTypeOf(withSelection).not.toHaveProperty("definition");
    expect(ofIndexes).not.toHaveProperty("definition");
    expect(withSelection).not.toHaveProperty("definition");
    const queryable = await queryableRecording(cardOf("a"), ada);
    expect(await titlesIn(queryable, ofIndexes)).toEqual(["Ada", "a"]);
    expect(await titlesIn(queryable, withSelection)).toEqual(["Ada", "a"]);
  });
});

describe("an index of rows taken along paths", () => {
  const untyped: Schema = titled;
  const title = memberCard.field("title");

  it("is refused where a field of the rows has no path, or a path is for no field of the rows", () => {
    expect(() => heldBlobs.rowsTaking(untyped, { name: title })).toThrow(
      "no path is given for the field title of Titled",
    );
    expect(() => heldBlobs.rowsTaking(untyped, { title, name: title })).toThrow(
      "a path is given for name, which Titled has not",
    );
  });

  it("is refused where a path takes a field that the schema has not, or that an object may leave out", () => {
    const untypedPerson: Schema = person;
    expect(() => heldBlobs.rowsTaking(untyped, { title: memberObjectOf(untypedPerson).field("title") })).toThrow(
      "the path of title in Titled takes the field title, which Person has not",
    );
    expect(() => heldBlobs.rowsTaking(untyped, { title: memberObjectOf(untypedPerson).field("nickname") })).toThrow(
      "the path of title in Titled takes the field nickname, which an object of Person may leave out",
    );
  });

  it("is refused where a path gives another type than the field of the rows takes", () => {
    expect(() => heldBlobs.rowsTaking(untyped, { title: memberCard.field("tags") })).toThrow(
      "the path of title in Titled gives array of string, and the row takes string",
    );
    expect(() => heldBlobs.rowsTaking(untyped, { title: memberCard.link })).toThrow(
      "the path of title in Titled gives link, and the row takes string",
    );
  });

  it("takes the paths that the compiler finds to fit the rows and the schema they take the object as", () => {
    const counted = schema("Counted", { count: integer() });
    // @ts-expect-error: a string is not the integer that the field of the rows takes.
    const count: ValuePath<number> = title;
    expect(() => heldBlobs.rowsTaking(counted, { count })).toThrow("gives string, and the row takes integer");
    // @ts-expect-error: a field that an object may leave out is not what a field that every row holds takes.
    const nickname: ValuePath<string> = memberObjectOf(person).field("nickname");
    expect(() => heldBlobs.rowsTaking(titled, { title: nickname })).toThrow("may leave out");
    // why: the compiler takes it for a field that a row may leave out.
    const nicknamed = schema("Nicknamed", { nickname: optional(string()) });
    expect(() => heldBlobs.rowsTaking(nicknamed, { nickname: memberObjectOf(person).field("nickname") })).toThrow(
      "the path of nickname in Nicknamed takes the field nickname, which an object of Person may leave out",
    );
    // @ts-expect-error: a path that does not say the schema of an object takes no field of it.
    expect(() => anyMemberObject.field("title")).toThrow(
      "a path takes the field title of an object whose schema it does not say",
    );
  });
});
