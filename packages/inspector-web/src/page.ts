import { type Bundle, decodeBundle } from "@estoc/bundle";
import { inspectBlob, inspectedObjectOf, isObjectInspection, type LinkInspection } from "@estoc/inspector";
import { AbsentBlob, Closure, type Link, type TaggedObject } from "@estoc/object";
import { type ListedBlob, listBlobs } from "./blob-list.ts";
import { type Reading, readingOf } from "./reading.ts";
import { readings } from "./readings.ts";

export interface ReadFailure {
  readonly kind: "unread";
  readonly name: string;
  readonly error: unknown;
}

export interface FetchFailure {
  readonly kind: "unfetched";
  readonly name: string;
  readonly error: unknown;
}

export interface StatusFailure {
  readonly kind: "unserved";
  readonly name: string;
  readonly status: number;
}

export interface Refusal {
  readonly kind: "refused";
  readonly name: string;
  readonly error: unknown;
}

export interface IncompleteFile {
  readonly kind: "incomplete";
  readonly name: string;
  readonly error: unknown;
}

export interface OpenFile {
  readonly kind: "open";
  readonly name: string;
  readonly bytes: Uint8Array;
  readonly closure: Closure<TaggedObject>;
  readonly blobs: readonly ListedBlob[];
}

export type FileFailure = ReadFailure | FetchFailure | StatusFailure | Refusal | IncompleteFile;

export interface WaitingPage {
  readonly kind: "reading" | "fetching";
  readonly name: string;
}

/**
 * why: each reading or fetch keeps its own file, which the one chosen or fetched after it does not replace,
 * so that a link is followed, and an address gone back to is read, in the file it was drawn from.
 */
export class Load {
  // why: an entry of the history can outlive a reload, after which a counter begun again would give the key
  // it keeps to another load.
  readonly key: string = crypto.randomUUID();
  readonly waitingPage: WaitingPage;
  readonly bundleUrl: string | undefined;
  readonly fileTask: Promise<OpenFile | FileFailure>;
  hasEnded = false;

  constructor(waitingPage: WaitingPage, fileTask: Promise<OpenFile | FileFailure>, bundleUrl?: string) {
    this.waitingPage = waitingPage;
    this.bundleUrl = bundleUrl;
    this.fileTask = fileTask.finally(() => {
      this.hasEnded = true;
    });
  }
}

export interface ShownFile extends OpenFile {
  readonly load: Load;
  readonly link: Link<unknown>;
  readonly inspection: LinkInspection;
  readonly reading: Reading | undefined;
}

export type Page = { readonly kind: "closed" } | WaitingPage | FileFailure | ShownFile;

async function openBundle(name: string, bytes: Uint8Array): Promise<OpenFile | Refusal | IncompleteFile> {
  let bundle: Bundle;
  try {
    bundle = decodeBundle(bytes);
  } catch (error) {
    return { kind: "refused", name, error };
  }
  let closure: Closure<TaggedObject>;
  try {
    closure = await Closure.readFrom(bundle.root);
  } catch (error) {
    return { kind: "incomplete", name, error };
  }
  return { kind: "open", name, bytes, closure, blobs: await listBlobs(closure) };
}

/**
 * why: what stops the reading is given and not thrown, so that it is the page of that file as an open
 * bundle is, and takes the place of the file before it.
 */
export async function readFile(
  file: Pick<File, "name" | "arrayBuffer">,
): Promise<OpenFile | Refusal | IncompleteFile | ReadFailure> {
  const { name } = file;
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch (error) {
    return { kind: "unread", name, error };
  }
  return openBundle(name, bytes);
}

export async function fetchFile(
  bundleUrl: string,
): Promise<OpenFile | Refusal | IncompleteFile | FetchFailure | StatusFailure> {
  let bytes: Uint8Array;
  try {
    const response = await fetch(bundleUrl);
    if (!response.ok) return { kind: "unserved", name: bundleUrl, status: response.status };
    bytes = new Uint8Array(await response.arrayBuffer());
  } catch (error) {
    return { kind: "unfetched", name: bundleUrl, error };
  }
  return openBundle(bundleUrl, bytes);
}

export async function readPage(load: Load | undefined, addressedLink?: Link<unknown>): Promise<Page> {
  if (load === undefined) return { kind: "closed" };
  const file = await load.fileTask;
  if (file.kind !== "open") return file;
  const link = addressedLink ?? file.closure.root.link;
  const blob = file.closure.get(link);
  const inspection = blob === undefined ? new AbsentBlob(link) : await inspectBlob(blob);
  const reading = isObjectInspection(inspection) ? await readingOf(inspectedObjectOf(inspection), readings) : undefined;
  return { ...file, load, link, inspection, reading };
}
