import { encodeObject, Reference } from "@estoc/object";
import {
  ascending,
  descending,
  heldBlobs,
  type OrderingField,
  QueryableSnapshot,
  rowsInIndexOrder,
} from "@estoc/query";
import type { RecordStore } from "@estoc/record";
import { boolean, bytes, integer, link, optional, schema, string } from "@estoc/schema";
import { BlobsBackend } from "@estoc/store";
import { describe, expect, it } from "vitest";
import { heldRowsInOrder, toHere, toThere } from "../../query/test/rows-held.ts";
import { newRecordStore, wrappedStoreOf } from "../../record/test/stores.ts";
import { memoryDatabase } from "../../store/test/databases.ts";
import { TableQueryable } from "../src/index.ts";

const queryableOn = (store: RecordStore) => new TableQueryable(store, memoryDatabase());

describe("the rows a table queryable puts in order", () => {
  it("go by an integer in the order of the numbers, those below zero first", async () => {
    const held = schema("Held", { value: integer() });
    const [least, greatest] = [Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER];
    const values = [-24, greatest, 24, -1, least, 0, greatest - 1, -2, 1];
    const rows = await heldRowsInOrder(
      queryableOn,
      held,
      values.map((value) => ({ value })),
      ascending("value"),
    );
    expect(rows.map(({ data }) => data.value)).toEqual([least, -24, -2, -1, 0, 1, 24, greatest - 1, greatest]);
  });

  it("go by a string in the order of its code points, one that another begins with first", async () => {
    const held = schema("Held", { value: string() });
    const values = ["alice", "\u{1F600}", "Bob", "Al", "Zoë", "￿", "Bobby", "", "Alice"];
    const withU0000 = ["a\u0000b", "a", "a\u0000", "\u0000", "draft", "﻿draft", "﻿"];
    const writtenData = [...values, ...withU0000].map((value) => ({ value }));
    const rows = await heldRowsInOrder(queryableOn, held, writtenData, ascending("value"));
    expect(rows.map(({ data }) => data.value)).toEqual([
      "",
      "\u0000",
      "Al",
      "Alice",
      "Bob",
      "Bobby",
      "Zoë",
      "a",
      "a\u0000",
      "a\u0000b",
      "alice",
      "draft",
      "﻿",
      "﻿draft",
      "￿",
      "\u{1F600}",
    ]);
  });

  it("go by bytes one byte after another, those that others begin with first", async () => {
    const held = schema("Held", { value: bytes() });
    const values = [Uint8Array.of(1, 1), Uint8Array.of(1), Uint8Array.of(2), Uint8Array.of()];
    const rows = await heldRowsInOrder(
      queryableOn,
      held,
      values.map((value) => ({ value })),
      ascending("value"),
    );
    expect(rows.map(({ data }) => data.value)).toEqual([
      Uint8Array.of(),
      Uint8Array.of(1),
      Uint8Array.of(1, 1),
      Uint8Array.of(2),
    ]);
  });

  it("go by a boolean with false first, and by a link in the order of its string", async () => {
    const answered = schema("Answered", { value: boolean() });
    const answers = await heldRowsInOrder(
      queryableOn,
      answered,
      [{ value: true }, { value: false }],
      ascending("value"),
    );
    expect(answers.map(({ data }) => data.value)).toEqual([false, true]);

    const pointed = schema("Pointed", { value: link() });
    const pointers = await heldRowsInOrder(
      queryableOn,
      pointed,
      [{ value: toThere }, { value: toHere }],
      ascending("value"),
    );
    expect(pointers.map(({ data }) => data.value.link)).toEqual([toHere.link, toThere.link].toSorted());
  });

  it("go first where they hold nothing under a field, last where it is descending, and by a field asked after it where they hold the same", async () => {
    const ranked = schema("Ranked", { rank: optional(integer()), at: integer() });
    const [absent, low, high, alsoHigh] = [{ at: 4 }, { at: 3, rank: 1 }, { at: 1, rank: 2 }, { at: 5, rank: 2 }];
    const writtenData = [low, alsoHigh, absent, high];
    const dataBy = async (...by: readonly OrderingField<"rank" | "at">[]) =>
      (await heldRowsInOrder(queryableOn, ranked, writtenData, ...by)).map(({ data }) => data);

    expect(await dataBy(ascending("rank"), ascending("at"))).toEqual([absent, low, high, alsoHigh]);
    expect(await dataBy(descending("rank"), ascending("at"))).toEqual([high, alsoHigh, low, absent]);
    expect(await dataBy(descending("rank"), descending("at"))).toEqual([alsoHigh, high, low, absent]);
    expect(await dataBy(ascending("rank"), descending("at"))).toEqual([absent, low, alsoHigh, high]);
  });

  it("go by their other fields, where they hold the same under those asked for", async () => {
    const crate = schema("Crate", { weight: integer(), tier: integer(), aisle: string(), from: link() });
    const load = schema("Load", { weight: integer(), tier: integer(), aisle: string() });
    const crates = heldBlobs.rowsOf(crate);
    const loads = crates.rowsTaking(load, (taking) => [
      taking.field("aisle", "aisle"),
      taking.field("weight", "weight"),
      taking.field("tier", "tier"),
    ]);
    const loadAtIndex = schema("Load At Index", {
      index: integer(),
      weight: integer(),
      tier: integer(),
      aisle: string(),
    });
    const loadsInOrder = (by: readonly OrderingField<"weight">[]) =>
      loads
        .orderedBy(...by)
        .rowsTaking(loadAtIndex, (taking) => [
          taking.field("index", "index"),
          taking.fieldAt("weight", "row", "weight"),
          taking.fieldAt("tier", "row", "tier"),
          taking.fieldAt("aisle", "row", "aisle"),
        ]);
    const writtenCrates = [
      { weight: 2, tier: 9, aisle: "" },
      { weight: 2, tier: 4, aisle: "b" },
      { weight: 2, tier: 4, aisle: "a" },
      { weight: 1, tier: 8, aisle: "" },
    ].map((data) => encodeObject(crate, { ...data, from: Reference.fromBlob(crate) }));
    const store = newRecordStore(new BlobsBackend(memoryDatabase()));
    await wrappedStoreOf(store).commit({ roots: writtenCrates });
    const snapshot = await store.snapshot();
    const queryable = queryableOn(store);

    const read = async (by: readonly OrderingField<"weight">[]) =>
      [
        await new QueryableSnapshot(queryable, snapshot).rowsInOrderOf(crates.orderedBy(...by)),
        rowsInIndexOrder(await queryable.readsAt(snapshot).rowsOf(loadsInOrder(by))),
      ].map((rows) => rows.map(({ data }) => [data.weight, data.tier, data.aisle]));
    const byWeight = [
      [1, 8, ""],
      [2, 4, "a"],
      [2, 4, "b"],
      [2, 9, ""],
    ];
    const byTier = [
      [2, 4, "a"],
      [2, 4, "b"],
      [1, 8, ""],
      [2, 9, ""],
    ];
    expect(await read([ascending("weight")])).toEqual([byWeight, byWeight]);
    expect(await read([])).toEqual([byTier, byTier]);
  });

  it("are one row at most where their schema has no field", async () => {
    const nothing = schema("Nothing", {});
    const rows = await heldRowsInOrder(queryableOn, nothing, [{}, {}]);
    expect(rows.map(({ data }) => data)).toEqual([{}]);
  });
});
