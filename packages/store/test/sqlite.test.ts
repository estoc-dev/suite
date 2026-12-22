import { describe, expect, it, onTestFinished } from "vitest";
import {
  attachDerivedDatabase,
  joined,
  limitOf,
  readBytes,
  readLink,
  readNumber,
  readText,
  runInTransactionOn,
  runOn,
  type SqliteConnection,
  type SqliteValue,
  Stretch,
  sql,
} from "../src/sqlite.ts";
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

describe("a stretch of the rows a statement gives", () => {
  const idsIn = (stretch?: Stretch) => {
    const connection = connectionWithItems();
    runInTransactionOn(connection, [item(1), item(2), item(3)]);
    return runOn(connection, sql`SELECT id FROM items ORDER BY id ${limitOf(stretch)}`).map(({ id }) => id);
  };

  it("starts after as many rows as it says, and counts as many", () => {
    expect(idsIn(new Stretch(1, 1))).toEqual([2]);
    expect(idsIn(new Stretch(1, 5))).toEqual([2, 3]);
    expect(idsIn(new Stretch(1, 0))).toEqual([]);
  });

  it("is all of them where none is given", () => {
    expect(idsIn()).toEqual([1, 2, 3]);
  });

  it.each([
    [-1, 1],
    [1, -1],
    [0.5, 1],
    [0, Number.NaN],
    [0, 2 ** 53],
    [2 ** 53, 1],
  ])("is not made from %s for %s, which are not both counts", (start, count) => {
    expect(() => new Stretch(start, count)).toThrow("is no count");
  });

  it("is not read of an object that holds a start and a count, which the types refuse as well", () => {
    // @ts-expect-error: the start and the count of a stretch are held where no other object has them.
    expect(() => idsIn({ start: 1, count: 1 })).toThrow(TypeError);
  });

  it("is not read of a copy given another count, which the types refuse as well where it is spread", () => {
    const stretch = new Stretch(1, 1);
    // @ts-expect-error: a copy holds neither the start nor the count of the stretch.
    expect(() => idsIn({ ...stretch, count: -1 })).toThrow(TypeError);
    expect(() => idsIn(Object.assign({}, stretch, { count: -1 }))).toThrow(TypeError);
  });
});

describe("a string that a statement gives", () => {
  it("is the one the statement was given, also with a U+FEFF or a U+0000 that comes first", () => {
    const connection = memoryDatabase().open();
    onTestFinished(() => connection.close());
    runOn(connection, sql`CREATE TABLE notes (text)`);
    const texts = ["", "draft", "\uFEFFdraft", "\uFEFF", "dr\uFEFFaft", "\uFEFF\uFEFF", "\u0000draft", "\u{1F600}"];
    for (const text of texts) {
      expect(runOn(connection, sql`SELECT ${text} AS text`)).toEqual([{ text }]);
      runOn(connection, sql`INSERT INTO notes VALUES (${text})`);
    }
    const kept = runOn(connection, sql`SELECT text FROM notes ORDER BY rowid`);
    expect(kept.map(({ text }) => text)).toEqual(texts);
  });
});

describe("a value that a statement gives", () => {
  it("is read as any type it is of, and refused as one it is not of or where it is missing", () => {
    const connection = memoryDatabase().open();
    onTestFinished(() => connection.close());
    const link = `sha256:${"0".repeat(64)}`;
    const [row] = runOn(
      connection,
      sql`SELECT 7 AS count, 'draft' AS text, x'0102' AS bytes, ${link} AS link, NULL AS none`,
    );
    expect(readNumber(row?.count)).toBe(7);
    expect(readText(row?.text)).toBe("draft");
    expect(readBytes(row?.bytes)).toEqual(new Uint8Array([1, 2]));
    expect(readLink(row?.link)).toBe(link);
    expect(readText(row?.link)).toBe(link);
    expect(() => readNumber(row?.text)).toThrow("no number");
    expect(() => readText(row?.none)).toThrow("no text");
    expect(() => readBytes(row?.text)).toThrow("no bytes");
    expect(() => readLink(row?.text)).toThrow("no link");
    expect(() => readNumber(row?.missing)).toThrow("no number");
  });
});

