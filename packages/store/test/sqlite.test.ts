import { describe, expect, it, onTestFinished } from "vitest";
import { runInTransactionOn, runOn, type SqliteConnection, sql } from "../src/sqlite.ts";
import { memoryDatabase } from "./databases.ts";

function connectionWithItems(): SqliteConnection {
  const connection = memoryDatabase().open();
  onTestFinished(() => connection.close());
  runOn(connection, sql`CREATE TABLE items (id INTEGER PRIMARY KEY)`);
  return connection;
}

const item = (id: number) => sql`INSERT INTO items VALUES (${id})`;
const itemsOn = (connection: SqliteConnection) =>
  runOn(connection, sql`SELECT id FROM items ORDER BY id`).map(({ id }) => id);

describe("statements run in a transaction", () => {
  it("are all kept, and give the rows of the last of them", () => {
    const connection = connectionWithItems();
    const rows = runInTransactionOn(connection, [item(1), item(2), sql`SELECT count(*) AS itemCount FROM items`]);
    expect(rows).toEqual([{ itemCount: 2 }]);
    expect(itemsOn(connection)).toEqual([1, 2]);
  });

  it("leave nothing of those before one that fails", () => {
    const connection = connectionWithItems();
    expect(() => runInTransactionOn(connection, [item(1), item(1)])).toThrow("UNIQUE constraint failed");
    expect(itemsOn(connection)).toEqual([]);
    expect(connection.isInTransaction).toBe(false);
  });

  it("leave nothing where what gives them throws partway", () => {
    const connection = connectionWithItems();
    const failure = new Error("cut short");
    function* cutShort() {
      yield item(1);
      throw failure;
    }
    expect(() => runInTransactionOn(connection, cutShort())).toThrow(failure);
    expect(itemsOn(connection)).toEqual([]);
  });

  it("are refused where they are given asynchronously, and none of them is run", () => {
    const connection = connectionWithItems();
    async function* givenLater() {
      yield item(1);
    }
    // @ts-expect-error: the statements are all given before the transaction commits.
    expect(() => runInTransactionOn(connection, givenLater())).toThrow(TypeError);
    expect(itemsOn(connection)).toEqual([]);
    expect(connection.isInTransaction).toBe(false);
  });
});
