import { inspectLink, type LinkInspection } from "@estoc/inspector";
import type { Link, Reader } from "@estoc/object";
import { renderers } from "./renderers.ts";

export interface BlobPage {
  readonly reader: Reader;
  readonly inspection: LinkInspection;
}

export async function readBlobPage(reader: Reader, link: Link<unknown>): Promise<BlobPage> {
  return { reader, inspection: await inspectLink(link, reader, renderers.schemas) };
}
