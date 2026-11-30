import { DatabaseSync } from "node:sqlite";
import type { SqliteConnection, SqliteDatabases, SqliteValue } from "./sqlite-backend.ts";

export interface SqliteFiles {
  /** Where it is left out the blobs are in memory, and go when the backend is closed. */
  readonly blobsFile?: { readonly path: string; readonly isReadOnly?: boolean };
  /** A file of its own, apart from that of any blobs. Where it is left out the outcomes are kept in memory. */
  readonly keptOutcomesFile?: { readonly path: string };
}

/**
 * The name under which SQLite opens the file at a path, as the system resolves the path. A URL made
 * of the path would have its `..` taken out before any symbolic link is followed, and so could name
 * another file than the path does to whatever else opens it.
 */
const sqliteNameOf = (path: string, mode: "ro" | "rwc"): string => {
  const escapedPath = path.replace(/[%?#]/g, (character) => `%${character.charCodeAt(0).toString(16)}`);
  // Without what goes before the path, SQLite reads `:memory:` as no file and a path that starts with `//` as naming a host.
  return `file:${path.startsWith("/") ? "//" : "./"}${escapedPath}?mode=${mode}`;
};

class NodeConnection implements SqliteConnection {
  readonly #database: DatabaseSync;

  constructor(name: string) {
    this.#database = new DatabaseSync(name);
  }

  run(statement: string, values: readonly SqliteValue[]): Record<string, SqliteValue>[] {
    // An integer comes back as a bigint only from a statement set to read them so.
    return this.#database.prepare(statement).all(...values) as Record<string, SqliteValue>[];
  }

  get isInTransaction(): boolean {
    return this.#database.isTransaction;
  }

  close(): void {
    this.#database.close();
  }
}

/**
 * A connection it opens sets no busy timeout, so a call made while another connection holds a lock
 * on a file fails at once.
 */
export function nodeDatabases({ blobsFile, keptOutcomesFile }: SqliteFiles = {}): SqliteDatabases {
  const isBlobsReadOnly = blobsFile?.isReadOnly ?? false;
  return {
    open: () =>
      new NodeConnection(keptOutcomesFile === undefined ? ":memory:" : sqliteNameOf(keptOutcomesFile.path, "rwc")),
    blobsName: blobsFile === undefined ? ":memory:" : sqliteNameOf(blobsFile.path, isBlobsReadOnly ? "ro" : "rwc"),
    isBlobsReadOnly,
  };
}
