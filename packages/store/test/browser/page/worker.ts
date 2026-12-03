import { linkOf } from "@estoc/object";
import { SqliteBackend } from "../../../src/index.ts";
import { type OriginFileSystem, wasmDatabases } from "../../../src/wasm.ts";
import type { Call, Reply } from "./calls.ts";

let opened: Promise<SqliteBackend> | undefined;

const open = async (fileSystem: OriginFileSystem) =>
  new SqliteBackend(
    await wasmDatabases({ fileSystem, directory: "/store", blobsName: "blobs", keptOutcomesName: "kept-outcomes" }),
  );

async function heldTextsAfterPutting({ fileSystem, texts }: Call): Promise<string[]> {
  opened ??= open(fileSystem);
  const backend = await opened;
  for (const text of texts) {
    const bytes = new TextEncoder().encode(text);
    await backend.put(new Map([[linkOf(bytes), bytes]]));
  }
  const links = await backend.linksOf({ of: "blobs", blobCount: await backend.blobCount() });
  const held = await Promise.all(links.map((link) => backend.get(link)));
  return held.map((bytes) => new TextDecoder().decode(bytes));
}

addEventListener("message", async ({ data }: MessageEvent<Call>) => {
  const reply: Reply = await heldTextsAfterPutting(data).then(
    (heldTexts) => ({ heldTexts }),
    (error: unknown) => ({ error: String(error) }),
  );
  postMessage(reply);
});
