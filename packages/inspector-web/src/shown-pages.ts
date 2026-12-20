import type { Link } from "@estoc/object";
import { latestOnly } from "./latest.ts";
import { type Load, type Page, readPage } from "./page.ts";

export class ShownPages {
  readonly #draw: (page: Page) => void;
  readonly #drawLatest: (pageTask: Promise<Page>) => Promise<void>;

  constructor(draw: (page: Page) => void) {
    this.#draw = draw;
    this.#drawLatest = latestOnly(draw);
  }

  /** why: a load that has not ended is drawn as one, so that the page before it does not stand at this address. */
  show(load: Load | undefined, link?: Link<unknown>): Promise<void> {
    if (load?.hasEnded === false) this.#draw(load.waitingPage);
    return this.#drawLatest(readPage(load, link));
  }
}
