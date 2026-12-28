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

/** why: where the origin has no room, SQLite fails either step with the same error, so the step is named with it. */
function runStepNamed<T>(step: string, run: () => T): T {
  try {
    return run();
  } catch (error) {
    throw new Error(`${step}: ${error}`);
  }
}

function blobsWithTablesOn(blobs: SqliteDatabase, tables: SqliteDatabase): BlobsBackend {
  const backend = runStepNamed("blobs", () => new BlobsBackend(blobs));
  runStepNamed("tables", () =>
    attachDerivedDatabase(backend.connection, "tables", tables, [
      sql`CREATE TABLE IF NOT EXISTS tables.filled (definition TEXT PRIMARY KEY, revision INTEGER NOT NULL) WITHOUT ROWID`,
    ]),
  );
  return backend;
}

const open = async (
  medium: Medium,
  directory: string,
  fileNamePrefix: string,
  otherNames: readonly string[],
): Promise<OpenBackend> =>
  medium === "memory"
    ? { blobs: blobsWithTablesOn(await wasmMemoryDatabase(), await wasmMemoryDatabase()), otherDatabases: [] }
    : openOriginDirectory(
        directory,
        [`${fileNamePrefix}blobs`, `${fileNamePrefix}tables`, ...otherNames],
        ([blobs, tables, ...otherDatabases]) => ({ blobs: blobsWithTablesOn(blobs, tables), otherDatabases }),
      );

function openBackendIn(
  medium: Medium,
  directory = "/store",
  fileNamePrefix = "",
  otherNames: readonly string[] = [],
): Promise<OpenBackend> {
  const name = `${medium} ${directory}/${fileNamePrefix} ${otherNames}`;
  const backend = openBackends.get(name) ?? open(medium, directory, fileNamePrefix, otherNames);
  openBackends.set(name, backend);
  // why: one that failed to open is opened anew by the call after, as a page that tries again would.
  backend.catch(() => openBackends.delete(name));
  return backend;
}

const note = schema("Note", { text: string() });

async function putAndReadTexts({ blobs }: OpenBackend, texts: readonly string[]): Promise<string[]> {
  const store = new Store(blobs);
  for (const text of texts) await store.commit({ roots: [encodeObject(note, { text })] });
  const snapshot = await store.snapshot();
  const linkRows = runOn(
    blobs.connection,
    sql`SELECT link FROM (${store.rootsAtRevision(snapshot.revision)}) ORDER BY revision`,
  );
  return Promise.all(
    linkRows.map(async ({ link }) => new DataObject(await snapshot.readObject(readLink(link)), note).data.text),
  );
}

async function putAndReadHeldTexts({ medium, directory, fileNamePrefix, texts }: Put): Promise<string[]> {
  return putAndReadTexts(await openBackendIn(medium, directory, fileNamePrefix), texts);
}

async function putAndReadTextsBeside({ heldTexts, besideTexts }: PutBeside): Promise<string[][]> {
  const backend = await openBackendIn("directory", "/store", "", ["beside"]);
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
