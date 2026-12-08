import { DatabaseSync } from "node:sqlite";
import type { SqliteConnection, SqliteDatabase, SqliteValue } from "./sqlite.ts";

export interface SqliteFile {
  readonly path: string;
  readonly isReadOnly?: boolean;
}

/**
 * why: a URL made of the path would have its `..` taken out before any symbolic link is followed, and
 * so could name another file than the path does to whatever else opens it.
 */
const sqliteNameOf = (path: string, mode: "ro" | "rwc"): string => {
  const escapedPath = path.replace(/[%?#]/g, (character) => `%${character.charCodeAt(0).toString(16)}`);
  // why: without what goes before the path, SQLite reads `:memory:` as no file and a path that starts with `//` as naming a host.
  return `file:${path.startsWith("/") ? "//" : "./"}${escapedPath}?mode=${mode}`;
};

class NodeConnection implements SqliteConnection {
  readonly #database: DatabaseSync;

  constructor(name: string) {
    this.#database = new DatabaseSync(name);
  }

  run(statement: string, values: readonly SqliteValue[]): Record<string, SqliteValue>[] {
    // why: an integer comes back as a bigint only from a statement set to read them so.
    return this.#database.prepare(statement).all(...values) as Record<string, SqliteValue>[];
  }

  get isInTransaction(): boolean {
    return this.#database.isTransaction;
  }

  close(): void {
    this.#database.close();
  }
}

/** why: with no file it names a database in memory, which each connection that opens or attaches it has to itself. */
export function nodeDatabase(file?: SqliteFile): SqliteDatabase {
  const isReadOnly = file?.isReadOnly ?? false;
  const name = file === undefined ? ":memory:" : sqliteNameOf(file.path, isReadOnly ? "ro" : "rwc");
  return { open: () => new NodeConnection(name), name, isReadOnly };
}
