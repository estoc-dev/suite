import { describe, expect, it, onTestFinished } from "vitest";
import { runOn, sql } from "../../src/sqlite.ts";
import { wasmMemoryDatabase } from "../../src/wasm.ts";

describe("a connection opened on a database that `wasmMemoryDatabase` gave", () => {
  it("attaches one that another call of it gave", async () => {
    const connection = (await wasmMemoryDatabase()).open();
    onTestFinished(() => connection.close());
    connection.attach("beside", await wasmMemoryDatabase());
    runOn(connection, sql`CREATE TABLE beside.items (id INTEGER PRIMARY KEY)`);
    runOn(connection, sql`INSERT INTO beside.items VALUES (1)`);
    expect(runOn(connection, sql`SELECT id FROM beside.items`)).toEqual([{ id: 1 }]);
  });

  it("leaves the functions of another connection where it is closed again", async () => {
    const database = await wasmMemoryDatabase();
    const closed = database.open();
    closed.defineFunctionNamed("first", () => 1);
    closed.close();
    const connection = database.open();
    onTestFinished(() => connection.close());
    connection.defineFunctionNamed("second", () => 2);
    closed.close();
    expect(runOn(connection, sql`SELECT second() AS result`)).toEqual([{ result: 2 }]);
  });
});
