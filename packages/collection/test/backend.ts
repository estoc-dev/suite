import { encodeObject, type Link, linkOf } from "@estoc/object";
import { descending, type FieldValue, type OrderingField } from "@estoc/query";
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
const ascending = (field: string): OrderingField => ({ field, direction: "ascending" });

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

    it("keeps rows given with no outcome with what each holds, and gives them as rows are given, in the order they are listed, with no results", async () => {
      const backend = await openNew();
      const names = ["first", "second", "third"];
      const rowsKeptWith = names.map((name, index) => ({
        row: linkOf(utf8(name)),
        valuesByField: new Map<string, FieldValue>([
          ["index", index],
          ["row", linkOf(utf8(`row of ${name}`))],
        ]),
      }));
      await backend.outcomes.keepRows(rowsKeptWith, blobsOf(...names));
      const [first, second, third] = names.map((name) => linkOf(utf8(name))) as [
        Link<unknown>,
        Link<unknown>,
        Link<unknown>,
      ];
      const listed: RowsQuery = { of: "listed", links: new Set([third, first]) };

      expect(await backend.outcomes.objectsOf(listed)).toEqual(["third", "first"].map(keptObjectOf));
      expect(await backend.outcomes.linksOf({ of: "rowsWhere", rows: listed, field: "index", value: 2 })).toEqual([
        third,
      ]);
      expect(
        await backend.outcomes.linksOf({ of: "rowsWithin", rows: listed, field: "index", start: 0, end: 2 }),
      ).toEqual([first]);
      expect(await backend.outcomes.linksOf({ of: "linksAt", rows: listed, field: "row" })).toEqual(
        ["third", "first"].map((name) => linkOf(utf8(`row of ${name}`))),
      );
      expect(await backend.outcomes.objectsOf({ of: "results", rows: listed })).toEqual([]);
      expect(await backend.outcomes.countOf({ of: "results", rows: listed })).toBe(0);
      expect(await backend.outcomes.inputsLackingOutcome(stepsOf(mapping, second))).toEqual([second]);
      expect(await backend.blobs.get(first)).toBeUndefined();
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

    it("gives those of the rows that hold under a field an integer from the start of a range on and below its end, in the order they have among them all", async () => {
      const backend = await openNew();
      await keep(
        backend,
        mapping,
        input,
        rowsWithValues({ one: { size: 2 }, two: { size: 5 }, three: { size: -1 }, four: { size: 3 }, five: {} }),
      );
      const rows: RowsQuery = { of: "outcomeRows", steps: stepsOf(mapping, input) };
      const within = (start: number, end: number, among: RowsQuery = rows): RowsQuery => ({
        of: "rowsWithin",
        rows: among,
        field: "size",
        start,
        end,
      });
      const namesOf = async (query: RowsQuery) =>
        (await backend.outcomes.objectsOf(query)).map(({ bytes }) => textOf(bytes));
      expect(await namesOf(within(2, 5))).toEqual(["one", "four"]);
      expect(await namesOf(within(-1, 3))).toEqual(["one", "three"]);
      expect(await namesOf(within(3, 3))).toEqual([]);
      expect(await namesOf(within(3, 9, within(-5, 4)))).toEqual(["four"]);
      expect(await namesOf(within(Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER))).toEqual([
        "one",
        "two",
        "three",
        "four",
      ]);
      expect(await backend.outcomes.countOf(within(2, 6))).toBe(3);
      expect(await backend.outcomes.objectsOf({ of: "results", rows: within(2, 3) })).toHaveLength(5);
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

    it("gives the rows of two sides that hold the same under each two fields told, in the order of those on the left and under each of those on the right", async () => {
      const backend = await openNew();
      const linkTo = (row: string) => linkOf(utf8(row));
      await keep(
        backend,
        mapping,
        input,
        rowsWithValues({
          one: { size: 2, name: "a" },
          two: { size: 3, name: "b" },
          three: { size: "2", name: "a" },
          four: { name: "a" },
          five: { size: 9, name: "a" },
        }),
      );
      await keep(
        backend,
        otherMapping,
        input,
        rowsWithValues({
          far: { count: 3, label: "b" },
          near: { count: 2, label: "a" },
          twin: { count: 2, label: "x" },
          bare: {},
        }),
      );
      const left: RowsQuery = { of: "outcomeRows", steps: stepsOf(mapping, input) };
      const right: RowsQuery = { of: "outcomeRows", steps: stepsOf(otherMapping, input) };
      const named = (sides: readonly (readonly [Link<unknown>, Link<unknown> | undefined])[]) =>
        sides.map(([leftRow, rightRow]) => [leftRow, rightRow]);
      const bySize = [
        { rows: left, fields: ["size"] },
        { rows: right, fields: ["count"] },
      ] as const;
      const byBoth = [
        { rows: left, fields: ["size", "name"] },
        { rows: right, fields: ["count", "label"] },
      ] as const;

      expect(named(await backend.outcomes.sidesHoldingSame(...bySize))).toEqual([
        [linkTo("one"), linkTo("near")],
        [linkTo("one"), linkTo("twin")],
        [linkTo("two"), linkTo("far")],
      ]);
      expect(named(await backend.outcomes.sidesHoldingSame(...byBoth))).toEqual([
        [linkTo("one"), linkTo("near")],
        [linkTo("two"), linkTo("far")],
      ]);
      expect(named(await backend.outcomes.sidesIfAnyHoldingSame(...byBoth))).toEqual([
        [linkTo("one"), linkTo("near")],
        [linkTo("two"), linkTo("far")],
        [linkTo("three"), undefined],
        [linkTo("four"), undefined],
        [linkTo("five"), undefined],
      ]);
      const ofNone = { rows: { of: "listed", links: new Set<Link<unknown>>() }, fields: ["count"] } as const;
      expect(await backend.outcomes.sidesHoldingSame(bySize[0], ofNone)).toEqual([]);
      expect(named(await backend.outcomes.sidesIfAnyHoldingSame(bySize[0], ofNone))).toEqual(
        ["one", "two", "three", "four", "five"].map((row) => [linkTo(row), undefined]),
      );
      expect(await backend.outcomes.sidesIfAnyHoldingSame(ofNone, bySize[1])).toEqual([]);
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
      const namesIn = async (fields: readonly string[], stretch?: Stretch) =>
        (await backend.outcomes.rowsInOrder({ rows, by: fields.map(ascending) }, stretch)).map(({ bytes }) =>
          textOf(bytes),
        );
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
        (await backend.outcomes.rowsInOrder({ rows: ofNine, by: [ascending("group")] })).map(({ bytes }) =>
          textOf(bytes),
        ),
      ).toEqual(["alsoNine", "nine"]);
    });

    it("gives rows the other way by a field that is descending, those that hold nothing under it last", async () => {
      const backend = await openNew();
      const valuesByRow = {
        none: {},
        low: { rank: 1, group: "a" },
        high: { rank: 2, group: "a" },
        alsoHigh: { rank: 2, group: "b" },
      };
      await keep(backend, mapping, input, rowsWithValues(valuesByRow));
      const rows: RowsQuery = { of: "outcomeRows", steps: stepsOf(mapping, input) };
      const namesIn = async (...by: readonly OrderingField[]) =>
        (await backend.outcomes.rowsInOrder({ rows, by })).map(({ bytes }) => textOf(bytes));
      expect(await namesIn(descending("rank"), ascending("group"))).toEqual(["high", "alsoHigh", "low", "none"]);
      expect(await namesIn(descending("rank"), descending("group"))).toEqual(["alsoHigh", "high", "low", "none"]);
      expect(await namesIn(ascending("rank"), descending("group"))).toEqual(["none", "low", "alsoHigh", "high"]);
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
      expect(namesOf(await backend.outcomes.rowsInOrder({ rows, by: [ascending("size")] }))).toEqual(["c", "a", "b"]);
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
