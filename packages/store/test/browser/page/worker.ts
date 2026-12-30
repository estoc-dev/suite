import { DataObject, encodeObject } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "../../../src/index.ts";
import {
  attachDerivedDatabase,
  readLink,
  readText,
  runInTransactionOn,
  runOn,
  type SqliteDatabase,
  sql,
} from "../../../src/sqlite.ts";
import { openOriginDirectory, wasmMemoryDatabase } from "../../../src/wasm.ts";
import type { Attachment, Call, Medium, Put, PutBeside, Reply } from "./calls.ts";

interface OpenBackend {
  readonly blobs: BlobsBackend;
  readonly otherDatabases: readonly SqliteDatabase[];
}

const openBackends = new Map<string, Promise<OpenBackend>>();

function blobsWithTablesOn(blobs: SqliteDatabase, tables: SqliteDatabase): BlobsBackend {
  const backend = new BlobsBackend(blobs);
  attachDerivedDatabase(backend.connection, "tables", tables, [
    sql`CREATE TABLE IF NOT EXISTS tables.filled (definition TEXT PRIMARY KEY, revision INTEGER NOT NULL) WITHOUT ROWID`,
  ]);
  return backend;
}

const open = async (medium: Medium, directory: string, otherNames: readonly string[]): Promise<OpenBackend> =>
  medium === "memory"
    ? { blobs: blobsWithTablesOn(await wasmMemoryDatabase(), await wasmMemoryDatabase()), otherDatabases: [] }
    : openOriginDirectory(directory, ["blobs", "tables", ...otherNames], ([blobs, tables, ...otherDatabases]) => ({
        blobs: blobsWithTablesOn(blobs, tables),
        otherDatabases,
      }));

function openBackendIn(medium: Medium, directory = "/store", otherNames: readonly string[] = []): Promise<OpenBackend> {
  const name = `${medium} ${directory} ${otherNames}`;
  const backend = openBackends.get(name) ?? open(medium, directory, otherNames);
  openBackends.set(name, backend);
  // why: one that failed to open is opened anew by the call after, as a page that tries again would.
  backend.catch(() => openBackends.delete(name));
  return backend;
}

const note = schema("Note", { text: string() });

async function putAndReadTexts({ blobs }: OpenBackend, texts: readonly string[]): Promise<string[]> {
  const store = new Store(blobs);
  for (const text of texts) await store.commit({ roots: [encodeObject(note, { text })], at: 0 });
  const snapshot = await store.readHead();
  const roots = runOn(
    store.connection,
    sql`SELECT link FROM (${store.rootsAtRevision(Number.MAX_SAFE_INTEGER)}) ORDER BY revision`,
  );
  return Promise.all(
    roots.map(async ({ link }) => new DataObject(await snapshot.readObject(readLink(link)), note).data.text),
  );
}

async function putAndReadHeldTexts({ medium, directory, texts }: Put): Promise<string[]> {
  return putAndReadTexts(await openBackendIn(medium, directory), texts);
}

async function putAndReadTextsBeside({ heldTexts, besideTexts }: PutBeside): Promise<string[][]> {
  const backend = await openBackendIn("directory", "/store", ["beside"]);
  const { connection } = backend.blobs;
  const [beside] = backend.otherDatabases;
  if (beside === undefined) throw new Error("the backend was opened with no other database");
  connection.attach("beside", beside);
  try {
    runOn(connection, sql`CREATE TABLE IF NOT EXISTS beside.texts (text TEXT NOT NULL)`);
    runInTransactionOn(
      connection,
      besideTexts.map((text) => sql`INSERT INTO beside.texts VALUES (${text})`),
    );
    const texts = runOn(connection, sql`SELECT text FROM beside.texts ORDER BY rowid`);
    return [await putAndReadTexts(backend, heldTexts), texts.map(({ text }) => readText(text))];
  } finally {
    runOn(connection, sql`DETACH DATABASE beside`);
  }
}

async function attachAcross({ connection, directory }: Attachment): Promise<string[][]> {
  const { blobs: held } = await openBackendIn(connection.medium, connection.directory);
  await openOriginDirectory(directory, ["blobs"], ([blobs]) => held.connection.attach("across", blobs));
  return [];
}

function runCall(call: Call): Promise<string[][]> {
  if ("puts" in call) return Promise.all(call.puts.map(putAndReadHeldTexts));
  return "putBeside" in call ? putAndReadTextsBeside(call.putBeside) : attachAcross(call.attachment);
}

addEventListener("message", async ({ data }: MessageEvent<Call>) => {
  const reply: Reply = await runCall(data).then(
    (textsOfEach) => ({ textsOfEach }),
    (error: unknown) => ({ error: String(error) }),
  );
  postMessage(reply);
});
