import { encodeObject, type Link, linkOf } from "@estoc/object";
import type { FieldValue } from "@estoc/query";
import { type DataOf, link, optional, schema, string } from "@estoc/schema";
import type { BlobsBackend } from "@estoc/store";
import type { SqliteDatabase } from "@estoc/store/sqlite";
import { describe, expect, it } from "vitest";
import {
  type KeptObject,
  type KeptOutcome,
  type KeptRow,
  type MemberQuery,
  type RowsQuery,
  type Steps,
  Stretch,
} from "../src/index.ts";
import { OutcomesBackend } from "../src/outcomes-backend.ts";

export const anything = schema("Anything", { text: string(), to: optional(link()) });
export const utf8 = (text: string) => new TextEncoder().encode(text);
const textOf = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
export const object = (data: DataOf<typeof anything>) => encodeObject(anything, data);
export const blobsOf = (...texts: string[]) => new Map(texts.map((text) => [linkOf(utf8(text)), utf8(text)]));
export const [mapping, otherMapping] = [linkOf(utf8("mapping")), linkOf(utf8("other mapping"))];
export const [input, otherInput] = [linkOf(utf8("input")), linkOf(utf8("other input"))];

export const keptObjectOf = (text: string): KeptObject => ({ link: linkOf(utf8(text)), bytes: utf8(text) });
export const successOf = (row: string) => `${row} was given`;

const keptRow = (row: string, values: Readonly<Record<string, FieldValue>> = {}): KeptRow => ({
  row: linkOf(utf8(row)),
  success: linkOf(utf8(successOf(row))),
  valuesByField: new Map(Object.entries(values)),
});

interface OutcomeWithObjects {
  readonly outcome: KeptOutcome;
  readonly objects: ReadonlyMap<Link<unknown>, Uint8Array>;
}

export const rowsGiven = (...rows: string[]): OutcomeWithObjects => ({
  outcome: { rows: rows.map((row) => keptRow(row)) },
  objects: blobsOf(...rows.flatMap((row) => [row, successOf(row)])),
});

export const rowsWithValues = (
  valuesByRow: Readonly<Record<string, Readonly<Record<string, FieldValue>>>>,
): OutcomeWithObjects => ({
  outcome: { rows: Object.entries(valuesByRow).map(([row, values]) => keptRow(row, values)) },
  objects: rowsGiven(...Object.keys(valuesByRow)).objects,
});

export const thrown: OutcomeWithObjects = {
  outcome: { failure: linkOf(utf8("it threw")) },
  objects: blobsOf("it threw"),
};

export interface BackendPair {
  readonly blobs: BlobsBackend;
  readonly outcomes: OutcomesBackend;
}

export const pairOn = (blobs: BlobsBackend, database?: SqliteDatabase): BackendPair => ({
  blobs,
  outcomes: new OutcomesBackend(blobs.connection, database),
});

export const keep = (
  backend: BackendPair,
  ofMapping: Link<unknown>,
  ofInput: Link<unknown>,
  { outcome, objects }: OutcomeWithObjects,
) => backend.outcomes.keep(ofMapping, ofInput, outcome, objects);

export const stepsOf = (ofMapping: Link<unknown>, ...inputs: Link<unknown>[]): Steps => ({
  inputs: { of: "listed", links: new Set(inputs) },
  mapping: ofMapping,
});

export async function keptIn(backend: BackendPair, ofMapping: Link<unknown>, ofInput: Link<unknown>) {
  const steps = stepsOf(ofMapping, ofInput);
  if ((await backend.outcomes.inputsLackingOutcome(steps)).length > 0) return undefined;
  return {
    rows: await backend.outcomes.objectsOf({ of: "outcomeRows", steps }),
    results: await backend.outcomes.objectsOf({ of: "results", rows: { of: "outcomeRows", steps } }),
  };
}

