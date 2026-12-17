import { DatabaseSync, type SQLTagStore } from "node:sqlite";
import type { Link } from "@estoc/object";
import type { UnixMilliseconds } from "@estoc/schema";
import type { Accounts } from "./accounts.ts";
import type { Mailboxes, OpenMailbox } from "./mailboxes.ts";
import { computeCiphertextLink } from "./schemas.ts";

export class SqliteAccounts implements Accounts {
  readonly #database: DatabaseSync;
  readonly #sql: SQLTagStore;

  constructor(path: string) {
    this.#database = openDatabase(
      path,
      "CREATE TABLE IF NOT EXISTS accounts (identifier TEXT PRIMARY KEY, acknowledgement TEXT NOT NULL);",
    );
    this.#sql = this.#database.createTagStore();
  }

  async add(identifier: Link<unknown>, acknowledgement: Link<unknown>): Promise<boolean> {
    return this.#sql.run`INSERT OR IGNORE INTO accounts VALUES (${identifier}, ${acknowledgement})`.changes === 1;
  }

  async has(identifier: Link<unknown>): Promise<boolean> {
    return this.#sql.get`SELECT 1 FROM accounts WHERE identifier = ${identifier}` !== undefined;
  }

  close(): void {
    this.#database.close();
  }
}

export class SqliteMailboxes implements Mailboxes {
  readonly #database: DatabaseSync;
  readonly #sql: SQLTagStore;

  constructor(path: string) {
    this.#database = openDatabase(
      path,
      `
      CREATE TABLE IF NOT EXISTS mailboxes (
        request TEXT PRIMARY KEY,
        acknowledgement TEXT NOT NULL,
        identifier TEXT NOT NULL,
        send_id TEXT NOT NULL UNIQUE,
        pickup_id TEXT NOT NULL UNIQUE,
        retention_milliseconds INTEGER NOT NULL,
        quota_bytes INTEGER NOT NULL,
        message_limit_bytes INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS messages (
        send_id TEXT NOT NULL,
        link TEXT NOT NULL,
        ciphertext BLOB NOT NULL,
        at INTEGER NOT NULL,
        PRIMARY KEY (send_id, link)
      );
      `,
    );
    this.#sql = this.#database.createTagStore();
  }

  async open(mailbox: OpenMailbox): Promise<OpenMailbox> {
    const { request, acknowledgement, identifier, sendId, pickupId, terms } = mailbox;
    const { changes } = this.#sql.run`
      INSERT OR IGNORE INTO mailboxes
      VALUES (${request}, ${acknowledgement}, ${identifier}, ${sendId}, ${pickupId},
        ${terms.retentionMilliseconds}, ${terms.quotaBytes}, ${terms.messageLimitBytes})
    `;
    if (changes === 1) return mailbox;
    return mailboxOf(this.#sql.get`SELECT * FROM mailboxes WHERE request = ${request}` as MailboxRow);
  }

  async mailboxOpenedBy(request: Link<unknown>): Promise<OpenMailbox | undefined> {
    const row = this.#sql.get`SELECT * FROM mailboxes WHERE request = ${request}` as MailboxRow | undefined;
    return row && mailboxOf(row);
  }

  async mailboxNamed(id: string): Promise<OpenMailbox | undefined> {
    const row = this.#sql.get`
      SELECT * FROM mailboxes WHERE send_id = ${id} OR pickup_id = ${id}
    ` as MailboxRow | undefined;
    return row && mailboxOf(row);
  }

  async put(
    sendId: string,
    ciphertext: Uint8Array,
    {
      at,
      since,
      quotaBytes,
    }: { readonly at: UnixMilliseconds; readonly since: UnixMilliseconds; readonly quotaBytes: number },
  ): Promise<boolean> {
    const link = computeCiphertextLink(ciphertext);
    return this.#transaction(() => {
      this.#removeExpired(sendId, since);
      if (this.#sql.get`SELECT 1 FROM messages WHERE send_id = ${sendId} AND link = ${link}` !== undefined) return true;
      const { bytes } = this.#sql.get`
        SELECT total(length(ciphertext)) AS bytes FROM messages WHERE send_id = ${sendId}
      ` as { bytes: number };
      if (bytes + ciphertext.length > quotaBytes) return false;
      this.#sql.run`INSERT INTO messages VALUES (${sendId}, ${link}, ${ciphertext}, ${at})`;
      return true;
    });
  }

  async drop(sendId: string, receipts: readonly Link<Uint8Array>[]): Promise<void> {
    this.#transaction(() => {
      for (const link of receipts) this.#sql.run`DELETE FROM messages WHERE send_id = ${sendId} AND link = ${link}`;
    });
  }

  async *queue(sendId: string, since: UnixMilliseconds): AsyncIterable<Uint8Array> {
    this.#removeExpired(sendId, since);
    // why: read whole, so that no statement holds a read lock on the file while the caller goes
    // through the ciphertexts.
    const rows = this.#sql.all`SELECT ciphertext FROM messages WHERE send_id = ${sendId} ORDER BY rowid`;
    for (const { ciphertext } of rows) yield ciphertext as Uint8Array;
  }

  close(): void {
    this.#database.close();
  }

  #removeExpired(sendId: string, since: UnixMilliseconds): void {
    this.#sql.run`DELETE FROM messages WHERE send_id = ${sendId} AND at < ${since}`;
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

type MailboxRow = {
  readonly request: Link<unknown>;
  readonly acknowledgement: Link<unknown>;
  readonly identifier: Link<unknown>;
  readonly send_id: string;
  readonly pickup_id: string;
  readonly retention_milliseconds: number;
  readonly quota_bytes: number;
  readonly message_limit_bytes: number;
};

const mailboxOf = ({
  request,
  acknowledgement,
  identifier,
  send_id,
  pickup_id,
  retention_milliseconds,
  quota_bytes,
  message_limit_bytes,
}: MailboxRow): OpenMailbox => ({
  request,
  acknowledgement,
  identifier,
  sendId: send_id,
  pickupId: pickup_id,
  terms: {
    retentionMilliseconds: retention_milliseconds,
    quotaBytes: quota_bytes,
    messageLimitBytes: message_limit_bytes,
  },
});

function openDatabase(path: string, schema: string): DatabaseSync {
  // why: given a bare name SQLite reads one that starts with `file:` as a URI, and `:memory:` as no file.
  const database = new DatabaseSync(path.startsWith("/") ? path : `./${path}`);
  // why: FULL, the default, leaves the journal's removal unsynced, so a write followed closely by a
  // power loss can be rolled back.
  database.exec(`PRAGMA synchronous = EXTRA; ${schema}`);
  return database;
}
