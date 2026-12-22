import type { Blob, Link } from "./link.ts";

/** must: what reads from a reader asks `blobAt`, which refuses a blob that the link does not name. */
export interface Reader {
  get(link: Link<unknown>): Promise<Blob | undefined>;
}

export interface BlobsInHand {
  get(link: Link<unknown>): Blob | undefined;
}

export class AbsentBlob extends Error {
  override readonly name = "AbsentBlob";
  readonly link: Link<unknown>;

  constructor(link: Link<unknown>) {
    super(`no blob is given for ${link}`);
    this.link = link;
  }
}

function refuseUnlessNamed(blob: Blob | undefined, link: Link<unknown>): void {
  if (blob !== undefined && blob.link !== link) throw new Error(`the blob given for ${link} is another blob`);
}

export async function blobAt(reader: Reader, link: Link<unknown>): Promise<Blob | undefined> {
  const blob = await reader.get(link);
  refuseUnlessNamed(blob, link);
  return blob;
}

export function blobInHandAt(inHand: BlobsInHand, link: Link<unknown>): Blob | undefined {
  const blob = inHand.get(link);
  refuseUnlessNamed(blob, link);
  return blob;
}
