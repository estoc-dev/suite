import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encodeObject, LinkValue, linkOf, rootSchema } from "@estoc/object";
import { link, optional, schema, string } from "@estoc/schema";
import { onTestFinished } from "vitest";

export const noteSchema = schema("Note", { text: string(), image: optional(link()) });
export const image = new TextEncoder().encode("not an object");
export const note = encodeObject(noteSchema, { text: "with an image", image: new LinkValue(linkOf(image)) });

export const noteBlobs = [rootSchema.bytes, noteSchema.bytes, image, note.bytes];

export async function makeTemporaryFolder(): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "explorer-"));
  onTestFinished(() => rm(folder, { recursive: true }));
  return folder;
}
