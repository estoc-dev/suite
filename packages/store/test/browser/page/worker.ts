import { linkOf } from "@estoc/object";
import { SqliteBackend } from "../../../src/index.ts";
import { wasmBackend, wasmMemoryDatabases } from "../../../src/wasm.ts";
import type { Medium, Put, Reply } from "./calls.ts";

const backends = new Map<string, Promise<SqliteBackend>>();

const open = async (medium: Medium, fileNamePrefix: string) =>
  medium === "memory"
    ? new SqliteBackend(await wasmMemoryDatabases())
    : wasmBackend({
        fileSystem: medium,
        directory: "/store",
        blobsName: `${fileNamePrefix}blobs`,
        keptOutcomesName: `${fileNamePrefix}kept-outcomes`,
      });

function openBackendIn(medium: Medium, fileNamePrefix: string): Promise<SqliteBackend> {
  const name = `${fileNamePrefix}${medium}`;
  const backend = backends.get(name) ?? open(medium, fileNamePrefix);
  backends.set(name, backend);
  return backend;
}

async function putAndReadHeldTexts({ medium, fileNamePrefix = "", texts }: Put): Promise<string[]> {
  const backend = await openBackendIn(medium, fileNamePrefix);
  for (const text of texts) {
    const bytes = new TextEncoder().encode(text);
    await backend.put(new Map([[linkOf(bytes), bytes]]));
  }
  const blobCount = await backend.blobCount();
  const links = await backend.transact((kept) => kept.linksOf({ of: "blobs", blobCount }));
  const blobs = await Promise.all(links.map((link) => backend.get(link)));
  return blobs.map((bytes) => new TextDecoder().decode(bytes));
}

addEventListener("message", async ({ data }: MessageEvent<readonly Put[]>) => {
  const reply: Reply = await Promise.all(data.map(putAndReadHeldTexts)).then(
    (heldTextsOfEach) => ({ heldTextsOfEach }),
    (error: unknown) => ({ error: String(error) }),
  );
  postMessage(reply);
});
