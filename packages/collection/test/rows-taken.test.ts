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
  type ValueMap,
} from "@estoc/object";
import { array, integer, link, optional, schema, string } from "@estoc/schema";
import { BlobsBackend, recordSchema, Store } from "@estoc/store";
import { afterEach, assert, describe, expect, expectTypeOf, it, vi } from "vitest";
import { memoryDatabase } from "../../store/test/databases.ts";
import {
  CollectionQueryable,
  heldBlobs,
  heldObjectSchema,
  heldObjects,
  type OrderedRowData,
  recordedStatements,
  rowsInOrderOf,
  type UniformCollection,
} from "../src/index.ts";
import { mappingNamed, mappingOfObjects } from "../src/mapping.ts";
import { failuresOf, functionGiving, functionsMade, indexOverObjects, recordedStatementsIn } from "./objects.ts";

const place = schema("Place", { city: string() });
const person = schema("Person", { name: string(), home: link(), nickname: optional(string()) });
const card = schema("Card", { title: string(), owner: link(), tags: array(string()) });
const trip = schema("Trip", { name: string() });
const schemas = [place, person, card].flatMap(({ blobs }) => blobs);

const cardRow = schema("Card Row", { card: link(), title: string(), owner: link() });
const titled = schema("Titled", { title: string() });

const cardRows = recordedStatements
  .rowsOf(card)
  .rowsTaking(cardRow)
  .link("card")
  .field("title", "title")
  .field("owner", "owner")
  .rows();
const recordedTitles = recordedStatements.rowsOf(card).rowsTaking(titled).field("title", "title").rows();
const heldTitles = heldBlobs.rowsOf(card).rowsTaking(titled).field("title", "title").rows();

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

const dataInOrder = async <F extends ValueMap>(orderedRows: UniformCollection<OrderedRowData<F>>) =>
  (await rowsInOrderOf(orderedRows)).map(({ data }) => data);

async function rowDataOf<F>(objects: AsyncIterable<{ readonly data: F }>): Promise<F[]> {
  const rows: F[] = [];
  for await (const { data } of objects) rows.push(data);
  return rows;
}

const titlesIn = async (queryable: CollectionQueryable, index: UniformCollection<{ readonly title: string }>) =>
  (await dataInOrder(index.boundTo(queryable.collectionOf(await queryable.store.snapshot())).orderedBy("title"))).map(
    ({ title }) => title,
  );

afterEach(() => {
  vi.restoreAllMocks();
});

