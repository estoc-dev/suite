import { DatabaseSync } from "node:sqlite";
import type { SqliteConnection, SqliteDatabase, SqliteValue } from "./sqlite.ts";

/**
 * why: a URL made of the path would have its `..` taken out before any symbolic link is followed, and
 * so could name another file than the path does to whatever else opens it.
 */
const sqliteNameOf = (path: string): string => {
  const escapedPath = path.replace(/[%?#]/g, (character) => `%${character.charCodeAt(0).toString(16)}`);
  // why: without what goes before the path, SQLite reads `:memory:` as no file and a path that starts with `//` as naming a host.
  return `file:${path.startsWith("/") ? "//" : "./"}${escapedPath}`;
};

class NodeDatabase implements SqliteDatabase {
  readonly name: string;

  constructor(name: string) {
    this.name = name;
  }

  open(): SqliteConnection {
    return new NodeConnection(this.name);
  }
}

class NodeConnection implements SqliteConnection {
  readonly #database: DatabaseSync;

  constructor(name: string) {
    this.#database = new DatabaseSync(name);
  }

  run(statement: string, values: readonly SqliteValue[]): Record<string, SqliteValue>[] {
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: an integer comes back as a bigint only from a statement set to read them so.
    return this.#database.prepare(statement).all(...values) as Record<string, SqliteValue>[];
  }

  attach(schemaName: string, database: SqliteDatabase): void {
    if (!(database instanceof NodeDatabase))
      throw new Error("the database to attach is not one that `nodeDatabase` or `nodeMemoryDatabase` gave");
    this.run("ATTACH DATABASE ? AS ?", [database.name, schemaName]);
  }

  defineFunctionNamed(name: string, resultOf: (values: readonly SqliteValue[]) => SqliteValue): void {
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: an integer comes to the function as a bigint only where it is told to take them so.
    this.#database.function(name, { varargs: true }, (...values) => resultOf(values as SqliteValue[]));
  }

  get isInTransaction(): boolean {
    return this.#database.isTransaction;
  }

  close(): void {
    this.#database.close();
  }
}

export const nodeDatabase = (path: string): SqliteDatabase => new NodeDatabase(sqliteNameOf(path));

export const nodeMemoryDatabase = (): SqliteDatabase => new NodeDatabase(":memory:");
