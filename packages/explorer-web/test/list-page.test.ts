import { decodeBlob, type Link, LinkValue } from "@estoc/object";
import { describe, expect, it } from "vitest";
import { readListPage } from "../src/list-page.ts";
import { ascendingBy, entriesOf, type GivenList, listOf, snapshotNameOf, sourceOf } from "./fixtures.ts";

async function pageOf(list: GivenList, from?: number, snapshotName?: Link<unknown>) {
  const source = sourceOf(list);
  const snapshot = snapshotName === undefined ? await source.snapshot() : source.snapshotNamed(snapshotName);
  const { columns, rows, ...rest } = await readListPage(snapshot, list.description, from);
  return { counts: rows.map((row) => row[columns.findIndex(({ name }) => name === "count")]), ...rest };
}

const countsFrom = (first: number, last: number) =>
  Array.from({ length: Math.abs(last - first) + 1 }, (_, index) => first + Math.sign(last - first) * index);

describe("a page of a list that is sorted by no field", () => {
  it("holds a column for each field of the row schema, in the order the schema holds them", async () => {
    const list = listOf("Entries", []);
    const { columns } = await readListPage(await sourceOf(list).snapshot(), list.description, undefined);
    expect(columns).toEqual([
      { name: "to", field: { type: "link", optional: true } },
      { name: "name", field: { type: "string" } },
      { name: "count", field: { type: "integer" } },
    ]);
  });
});

describe("a row of a page", () => {
  it("holds a value for each column, and none where the row leaves the field out", async () => {
    const target = decodeBlob(new Uint8Array([1]));
    const list = listOf("Entries", [
      { name: "alone", count: 1 },
      { name: "linked", count: 2, to: target },
    ]);
    const { rows } = await readListPage(await sourceOf(list).snapshot(), list.description, undefined);
    expect(rows).toEqual([
      [undefined, "alone", 1],
      [new LinkValue(target.link), "linked", 2],
    ]);
  });
});

describe("a page of a list", () => {
  const sortedList = (count: number) => listOf("Entries", entriesOf(count), ascendingBy("count"));

  it("holds the rows at the front, in the order of the list, where it reads from no place", async () => {
    expect(await pageOf(sortedList(120))).toEqual({
      counts: countsFrom(0, 49),
      start: 0,
      rowCount: 120,
      snapshot: snapshotNameOf(120),
      next: 50,
    });
  });

  it("holds the columns of the fields it is sorted by first, and after them the others", async () => {
    const list = listOf("Entries", entriesOf(1), ascendingBy("count", "name"));
    const { columns, rows } = await readListPage(await sourceOf(list).snapshot(), list.description, undefined);
    expect(columns.map(({ name }) => name)).toEqual(["count", "name", "to"]);
    expect(rows).toEqual([[0, "entry 0", undefined]]);
  });

  it("holds the rows after the place it reads from, between the pages beside it", async () => {
    expect(await pageOf(sortedList(200), 100)).toEqual({
      counts: countsFrom(100, 149),
      start: 100,
      rowCount: 200,
      snapshot: snapshotNameOf(200),
      previous: 50,
      next: 150,
    });
  });

  it("comes after the page at the front of the list where it reads from within a page of the front", async () => {
    expect(await pageOf(sortedList(120), 30)).toMatchObject({ counts: countsFrom(30, 79), previous: 0 });
  });

  it("holds, read of the snapshot of an earlier page, the rows as they were then", async () => {
    const list = sortedList(120);
    const second = await pageOf(list, 50);
    list.rows.push(...entriesOf(180).slice(120));
    expect(await pageOf(list, 50, second.snapshot)).toEqual(second);
    expect(await pageOf(list, 100, second.snapshot)).toMatchObject({ counts: countsFrom(100, 119), rowCount: 120 });
    expect(await pageOf(list, 100)).toMatchObject({
      counts: countsFrom(100, 149),
      rowCount: 180,
      snapshot: snapshotNameOf(180),
    });
  });

  it("holds no rows and stands beside no page where the list has none", async () => {
    expect(await pageOf(sortedList(0))).toEqual({ counts: [], start: 0, rowCount: 0, snapshot: snapshotNameOf(0) });
  });

  it("holds the rows left at the end of the list, with no page after it", async () => {
    expect(await pageOf(sortedList(120), 100)).toEqual({
      counts: countsFrom(100, 119),
      start: 100,
      rowCount: 120,
      snapshot: snapshotNameOf(120),
      previous: 50,
    });
  });
});
