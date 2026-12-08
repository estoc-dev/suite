import { linkOf } from "@estoc/object";
import { BlobsBackend } from "@estoc/store";
import { runInTransactionOn, runOn, type SqliteDatabase, sql } from "@estoc/store/sqlite";
import { openOriginDirectory, wasmMemoryDatabase } from "@estoc/store/wasm";
import { OutcomesBackend } from "../../../src/outcomes-backend.ts";
import type { Attachment, Call, Medium, Put, PutBeside, Reply } from "./calls.ts";

interface OpenBackend {
  readonly backend: OutcomesBackend;
  readonly otherDatabases: readonly SqliteDatabase[];
}

const openBackends = new Map<string, Promise<OpenBackend>>();

const open = async (
  medium: Medium,
  directory: string,
  fileNamePrefix: string,
  otherNames: readonly string[],
): Promise<OpenBackend> =>
  medium === "memory"
    ? { backend: new OutcomesBackend(new BlobsBackend(await wasmMemoryDatabase())), otherDatabases: [] }
    : openOriginDirectory(
        directory,
        [`${fileNamePrefix}blobs`, `${fileNamePrefix}kept-outcomes`, ...otherNames],
        ([blobs, keptOutcomes, ...otherDatabases]) => ({
          backend: new OutcomesBackend(new BlobsBackend(blobs), keptOutcomes),
          otherDatabases,
        }),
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

async function putAndReadTexts(backend: OutcomesBackend, texts: readonly string[]): Promise<string[]> {
  for (const text of texts) {
    const bytes = new TextEncoder().encode(text);
    await backend.blobs.put(new Map([[linkOf(bytes), bytes]]));
  }
  const links = await backend.linksOf({ of: "blobs", blobCount: await backend.blobs.blobCount() });
  const held = await Promise.all(links.map((link) => backend.blobs.get(link)));
  return held.map((bytes) => new TextDecoder().decode(bytes));
}

async function putAndReadHeldTexts({ medium, directory, fileNamePrefix, texts }: Put): Promise<string[]> {
  const { backend } = await openBackendIn(medium, directory, fileNamePrefix);
  return putAndReadTexts(backend, texts);
}

async function putAndReadTextsBeside({ heldTexts, besideTexts }: PutBeside): Promise<string[][]> {
  const { backend, otherDatabases } = await openBackendIn("directory", "/store", "", ["beside"]);
  const { connection } = backend.blobs;
  connection.attach("beside", otherDatabases[0]);
  try {
    runOn(connection, sql`CREATE TABLE IF NOT EXISTS beside.texts (text TEXT NOT NULL)`);
    runInTransactionOn(
      connection,
      besideTexts.map((text) => sql`INSERT INTO beside.texts VALUES (${text})`),
    );
    const texts = runOn(connection, sql`SELECT text FROM beside.texts ORDER BY rowid`);
    return [await putAndReadTexts(backend, heldTexts), texts.map(({ text }) => text as string)];
  } finally {
    runOn(connection, sql`DETACH DATABASE beside`);
  }
}

async function attachAcross({ connection, directory }: Attachment): Promise<string[][]> {
  const { backend } = await openBackendIn(connection.medium, connection.directory);
  await openOriginDirectory(directory, ["blobs"], ([blobs]) => backend.blobs.connection.attach("across", blobs));
  return [];
}

function textsOfEachFor(call: Call): Promise<string[][]> {
  if ("puts" in call) return Promise.all(call.puts.map(putAndReadHeldTexts));
  return "putBeside" in call ? putAndReadTextsBeside(call.putBeside) : attachAcross(call.attachment);
}

addEventListener("message", async ({ data }: MessageEvent<Call>) => {
  const reply: Reply = await textsOfEachFor(data).then(
    (textsOfEach) => ({ textsOfEach }),
    (error: unknown) => ({ error: String(error) }),
  );
  postMessage(reply);
});