describe("an integer of more bits than a number holds", () => {
  it("fails the statement that gives it", () => {
    const connection = memoryDatabase().open();
    onTestFinished(() => connection.close());
    expect(() => runOn(connection, sql`SELECT 9007199254740993 AS value`)).toThrow("too large");
  });

  it("fails the statement that passes it to a function, and the function is not called", () => {
    const connection = memoryDatabase().open();
    onTestFinished(() => connection.close());
    const given: (readonly SqliteValue[])[] = [];
    connection.defineFunctionNamed("counted", (values) => {
      given.push(values);
      return null;
    });
    expect(() => runOn(connection, sql`SELECT counted(9007199254740993)`)).toThrow("too large");
    expect(given).toEqual([]);
  });
});

describe("a function defined on a connection", () => {
  const values: readonly SqliteValue[] = [
    "",
    "﻿draft",
    "\u0000draft",
    "\u{1F600}",
    0,
    -1.5,
    2 ** 53,
    null,
    new Uint8Array([]),
    new Uint8Array([0, 255]),
  ];

  it("is given each value a statement passes as a statement gives that of a column, of any count of them, and gives the statement its result", () => {
    const connection = memoryDatabase().open();
    onTestFinished(() => connection.close());
    const given: (readonly SqliteValue[])[] = [];
    connection.defineFunctionNamed("counted", (values) => {
      given.push(values);
      return `${values.length} values`;
    });
    const passed = joined(
      values.map((value) => sql`${value}`),
      ", ",
    );

    expect(runOn(connection, sql`SELECT counted(${passed}) AS result`)).toEqual([{ result: "10 values" }]);
    expect(runOn(connection, sql`SELECT counted() AS result`)).toEqual([{ result: "0 values" }]);
    expect(given).toEqual([values, []]);
  });

  it("gives the statement what it returns as a statement gives that of a column, a number as one that may have a fraction", () => {
    const connection = memoryDatabase().open();
    onTestFinished(() => connection.close());
    connection.defineFunctionNamed("same", ([value]) => value ?? null);

    for (const value of values)
      expect(runOn(connection, sql`SELECT same(${value}) AS result`)).toEqual([{ result: value }]);
    const halved = runOn(connection, sql`SELECT typeof(same(${3})) AS type, same(${3}) / 2 AS half`);
    expect(halved).toEqual([{ type: "real", half: 1.5 }]);
  });

  it("fails the statement where it throws", () => {
    const connection = memoryDatabase().open();
    onTestFinished(() => connection.close());
    connection.defineFunctionNamed("refusing", () => {
      throw new Error("refused here");
    });
    expect(() => runOn(connection, sql`SELECT refusing(1)`)).toThrow("refused here");
  });
});

describe("a derived database", () => {
  const namesAttachedTo = (connection: SqliteConnection) =>
    runOn(connection, sql`PRAGMA database_list`).map(({ name }) => name);

  it("is attached under a name that is no plain word of SQL, with its tables", () => {
    const connection = connectionWithItems();
    attachDerivedDatabase(connection, 'worked-out "twice"', memoryDatabase(), [
      sql`CREATE TABLE IF NOT EXISTS "worked-out ""twice""".sums (sum INTEGER NOT NULL)`,
    ]);
    expect(namesAttachedTo(connection)).toEqual(["main", 'worked-out "twice"']);
    expect(runOn(connection, sql`SELECT sum FROM "worked-out ""twice""".sums`)).toEqual([]);
  });

  it("is detached where one of its tables is refused, by the error of that table, and attached anew after", () => {
    const connection = connectionWithItems();
    const refused = [sql`CREATE TABLE "worked-out".sums (sum INTEGER NOT NULL, sum TEXT)`];
    expect(() => attachDerivedDatabase(connection, "worked-out", memoryDatabase(), refused)).toThrow(
      "duplicate column name",
    );
    expect(namesAttachedTo(connection)).toEqual(["main"]);
    attachDerivedDatabase(connection, "worked-out", memoryDatabase(), [
      sql`CREATE TABLE "worked-out".sums (sum INTEGER NOT NULL)`,
    ]);
    expect(namesAttachedTo(connection)).toEqual(["main", "worked-out"]);
  });
});
