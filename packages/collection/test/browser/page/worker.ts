import { linkOf } from "@estoc/object";
import { BlobsBackend } from "@estoc/store";
import { runInTransactionOn, runOn, sql } from "@estoc/store/sqlite";
import { type OriginDatabases, openOriginDirectory, wasmMemoryDatabase } from "@estoc/store/wasm";
import { OutcomesBackend } from "../../../src/outcomes-backend.ts";
import type { Call, Medium, Put, PutBeside, Reply } from "./calls.ts";

interface OpenBackend {
  readonly backend: OutcomesBackend;
  readonly databases?: OriginDatabases;
}

const openBackends = new Map<string, Promise<OpenBackend>>();

const open = async (medium: Medium, directory: string, fileNamePrefix: string): Promise<OpenBackend> =>
  medium === "memory"
    ? { backend: new OutcomesBackend(new BlobsBackend(await wasmMemoryDatabase())) }
    : openOriginDirectory({ fileSystem: medium, path: directory }, async (databases) => {
        const [blobs, keptOutcomes] = [
          await databases.databaseNamed(`${fileNamePrefix}blobs`),
          await databases.databaseNamed(`${fileNamePrefix}kept-outcomes`),
        ];
        return { backend: new OutcomesBackend(new BlobsBackend(blobs), keptOutcomes), databases };
      });

function openBackendIn(medium: Medium, directory = "/store", fileNamePrefix = ""): Promise<OpenBackend> {
  const name = `${medium} ${directory}/${fileNamePrefix}`;
  const opened = openBackends.get(name) ?? open(medium, directory, fileNamePrefix);
  openBackends.set(name, opened);
  // why: one that failed to open is opened anew by the call after, as a page that tries again would.
  opened.catch(() => openBackends.delete(name));
  return opened;
}

async function putAndReadHeldTexts({ medium, directory, fileNamePrefix, texts }: Put): Promise<string[]> {
  const { backend } = await openBackendIn(medium, directory, fileNamePrefix);
  for (const text of texts) {
    const bytes = new TextEncoder().encode(text);
    await backend.blobs.put(new Map([[linkOf(bytes), bytes]]));
  }
  const links = await backend.linksOf({ of: "blobs", blobCount: await backend.blobs.blobCount() });
  const blobs = await Promise.all(links.map((link) => backend.blobs.get(link)));
  return blobs.map((bytes) => new TextDecoder().decode(bytes));
}

async function putAndReadTextsBeside({ medium, databaseName, texts }: PutBeside): Promise<string[]> {
  const { backend, databases } = await openBackendIn(medium);
  if (databases === undefined) throw new Error(`${medium} keeps no directory`);
  const { connection } = backend.blobs;
  connection.attach("beside", await databases.databaseNamed(databaseName));
  runOn(connection, sql`CREATE TABLE IF NOT EXISTS beside.texts (text TEXT NOT NULL)`);
  runInTransactionOn(
    connection,
    texts.map((text) => sql`INSERT INTO beside.texts VALUES (${text})`),
  );
  return runOn(connection, sql`SELECT text FROM beside.texts ORDER BY rowid`).map(({ text }) => text as string);
}

const textsOfEachFor = async (call: Call) =>
  "puts" in call ? Promise.all(call.puts.map(putAndReadHeldTexts)) : [await putAndReadTextsBeside(call.putBeside)];

addEventListener("message", async ({ data }: MessageEvent<Call>) => {
  const reply: Reply = await textsOfEachFor(data).then(
    (textsOfEach) => ({ textsOfEach }),
    (error: unknown) => ({ error: String(error) }),
  );
  postMessage(reply);
});
