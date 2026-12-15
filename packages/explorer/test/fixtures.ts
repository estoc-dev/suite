import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Blob, encodeObject, LinkValue, schemaRoot } from "@estoc/object";
import { link, optional, schema, string } from "@estoc/schema";
import { onTestFinished } from "vitest";

export const noteSchema = schema("Note", { text: string(), image: optional(link()) });
export const image = new Blob(new TextEncoder().encode("not an object"));
export const note = encodeObject(noteSchema, { text: "with an image", image: new LinkValue(image.link) });

export const noteBlobs: readonly Blob<unknown>[] = [schemaRoot, noteSchema, image, note];

export async function makeTemporaryFolder(): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "explorer-"));
  onTestFinished(() => rm(folder, { recursive: true }));
  return folder;
}
