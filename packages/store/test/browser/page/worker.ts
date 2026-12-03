import { linkOf } from "@estoc/object";
import { SqliteBackend } from "../../../src/index.ts";
import { wasmDatabases } from "../../../src/wasm.ts";
import type { Medium, Put, Reply } from "./calls.ts";

const backends = new Map<Medium, Promise<SqliteBackend>>();

const open = async (medium: Medium) =>
  new SqliteBackend(
    await wasmDatabases(
      medium === "memory"
        ? undefined
        : { fileSystem: medium, directory: "/store", blobsName: "blobs", keptOutcomesName: "kept-outcomes" },
    ),
  );

function backendIn(medium: Medium): Promise<SqliteBackend> {
  const backend = backends.get(medium) ?? open(medium);
  backends.set(medium, backend);
  return backend;
}

async function putAndReadHeldTexts({ medium, texts }: Put): Promise<string[]> {
  const backend = await backendIn(medium);
  for (const text of texts) {
    const bytes = new TextEncoder().encode(text);
    await backend.put(new Map([[linkOf(bytes), bytes]]));
  }
  const links = await backend.linksOf({ of: "blobs", blobCount: await backend.blobCount() });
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