describe("rows taken of the statements recorded", () => {
  it("are one of each statement of the schema, with what each field takes of it", async () => {
    const [first, second] = [cardOf("b"), cardOf("a")];
    const queryable = await queryableRecording(first, second, lisbon);
    expect(
      await dataInOrder(cardRows.boundTo(queryable.collectionOf(await queryable.store.snapshot())).orderedBy("title")),
    ).toEqual([
      { card: new LinkValue(second.link), title: "a", owner: new LinkValue(ada.link) },
      { card: new LinkValue(first.link), title: "b", owner: new LinkValue(ada.link) },
    ]);
  });

  it("are none of a statement of the schema that the store holds and did not record", async () => {
    const queryable = await queryableRecording(cardOf("recorded"));
    const held = cardOf("held");
    await queryable.store.commit({ roots: [held.link], blobs: [held.bytes, ...closure] });
    expect(await titlesIn(queryable, cardRows)).toEqual(["recorded"]);
  });

  it.each([
    ["every row holds", string()],
    ["a row may leave out", optional(string())],
  ])("hold what is taken for a field named __proto__ that %s", async (_, field) => {
    const labeled = schema("Labeled", { ["__proto__"]: field });
    const labels = recordedStatements.rowsOf(card).rowsTaking(labeled).field("__proto__", "title").rows();
    const queryable = await queryableRecording(cardOf("a"), cardOf("b"));
    const rows = await dataInOrder(
      labels.boundTo(queryable.collectionOf(await queryable.store.snapshot())).orderedBy("__proto__"),
    );
    expect(rows.map((row) => Object.entries(row))).toEqual([[["__proto__", "a"]], [["__proto__", "b"]]]);
  });

  it("are read of the statements with their closures, and of no other blob held", async () => {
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

  it("decode a statement once, to write it and for all the rows of a union that read it", async () => {
    const titles = recordedTitles.union(
      recordedStatements.rowsOf(place).rowsTaking(titled).field("title", "city").rows(),
      recordedStatements.rowsOf(trip).rowsTaking(titled).field("title", "name").rows(),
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

  it("are in a union with the rows that a function gives", async () => {
    const shouted = indexOverObjects(recordedStatements, card, titled, ({ data }) => [
      { title: data.title.toUpperCase() },
    ]);
    const queryable = await queryableRecording(cardOf("a"));
    expect(await titlesIn(queryable, recordedTitles.union(shouted))).toEqual(["A", "a"]);
  });
});

describe("rows taken of the Records", () => {
  const recorded = schema("Recorded", { record: link(), statement: link() });
  const statementsOfRecords = heldBlobs
    .rowsOf(recordSchema)
    .rowsTaking(recorded)
    .link("record")
    .field("statement", "object")
    .rows();

  it("hold under the link of a Record the link of the blob that records the statement", async () => {
    const statement = cardOf("a");
    const queryable = await queryableRecording(statement);
    const [row, ...others] = await dataInOrder(
      statementsOfRecords.boundTo(queryable.collectionOf(await queryable.store.snapshot())).orderedBy("statement"),
    );
    expect(others).toEqual([]);
    expect(row?.statement).toEqual(new LinkValue(statement.link));
    const bytes = await queryable.store.get(row?.record.link as Link<unknown>);
    expect(decodeObject(bytes as Uint8Array, recordSchema).data.object).toEqual(new LinkValue(statement.link));
  });
});

describe("rows taken of every blob held", () => {
  it("are one of each object of the schema among the blobs held, recorded or not", async () => {
    const queryable = await queryableRecording(cardOf("recorded"));
    const [held, deep] = [cardOf("held"), cardOf("deep")];
    const carrying = encodeObject(person, { name: "Bo", home: new LinkValue(deep.link) });
    await queryable.store.commit({
      roots: [held.link, carrying.link],
      blobs: [held.bytes, carrying.bytes, deep.bytes, ...closure],
    });
    expect(await titlesIn(queryable, heldTitles)).toEqual(["deep", "held", "recorded"]);
  });

  it("are none of an object that names the schema and does not fit it, which is no failure", async () => {
    const untitled = objectFormat.encode(new ObjectValue(card.link, { owner: new LinkValue(ada.link), tags: [] }));
    const queryable = await queryableRecording(cardOf("a"));
    await queryable.store.commit({ roots: [linkOf(untitled)], blobs: [untitled] });
    expect(await titlesIn(queryable, heldTitles)).toEqual(["a"]);
    expect(await failuresOf(heldTitles.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([]);
  });
});

describe("rows taken of rows that were taken themselves", () => {
  const titlesOfRecordedCards = cardRows.rowsTaking(titled).field("title", "title").rows();

  it("are one of each of those rows, and none of an object of their schema that the store holds", async () => {
    const queryable = await queryableRecording(cardOf("recorded"));
    const [card, owner] = [new LinkValue(lisbon.link), new LinkValue(ada.link)];
    const held = encodeObject(cardRow, { card, title: "held", owner });
    await queryable.store.commit({ roots: [held.link], blobs: [held.bytes, ...cardRow.blobs, ...closure] });
    expect(await titlesIn(queryable, titlesOfRecordedCards)).toEqual(["recorded"]);
    expect(
      await titlesIn(queryable, heldBlobs.rowsOf(cardRow).rowsTaking(titled).field("title", "title").rows()),
    ).toEqual(["held"]);
  });

  it("take the link of such a row, which the store does not hold, and are joined at it to what the row holds", async () => {
    const pointers = cardRows
      .rowsTaking(schema("Pointer", { row: link() }))
      .link("row")
      .rows();
    const queryable = await queryableRecording(cardOf("recorded"));
    const [pointer] = await rowDataOf(pointers.boundTo(queryable.collectionOf(await queryable.store.snapshot())));
    assert(pointer !== undefined);
    expect(await queryable.store.get(pointer.row.link)).toBeUndefined();
    expect(
      await rowDataOf(
        pointers
          .rowsJoinedAt("row", cardRows)
          .rowsTaking(titled)
          .fieldAt("title", "right", "title")
          .rows()
          .boundTo(queryable.collectionOf(await queryable.store.snapshot())),
      ),
    ).toEqual([{ title: "recorded" }]);
  });
});

describe("rows taken of others", () => {
  const untyped: Schema = titled;
  const cards = heldBlobs.rowsOf(card);

  it("are not declared while a field is told nothing, or is told to take a field of another type", () => {
    expect(() => cards.rowsTaking(untyped).rows()).toThrow("rows of Titled are not told what they take for title");
    expect(() => cards.rowsTaking(untyped).field("title", "tags")).toThrow(
      "the field title of Titled holds string, and is given array of string",
    );
    expect(() => cards.rowsTaking(untyped).link("title")).toThrow(
      "the field title of Titled holds string, and is given link",
    );
  });

  it("are not declared with a field of another type than the one taken for it, which the types refuse as well", () => {
    const counted = schema("Counted", { count: integer() });
    // @ts-expect-error a string is taken for an integer.
    expect(() => cards.rowsTaking(counted).field("count", "title")).toThrow(
      "the field count of Counted holds integer, and is given string",
    );
    // @ts-expect-error a card has no field `name`.
    expect(() => cards.rowsTaking(titled).field("title", "name")).toThrow("a row of Card has no field name");
  });

  it("are no rows before they are declared, which the types say", () => {
    const partial = cards.rowsTaking(titled).field("title", "title");
    // @ts-expect-error what is told a field are no rows yet.
    const rows: UniformCollection<{ readonly title: string }> = partial;
    expect(rows).not.toHaveProperty("rowSchema");
  });
});

describe("the rows of the objects among the blobs held", () => {
  const image = new TextEncoder().encode("an image");
  const statement = cardOf("a");

  async function queryableHoldingAnImage(): Promise<CollectionQueryable> {
    const queryable = await queryableRecording(statement);
    await queryable.store.commit({ roots: [linkOf(image)], blobs: [image] });
    return queryable;
  }

  it("are one of each object with the schema it is written to, its own link for one written to itself", async () => {
    const queryable = await queryableHoldingAnImage();
    const schemaOf = async (object: Link<unknown>) =>
      (
        await rowDataOf(
          heldObjects
            .rowsWhere("object", new LinkValue(object))
            .boundTo(queryable.collectionOf(await queryable.store.snapshot())),
        )
      ).map(({ schema }) => schema.link);
    expect(await schemaOf(statement.link)).toEqual([card.link]);
    expect(await schemaOf(card.link)).toEqual([rootSchema.link]);
    expect(await schemaOf(rootSchema.link)).toEqual([rootSchema.link]);
  });

  it("are none of a blob that is not an object", async () => {
    const queryable = await queryableHoldingAnImage();
    const objects = heldObjects.boundTo(queryable.collectionOf(await queryable.store.snapshot()));
    const links = (await rowDataOf(objects)).map(({ object }) => object.link);
    expect(links).toContain(statement.link);
    expect(links).not.toContain(linkOf(image));
    expect(await failuresOf(objects)).toEqual([]);
  });
});

describe("a union of collections", () => {
  const aliased = schema("Aliased", { title: string(), alias: optional(string()) });
  const refusal = "the rows in a union are of one schema, and some of these are of another";

  it("holds an object once where rows taken of others hold what it does", async () => {
    const queryable = new CollectionQueryable(new Store(new BlobsBackend(memoryDatabase())));
    const statements = [cardOf("a"), cardOf("b"), encodeObject(titled, { title: "a" })];
    await queryable.store.commit({
      statements: statements.map(({ link }) => link),
      blobs: [...statements.map(({ bytes }) => bytes), ...closure, ...titled.blobs],
    });
    const union = recordedStatements.rowsOf(titled).union(recordedTitles);
    expect(await titlesIn(queryable, union)).toEqual(["a", "b"]);
    expect(await union.boundTo(queryable.collectionOf(await queryable.store.snapshot())).memberCount()).toBe(2);
  });

  it("is refused where they hold rows of two schemas, whichever comes first", () => {
    const aliases = heldBlobs.rowsOf(card).rowsTaking(aliased).field("title", "title").field("alias", "title").rows();
    expect(() => heldTitles.union(aliases)).toThrow(refusal);
    expect(() => aliases.union(heldTitles)).toThrow(refusal);
  });

  it("is refused where a function gives the rows of one of another schema", () => {
    const shouted = indexOverObjects(recordedStatements, card, aliased, ({ data }) => [{ title: data.title }]);
    expect(() => heldTitles.union(shouted)).toThrow(refusal);
  });
});

describe("the definition of an index", () => {
  const linkTo = ({ link }: { readonly link: Link<unknown> }) => new LinkValue(link);

  it("is that of the mapping that gives its rows", () => {
    expect(heldObjects.definition.link).toBe(mappingOfObjects.definition.link);
  });

  it("is written to a store with the schemas, where it is read at its link", async () => {
    const { definition, rowSchema } = heldObjects;
    const queryable = new CollectionQueryable(new Store(new BlobsBackend(memoryDatabase())));
    await queryable.store.commit({ roots: [definition.link], blobs: [...blobsOf(definition), ...rowSchema.blobs] });
    const written = await readObjectFitting(queryable.store, definition.link, definition.schema);
    expect(written?.data).toEqual({ rows: linkTo(heldObjectSchema) });
  });

  it("has the same link whatever the index reads", () => {
    for (const collection of [recordedStatements, cardRows])
      expect(collection.rowsOfObjects().definition.link).toBe(heldObjects.definition.link);
  });

  it("says, of rows that a function gives, its name and the schema of the rows", () => {
    const untitled = functionGiving(titled, () => []);
    const { definition } = recordedStatements.rowsOfFunction(untitled);
    expect(definition.link).toBe(mappingNamed(untitled.name, titled).definition.link);
    expect(definition.data).toEqual({ name: untitled.name, rows: linkTo(titled) });
  });

  it("is of no rows taken of others, and of no union of them, alone or with other rows", async () => {
    const names = recordedStatements.rowsOf(person).rowsTaking(titled).field("title", "name").rows();
    const [ofTaken, withSelection] = [
      recordedTitles.union(names),
      recordedTitles.union(names.rowsWhere("title", "Ada")),
    ];
    for (const rows of [recordedTitles, ofTaken, withSelection]) expect(rows).not.toHaveProperty("definition");
    expectTypeOf(recordedTitles).not.toHaveProperty("definition");
    expectTypeOf(ofTaken).not.toHaveProperty("definition");
    expectTypeOf(withSelection).not.toHaveProperty("definition");
    const queryable = await queryableRecording(cardOf("a"), ada);
    expect(await titlesIn(queryable, ofTaken)).toEqual(["Ada", "a"]);
    expect(await titlesIn(queryable, withSelection)).toEqual(["Ada", "a"]);
  });
});
