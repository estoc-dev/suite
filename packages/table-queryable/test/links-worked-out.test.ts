import { encodeObject, type SchemaObject } from "@estoc/object";
import { ascending, heldBlobs, type RowQuery } from "@estoc/query";
import { integer, schema } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { describe, expect, it, vi } from "vitest";
import { memoryDatabase } from "../../store/test/databases.ts";
import { TableQueryable } from "../src/index.ts";

const card = schema("Card", { at: integer(), weight: integer() });
const load = schema("Load", { weight: integer() });
const cards = heldBlobs.rowsOf(card);
const loads = cards.rowsTaking(load, (taking) => [taking.field("weight", "weight")]);

async function countLinksWorkedOut(rows: RowQuery<SchemaObject>, cardCount: number): Promise<number> {
  const store = new Store(new BlobsBackend(memoryDatabase()));
  const defineFunctionNamed = store.connection.defineFunctionNamed.bind(store.connection);
  let count = 0;
  vi.spyOn(store.connection, "defineFunctionNamed").mockImplementation((name, resultOf) =>
    defineFunctionNamed(name, (values) => {
      if (name === "link_of_object") count += 1;
      return resultOf(values);
    }),
  );
  const queryable = new TableQueryable(store, memoryDatabase());
  await store.commit({
    roots: Array.from({ length: cardCount }, (_, at) => encodeObject(card, { at, weight: at })),
  });
  const rowsRead = await queryable
    .readsOf(await store.readHead())
    .bind(rows)
    .readRoots();
  expect([...rowsRead]).not.toEqual([]);
  return count;
}

describe("the links worked out to read", () => {
  it("a page of rows in order are as many, however many rows are in order", async () => {
    const page = loads.orderedBy(ascending("weight")).rowsWithin("index", 0, 3);
    const countOfFew = await countLinksWorkedOut(page, 5);
    expect(countOfFew).toBeGreaterThan(0);
    expect(await countLinksWorkedOut(page, 50)).toBe(countOfFew);
  });

  it("the rows that rows in order link to are one for each, where those are rows put together", async () => {
    const loadsPutTogether = loads.union(heldBlobs.rowsOf(load));
    const loadsLinked = loadsPutTogether.orderedBy(ascending("weight")).collectionLinkedAt("row", loads.memberType);
    expect(await countLinksWorkedOut(loadsLinked, 50)).toBe(50);
  });

  it.each([
    ["in order", loads.orderedBy(ascending("weight")).rowsJoinedAt("row", loads)],
    ["joined", loads.rowsJoinedWhere(cards, (sides) => [sides.same("weight", "weight")]).rowsJoinedAt("left", loads)],
  ])("rows that a link of rows %s is joined at are twice as many for twice the rows", async (_, joinedRows) => {
    expect(await countLinksWorkedOut(joinedRows, 40)).toBe(2 * (await countLinksWorkedOut(joinedRows, 20)));
  });
});
