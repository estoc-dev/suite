import { linkOf } from "@estoc/object";
import { BlobsBackend } from "../../../src/index.ts";
import { OutcomesBackend } from "../../../src/outcomes-backend.ts";
import { openOriginFiles, wasmMemoryDatabase } from "../../../src/wasm.ts";
import type { Medium, Put, Reply } from "./calls.ts";

const backends = new Map<string, Promise<OutcomesBackend>>();

const open = async (medium: Medium, fileNamePrefix: string) =>
  medium === "memory"
    ? new OutcomesBackend(new BlobsBackend(await wasmMemoryDatabase()))
    : openOriginFiles(
        {
          fileSystem: medium,
          directory: "/store",
          blobsName: `${fileNamePrefix}blobs`,
          keptOutcomesName: `${fileNamePrefix}kept-outcomes`,
        },
        (blobs, keptOutcomes) => new OutcomesBackend(blobs, keptOutcomes),
      );

function openBackendIn(medium: Medium, fileNamePrefix: string): Promise<OutcomesBackend> {
  const name = `${fileNamePrefix}${medium}`;
  const backend = backends.get(name) ?? open(medium, fileNamePrefix);
  backends.set(name, backend);
  return backend;
}

async function putAndReadHeldTexts({ medium, fileNamePrefix = "", texts }: Put): Promise<string[]> {
  const backend = await openBackendIn(medium, fileNamePrefix);
  for (const text of texts) {
    const bytes = new TextEncoder().encode(text);
    await backend.blobs.put(new Map([[linkOf(bytes), bytes]]));
  }
  const links = await backend.linksOf({ of: "blobs", blobCount: await backend.blobs.blobCount() });
  const blobs = await Promise.all(links.map((link) => backend.blobs.get(link)));
  return blobs.map((bytes) => new TextDecoder().decode(bytes));
}

addEventListener("message", async ({ data }: MessageEvent<readonly Put[]>) => {
  const reply: Reply = await Promise.all(data.map(putAndReadHeldTexts)).then(
    (heldTextsOfEach) => ({ heldTextsOfEach }),
    (error: unknown) => ({ error: String(error) }),
  );
  postMessage(reply);
});
