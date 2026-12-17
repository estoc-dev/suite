import { DatabaseSync, type SQLTagStore } from "node:sqlite";
import type { UnixMilliseconds } from "@estoc/schema";
import { readBytes, readNumber, readText } from "@estoc/store/sqlite";
import type { Mailboxes, OpenMailbox, WaitingCiphertext } from "./mailboxes.ts";
import { computeCiphertextLink } from "./schemas.ts";

export class SqliteMailboxes implements Mailboxes {
  readonly #database: DatabaseSync;
  readonly #sql: SQLTagStore;

  constructor(path: string) {
    // why: given a bare name SQLite reads one that starts with `file:` as a URI, and `:memory:` as no file.
    this.#database = new DatabaseSync(path.startsWith("/") ? path : `./${path}`);
    // why: FULL, the default, leaves the journal's removal unsynced, so a write followed closely by a
    // power loss can be rolled back.
    this.#database.exec(`
      PRAGMA synchronous = EXTRA;
      CREATE TABLE IF NOT EXISTS mailboxes (
        key TEXT PRIMARY KEY,
        retention_milliseconds INTEGER NOT NULL,
        quota_bytes INTEGER NOT NULL,
        message_limit_bytes INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS messages (
        key TEXT NOT NULL,
        link TEXT NOT NULL,
        ciphertext BLOB NOT NULL,
        at INTEGER NOT NULL,
        PRIMARY KEY (key, link)
      );
    `);
    this.#sql = this.#database.createTagStore();
  }

  async open({ hexKey, terms }: OpenMailbox): Promise<void> {
    this.#sql.run`
      INSERT OR IGNORE INTO mailboxes
      VALUES (${hexKey}, ${terms.retentionMilliseconds}, ${terms.quotaBytes}, ${terms.messageLimitBytes})
    `;
  }

  async mailboxWithKey(hexKey: string): Promise<OpenMailbox | undefined> {
    const row = this.#sql.get`SELECT * FROM mailboxes WHERE key = ${hexKey}`;
    return (
      row && {
        hexKey,
        terms: {
          retentionMilliseconds: readNumber(row.retention_milliseconds),
          quotaBytes: readNumber(row.quota_bytes),
          messageLimitBytes: readNumber(row.message_limit_bytes),
        },
      }
    );
  }

  async put(
    hexKey: string,
    ciphertext: Uint8Array,
    {
      at,
      since,
      quotaBytes,
    }: { readonly at: UnixMilliseconds; readonly since: UnixMilliseconds; readonly quotaBytes: number },
  ): Promise<boolean> {
    const link = computeCiphertextLink(ciphertext);
    return this.#transaction(() => {
      this.#removeExpired(hexKey, since);
      if (this.#sql.get`SELECT 1 FROM messages WHERE key = ${hexKey} AND link = ${link}` !== undefined) return true;
      const waitingBytes = readNumber(
        this.#sql.get`SELECT total(length(ciphertext)) AS bytes FROM messages WHERE key = ${hexKey}`?.bytes,
      );
      if (waitingBytes + ciphertext.length > quotaBytes) return false;
      this.#sql.run`INSERT INTO messages VALUES (${hexKey}, ${link}, ${ciphertext}, ${at})`;
      return true;
    });
  }

  async waitingCiphertexts(hexKey: string, since: UnixMilliseconds): Promise<readonly WaitingCiphertext[]> {
    this.#removeExpired(hexKey, since);
    const rows = this.#sql.all`SELECT link, ciphertext FROM messages WHERE key = ${hexKey} ORDER BY rowid`;
    return rows.map((row) => {
      const link = readText(row.link);
      return {
        ciphertext: readBytes(row.ciphertext),
        drop: async () => void this.#sql.run`DELETE FROM messages WHERE key = ${hexKey} AND link = ${link}`,
      };
    });
  }

  close(): void {
    this.#database.close();
  }

  #removeExpired(hexKey: string, since: UnixMilliseconds): void {
    this.#sql.run`DELETE FROM messages WHERE key = ${hexKey} AND at < ${since}`;
  }

  #transaction<T>(write: () => T): T {
    this.#database.exec("BEGIN");
    try {
      const value = write();
      this.#database.exec("COMMIT");
      return value;
    } catch (error) {
      // why: SQLite rolls back by itself on some errors, such as a full disk.
      if (this.#database.isTransaction) this.#database.exec("ROLLBACK");
      throw error;
    }
  }
}