export const rowsKept = (...rows: string[]) => ({
  rows: rows.map(keptObjectOf),
  results: rows.map((row) => keptObjectOf(successOf(row))),
});

export const failureKept = { rows: [], results: [keptObjectOf("it threw")] };

function cutShort<K, V>(entries: ReadonlyMap<K, V>, failure: Error): ReadonlyMap<K, V> {
  return new Proxy(entries, {
    get: (target, property) =>
      property === Symbol.iterator
        ? function* () {
            yield* target;
            throw failure;
          }
        : Reflect.get(target, property, target),
  });
}

export async function listOf<T>(items: AsyncIterable<T>): Promise<T[]> {
  const list: T[] = [];
  for await (const item of items) list.push(item);
  return list;
}

export const heldLinksOf = async (backend: BackendPair): Promise<Link<unknown>[]> =>
  backend.outcomes.linksOf({ of: "blobs", blobCount: await backend.blobs.blobCount() });

export function describeBackend(name: string, openNew: () => Promise<BackendPair>): void {
  describe(name, () => {
    it("gives the first so many blobs put, each once and in the order they were first put", async () => {
      const backend = await openNew();
      const [a, b, c] = [linkOf(utf8("a")), linkOf(utf8("b")), linkOf(utf8("c"))];
      await backend.blobs.put(blobsOf("a", "b"));
      await backend.blobs.put(blobsOf("c", "a"));
      expect(await backend.blobs.blobCount()).toBe(3);
      expect(await backend.outcomes.linksOf({ of: "blobs", blobCount: 2 })).toEqual([a, b]);
      expect(await backend.outcomes.linksOf({ of: "blobs", blobCount: 3 })).toEqual([a, b, c]);
    });

    it("leaves nothing of a put that fails partway", async () => {
      const backend = await openNew();
      const blobs = blobsOf("one", "two");
      const failure = new Error("cut short");
      await expect(backend.blobs.put(cutShort(blobs, failure))).rejects.toBe(failure);
      for (const link of blobs.keys()) expect(await backend.blobs.has(link)).toBe(false);
      expect(await heldLinksOf(backend)).toEqual([]);
    });

    it("counts a blob put after a put that fails partway right after those put before", async () => {
      const backend = await openNew();
      await backend.blobs.put(blobsOf("zero"));
      const failure = new Error("cut short");
      await expect(backend.blobs.put(cutShort(blobsOf("one", "two"), failure))).rejects.toBe(failure);
      await backend.blobs.put(blobsOf("three"));
      expect(await backend.outcomes.linksOf({ of: "blobs", blobCount: 2 })).toEqual([
        linkOf(utf8("zero")),
        linkOf(utf8("three")),
      ]);
    });

    it("gives back the rows and the results kept for a mapping and an input, and nothing for another of either", async () => {
      const backend = await openNew();
      await keep(backend, mapping, input, rowsGiven("one", "two"));
      expect(await keptIn(backend, mapping, input)).toEqual(rowsKept("one", "two"));
      expect(await keptIn(backend, otherMapping, input)).toBeUndefined();
      expect(await keptIn(backend, mapping, otherInput)).toBeUndefined();
      expect(await keptIn(backend, input, mapping)).toBeUndefined();
    });

    it("gives a row that was given twice once, where it was first given", async () => {
      const backend = await openNew();
      await keep(backend, mapping, input, rowsGiven("two", "one", "two"));
      expect(await keptIn(backend, mapping, input)).toEqual(rowsKept("two", "one"));
    });

    it("gives back an outcome with no rows, and one that is a failure", async () => {
      const backend = await openNew();
      await keep(backend, mapping, input, rowsGiven());
      await keep(backend, mapping, otherInput, thrown);
      expect(await keptIn(backend, mapping, input)).toEqual(rowsKept());
      expect(await keptIn(backend, mapping, otherInput)).toEqual(failureKept);
    });

    it("gives each outcome its own rows, where another has the same mapping or the same input", async () => {
      const backend = await openNew();
      const outcomes = [
        [mapping, input, ["one", "two"]],
        [otherMapping, input, ["three"]],
        [mapping, otherInput, ["two"]],
      ] as const;
      for (const [ofMapping, ofInput, rows] of outcomes) await keep(backend, ofMapping, ofInput, rowsGiven(...rows));
      for (const [ofMapping, ofInput, rows] of outcomes)
        expect(await keptIn(backend, ofMapping, ofInput)).toEqual(rowsKept(...rows));
    });

    it("gives the outcome last kept for a mapping and an input", async () => {
      const backend = await openNew();
      await keep(backend, mapping, input, rowsGiven("one", "two"));
      await keep(backend, mapping, input, thrown);
      expect(await keptIn(backend, mapping, input)).toEqual(failureKept);
      await keep(backend, mapping, input, rowsGiven("three"));
      expect(await keptIn(backend, mapping, input)).toEqual(rowsKept("three"));
    });

    it("leaves what was kept before where a keep fails partway", async () => {
      const backend = await openNew();
      await keep(backend, mapping, input, rowsGiven("one"));
      const failure = new Error("cut short");
      const valuesCutShort = cutShort(new Map<string, FieldValue>([["length", 5]]), failure);
      const cutOutcome = {
        outcome: { rows: [keptRow("two", { length: 3 }), { ...keptRow("three"), valuesByField: valuesCutShort }] },
        objects: rowsGiven("two", "three").objects,
      };
      await expect(keep(backend, mapping, input, cutOutcome)).rejects.toBe(failure);
      expect(await keptIn(backend, mapping, input)).toEqual(rowsKept("one"));
      await expect(keep(backend, mapping, otherInput, cutOutcome)).rejects.toBe(failure);
      expect(await keptIn(backend, mapping, otherInput)).toBeUndefined();
      expect(await backend.outcomes.keptObjectAt(linkOf(utf8("two")))).toBeUndefined();
    });

    it("keeps the blobs and the rows apart, so that neither is given as the other", async () => {
      const backend = await openNew();
      const blobs = blobsOf("a blob");
      await backend.blobs.put(blobs);
      await keep(backend, mapping, input, rowsGiven("a row"));
      expect(await backend.blobs.get(keptObjectOf("a row").link)).toBeUndefined();
      expect(await heldLinksOf(backend)).toEqual([...blobs.keys()]);
      expect(await backend.outcomes.keptObjectAt(keptObjectOf("a row").link)).toEqual(utf8("a row"));
      expect(await backend.outcomes.keptObjectAt(keptObjectOf("a blob").link)).toBeUndefined();
    });

    it("keeps objects given with no outcome, apart from the blobs and as the outcome of no step", async () => {
      const backend = await openNew();
      const objects = blobsOf("a group", "its members");
      await backend.outcomes.keepObjects(objects);
      for (const [link, bytes] of objects) {
        expect(await backend.outcomes.keptObjectAt(link)).toEqual(bytes);
        expect(await backend.blobs.get(link)).toBeUndefined();
      }
      expect(await backend.outcomes.inputsLackingOutcome(stepsOf(mapping, ...objects.keys()))).toEqual([
        ...objects.keys(),
      ]);
    });

    it("gives what steps gave in the order of their inputs and of what the mapping gave of each", async () => {
      const backend = await openNew();
      await keep(backend, mapping, input, rowsGiven("b", "a"));
      await keep(backend, otherMapping, input, rowsGiven("c", "a"));
      await keep(backend, mapping, otherInput, rowsGiven("d", "b"));
      await keep(backend, otherMapping, otherInput, thrown);
      const rows: RowsQuery = { of: "outcomeRows", steps: stepsOf(mapping, otherInput, input) };
      const others: RowsQuery = { of: "outcomeRows", steps: stepsOf(otherMapping, otherInput, input) };
      expect(await backend.outcomes.objectsOf(rows)).toEqual(["d", "b", "a"].map(keptObjectOf));
      expect(await backend.outcomes.linksOf(rows)).toEqual(["d", "b", "a"].map((row) => linkOf(utf8(row))));
      expect(
        await backend.outcomes.objectsOf({ of: "results", rows: { of: "rowsUnion", rows: [others, rows] } }),
      ).toEqual(["it threw", ...["c", "a", "d", "b"].map(successOf)].map(keptObjectOf));
    });

    it("gives the links of its blobs, and is not asked for their bytes as for those of what an outcome gave", async () => {
      const backend = await openNew();
      const blobs = blobsOf("one");
      await backend.blobs.put(blobs);
      expect(await backend.outcomes.linksOf({ of: "blobs", blobCount: 1 })).toEqual([...blobs.keys()]);
      // @ts-expect-error: the blobs of the store are kept apart from what the outcomes gave.
      await expect(backend.outcomes.objectsOf({ of: "blobs", blobCount: 1 })).rejects.toThrow();
    });

    it("gives what the rows hold under a field, in the order the rows first hold them", async () => {
      const backend = await openNew();
      await keep(
        backend,
        mapping,
        input,
        rowsWithValues({ one: { to: "x", from: "y" }, two: { to: "z" }, three: { to: "x" }, four: {} }),
      );
      const rows: RowsQuery = { of: "outcomeRows", steps: stepsOf(mapping, input) };
      expect(await backend.outcomes.linksOf({ of: "linksAt", rows, field: "to" })).toEqual(["x", "z"]);
      expect(await backend.outcomes.linksOf({ of: "linksAt", rows, field: "from" })).toEqual(["y"]);
      expect(await backend.outcomes.linksOf({ of: "linksAt", rows, field: "other" })).toEqual([]);
    });

    it("gives those of the rows that hold a value under a field, in the order they have among them all", async () => {
      const backend = await openNew();
      await keep(
        backend,
        mapping,
        input,
        rowsWithValues({
          one: { size: 2, name: "a" },
          two: { size: 3, name: "a" },
          three: { size: 2, name: "b" },
          four: { size: "2", flag: utf8("2") },
          five: {},
        }),
      );
      const rows: RowsQuery = { of: "outcomeRows", steps: stepsOf(mapping, input) };
      const where = (field: string, value: FieldValue, among: RowsQuery = rows): RowsQuery => ({
        of: "rowsWhere",
        rows: among,
        field,
        value,
      });
      const namesOf = async (query: RowsQuery) =>
        (await backend.outcomes.objectsOf(query)).map(({ bytes }) => textOf(bytes));
      expect(await namesOf(where("size", 2))).toEqual(["one", "three"]);
      expect(await namesOf(where("size", "2"))).toEqual(["four"]);
      expect(await namesOf(where("flag", utf8("2")))).toEqual(["four"]);
      expect(await namesOf(where("flag", "2"))).toEqual([]);
      expect(await namesOf(where("name", "a", where("size", 2)))).toEqual(["one"]);
      expect(await namesOf(where("other", 2))).toEqual([]);
      expect(await backend.outcomes.countOf(where("size", 2))).toBe(2);
      expect(await backend.outcomes.countOf(rows)).toBe(5);
    });

    it("gives those of the rows that hold under a field the link of one among others, in the order they have among them all", async () => {
      const backend = await openNew();
      const linkTo = (row: string) => linkOf(utf8(row));
      await keep(
        backend,
        mapping,
        input,
        rowsWithValues({
          one: { to: linkTo("far") },
          two: { to: linkTo("near") },
          three: { to: linkTo("nowhere") },
          four: { from: linkTo("near") },
          five: { to: linkTo("near") },
        }),
      );
      await keep(backend, otherMapping, input, rowsWithValues({ near: { size: 1 }, far: { size: 2 }, apart: {} }));
      const rows: RowsQuery = { of: "outcomeRows", steps: stepsOf(mapping, input) };
      const others: RowsQuery = { of: "outcomeRows", steps: stepsOf(otherMapping, input) };
      const linkingAmong = (members: MemberQuery, field = "to"): RowsQuery => ({
        of: "rowsLinkingAmong",
        rows,
        field,
        members,
      });
      const namesOf = async (query: RowsQuery) =>
        (await backend.outcomes.objectsOf(query)).map(({ bytes }) => textOf(bytes));
      expect(await namesOf(linkingAmong(others))).toEqual(["one", "two", "five"]);
      expect(await namesOf(linkingAmong({ of: "rowsWhere", rows: others, field: "size", value: 1 }))).toEqual([
        "two",
        "five",
      ]);
      expect(await namesOf(linkingAmong({ of: "listed", links: new Set([linkTo("nowhere")]) }))).toEqual(["three"]);
      expect(await namesOf(linkingAmong(others, "from"))).toEqual(["four"]);
      expect(await backend.outcomes.countOf(linkingAmong(others))).toBe(3);
      expect(await backend.outcomes.objectsOf({ of: "results", rows: linkingAmong(others) })).toEqual(
        ["one", "two", "three", "four", "five"].map((row) => keptObjectOf(successOf(row))),
      );
    });

    it("gives each pair of rows that hold the same under a field of each, in the order of the first and then of the second", async () => {
      const backend = await openNew();
      await keep(
        backend,
        mapping,
        input,
        rowsWithValues({ one: { size: 2 }, two: { size: "2" }, three: { size: 2 }, four: {}, five: { size: 7 } }),
      );
      await keep(
        backend,
        otherMapping,
        input,
        rowsWithValues({ six: { count: "2" }, seven: { count: 2 }, eight: { count: utf8("2") }, nine: { count: 2 } }),
      );
      const rows: RowsQuery = { of: "outcomeRows", steps: stepsOf(mapping, input) };
      const others: RowsQuery = { of: "outcomeRows", steps: stepsOf(otherMapping, input) };
      const linkTo = (row: string) => linkOf(utf8(row));
      const pairsOf = (left: RowsQuery, right: RowsQuery) =>
        backend.outcomes.pairsHoldingSame({ rows: left, field: "size" }, { rows: right, field: "count" });
      expect(await pairsOf(rows, others)).toEqual(
        [
          ["one", "seven"],
          ["one", "nine"],
          ["two", "six"],
          ["three", "seven"],
          ["three", "nine"],
        ].map(([left, right]) => [linkTo(left as string), linkTo(right as string)]),
      );
      expect(await pairsOf({ of: "rowsWhere", rows, field: "size", value: 7 }, others)).toEqual([]);
      expect(await pairsOf(others, others)).toEqual([]);
    });

    it("keeps rows given with no outcome with what each holds, which are listed and read as rows are", async () => {
      const backend = await openNew();
      const kept = ["one", "two", "three"].map(keptObjectOf);
      const [one, two, three] = kept.map(({ link }) => link) as [Link<unknown>, Link<unknown>, Link<unknown>];
      await backend.outcomes.keepRows(
        [
          { row: one, valuesByField: new Map([["size", 2]]) },
          { row: two, valuesByField: new Map([["size", 1]]) },
          { row: three, valuesByField: new Map([["size", 2]]) },
        ],
        blobsOf("one", "two", "three"),
      );
      const listed: RowsQuery = { of: "listed", links: new Set([three, one, two]) };
      const ofSizeTwo: RowsQuery = { of: "rowsWhere", rows: listed, field: "size", value: 2 };
      const namesOf = (objects: readonly KeptObject[]) => objects.map(({ bytes }) => textOf(bytes));
      expect(namesOf(await backend.outcomes.objectsOf(listed))).toEqual(["three", "one", "two"]);
      expect(namesOf(await backend.outcomes.objectsOf(ofSizeTwo))).toEqual(["three", "one"]);
      const [least, ...others] = namesOf(await backend.outcomes.rowsInOrder({ rows: listed, by: ["size"] }));
      expect([least, others.toSorted()]).toEqual(["two", ["one", "three"]]);
      expect(await backend.outcomes.objectsOf({ of: "results", rows: ofSizeTwo })).toEqual([]);
      expect(await backend.blobs.get(one)).toBeUndefined();
    });

    it("gives the rows of several put together each once, where it first comes going through them in turn", async () => {
      const backend = await openNew();
      await keep(backend, mapping, input, rowsWithValues({ one: { size: 1 }, two: { size: 2 }, three: { size: 1 } }));
      await keep(backend, otherMapping, input, rowsGiven("four", "two"));
      const rows: RowsQuery = { of: "outcomeRows", steps: stepsOf(mapping, input) };
      const others: RowsQuery = { of: "outcomeRows", steps: stepsOf(otherMapping, input) };
      const ofSizeOne: RowsQuery = { of: "rowsWhere", rows, field: "size", value: 1 };
      const union: RowsQuery = { of: "rowsUnion", rows: [others, ofSizeOne, rows] };
      expect((await backend.outcomes.objectsOf(union)).map(({ bytes }) => textOf(bytes))).toEqual([
        "four",
        "two",
        "one",
        "three",
      ]);
      expect(await backend.outcomes.countOf(union)).toBe(4);
      expect(await backend.outcomes.objectsOf({ of: "results", rows: union })).toEqual(
        ["four", "two", "one", "three"].map((row) => keptObjectOf(successOf(row))),
      );
    });

    it("gives every result of the steps behind rows that a value is asked of", async () => {
      const backend = await openNew();
      await keep(backend, mapping, input, rowsWithValues({ one: { size: 1 }, two: { size: 2 } }));
      await keep(backend, mapping, otherInput, thrown);
      const rows: RowsQuery = { of: "outcomeRows", steps: stepsOf(mapping, input, otherInput) };
      expect(
        await backend.outcomes.objectsOf({ of: "results", rows: { of: "rowsWhere", rows, field: "size", value: 1 } }),
      ).toEqual([successOf("one"), successOf("two"), "it threw"].map(keptObjectOf));
    });

    it("gives rows in the order of what they hold under fields: none, numbers, strings by code point, bytes, and then by their links", async () => {
      const backend = await openNew();
      const valuesByRow: Record<string, Record<string, FieldValue>> = {
        bytes: { rank: Uint8Array.of(0) },
        astral: { rank: "\u{1F600}" },
        highInPlane: { rank: "\uFF5E" },
        ten: { rank: 10 },
        nine: { rank: 9, group: "b" },
        alsoNine: { rank: 9, group: "a" },
        none: {},
        text: { rank: "10" },
      };
      await keep(backend, mapping, input, rowsWithValues(valuesByRow));
      const rows: RowsQuery = { of: "outcomeRows", steps: stepsOf(mapping, input) };
      const namesIn = async (by: readonly string[], stretch?: Stretch) =>
        (await backend.outcomes.rowsInOrder({ rows, by }, stretch)).map(({ bytes }) => textOf(bytes));
      const byRank = ["none", "alsoNine", "nine", "ten", "text", "highInPlane", "astral", "bytes"];
      expect(await namesIn(["rank", "group"])).toEqual(byRank);
      const byLink = Object.keys(valuesByRow).sort((a, b) => (linkOf(utf8(a)) < linkOf(utf8(b)) ? -1 : 1));
      expect(await namesIn([])).toEqual(byLink);
      expect(await namesIn(["other"])).toEqual(byLink);
      expect(await namesIn(["rank", "group"], new Stretch(2, 3))).toEqual(byRank.slice(2, 5));
      expect(await namesIn(["rank", "group"], new Stretch(6, 5))).toEqual(byRank.slice(6));
      expect(await namesIn(["rank", "group"], new Stretch(8, 1))).toEqual([]);
      expect(await namesIn(["rank", "group"], new Stretch(0, 0))).toEqual([]);
      const ofNine: RowsQuery = { of: "rowsWhere", rows, field: "rank", value: 9 };
      expect(
        (await backend.outcomes.rowsInOrder({ rows: ofNine, by: ["group"] })).map(({ bytes }) => textOf(bytes)),
      ).toEqual(["alsoNine", "nine"]);
    });

    it("gives rows by a number too large for an integer of 64 bits as the number it is", async () => {
      const backend = await openNew();
      const int64WrapOf1e20 = 1e20 - 5 * 2 ** 64;
      await keep(
        backend,
        mapping,
        input,
        rowsWithValues({ b: { size: 2e20 }, a: { size: 1e20 }, c: { size: int64WrapOf1e20 } }),
      );
      const rows: RowsQuery = { of: "outcomeRows", steps: stepsOf(mapping, input) };
      const namesOf = (kept: readonly KeptObject[]) => kept.map(({ bytes }) => textOf(bytes));
      expect(namesOf(await backend.outcomes.objectsOf({ of: "rowsWhere", rows, field: "size", value: 1e20 }))).toEqual([
        "a",
      ]);
      expect(namesOf(await backend.outcomes.rowsInOrder({ rows, by: ["size"] }))).toEqual(["c", "a", "b"]);
    });

    it("gives what mappings gave of the blobs put, of the rows of another, of its results, and of what its rows link to", async () => {
      const backend = await openNew();
      await backend.blobs.put(blobsOf("a", "b", "c"));
      const [a, b, c] = [linkOf(utf8("a")), linkOf(utf8("b")), linkOf(utf8("c"))];
      await keep(backend, mapping, a, rowsWithValues({ one: { to: c } }));
      await keep(backend, mapping, b, thrown);
      await keep(backend, mapping, c, rowsGiven("unread"));
      await keep(backend, otherMapping, linkOf(utf8("one")), rowsGiven("of a row"));
      await keep(backend, otherMapping, linkOf(utf8("it threw")), rowsGiven("of a result"));
      await keep(backend, otherMapping, c, rowsGiven("of a linked blob"));
      const rows: RowsQuery = { of: "outcomeRows", steps: { inputs: { of: "blobs", blobCount: 2 }, mapping } };
      const rowsOf = (inputs: Steps["inputs"]) =>
        backend.outcomes.objectsOf({ of: "outcomeRows", steps: { inputs, mapping: otherMapping } });
      expect(await backend.outcomes.objectsOf(rows)).toEqual([keptObjectOf("one")]);
      expect(await rowsOf(rows)).toEqual([keptObjectOf("of a row")]);
      expect(await rowsOf({ of: "results", rows })).toEqual([keptObjectOf("of a result")]);
      expect(await rowsOf({ of: "linksAt", rows, field: "to" })).toEqual([keptObjectOf("of a linked blob")]);
    });

    it("gives the inputs that the mapping has no outcome of, in their order", async () => {
      const backend = await openNew();
      await keep(backend, mapping, input, rowsGiven());
      await keep(backend, otherMapping, input, thrown);
      await keep(backend, mapping, otherInput, rowsGiven("one"));
      const neitherInput = linkOf(utf8("neither input"));
      const inputs = { of: "listed", links: new Set([neitherInput, input, otherInput]) } as const;
      expect(await backend.outcomes.inputsLackingOutcome({ inputs, mapping })).toEqual([neitherInput]);
      expect(await backend.outcomes.inputsLackingOutcome({ inputs, mapping: otherMapping })).toEqual([
        neitherInput,
        otherInput,
      ]);
    });
  });
}
