import type { Address } from "./address.ts";
import { latestOnly } from "./latest.ts";
import { type FileFailure, fetchFile, type OpenFile, type Page, pageOf, readFile } from "./page.ts";

type FileTask = Promise<OpenFile | FileFailure>;

class Fetch {
  readonly bundleUrl: string;
  readonly fileTask: FileTask;
  hasEnded = false;

  constructor(bundleUrl: string) {
    this.bundleUrl = bundleUrl;
    this.fileTask = fetchFile(bundleUrl).finally(() => {
      this.hasEnded = true;
    });
  }
}

export class ShownPages {
  readonly #draw: (page: Page) => void;
  readonly #drawLatest: (pageTask: Promise<Page>) => Promise<void>;
  #chosenFileTask: FileTask | undefined;
  #fetch: Fetch | undefined;

  constructor(draw: (page: Page) => void) {
    this.#draw = draw;
    this.#drawLatest = latestOnly(draw);
  }

  chooseFile(file: Pick<File, "name" | "arrayBuffer">): void {
    this.#chosenFileTask = readFile(file);
  }

  /**
   * why: a site can put another file at the same URL, so the links of a bundle are followed in the file
   * that was fetched, until this is called to open the URL again.
   */
  dropFetchedFile(): void {
    this.#fetch = undefined;
  }

  /** why: a fetch that has not ended is drawn as one, so that the page before it does not stand at this address. */
  show(address: Address): Promise<void> {
    const { bundleUrl } = address;
    if (bundleUrl === undefined) return this.#drawLatest(pageOf(this.#chosenFileTask, address));
    if (this.#fetch?.bundleUrl !== bundleUrl) this.#fetch = new Fetch(bundleUrl);
    if (!this.#fetch.hasEnded) this.#draw({ kind: "fetching", name: bundleUrl });
    return this.#drawLatest(pageOf(this.#fetch.fileTask, address));
  }
}
