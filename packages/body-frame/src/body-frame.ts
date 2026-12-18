import { answerCalls, answerTo, Caller, ServingFrame } from "@estoc/channel";
import type { Blob, Link } from "@estoc/object";
import { heightChannelName, setHeightCall, showCall, showChannelName } from "./calls.ts";

/**
 * - why: a sandbox keeps a document from the page and not from the network, so it is the policy that has the
 *   document fetch nothing that a body names, and run nothing but a script given as a `data:` address.
 * - why: a link opens in a page of its own, as one that the frame went to would take the place of this
 *   document, which ends its channels.
 * - why: the script is given as a `data:` address, which takes any text whole, where a `</script>` in the
 *   text of a `script` element would end it.
 */
const composeShell = (script: string): string =>
  `<!doctype html>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src data:; style-src 'unsafe-inline'" />
<base target="_blank" />
<script type="module" src="data:text/javascript,${encodeURIComponent(script)}"></script>`;

/**
 * - must: the page trusts `script` with every blob that `show` is given.
 * - must: `script` is `frameScript`, or serves the channels that it serves.
 * - must: the policy of the page lets a document run a module script given as a `data:` address, as the
 *   document of the frame is held to that policy too.
 * - must: the frame leaves its document by `remove` here, and not along with `parent`.
 */
export class BodyFrame {
  readonly #box: HTMLElement;
  readonly #frame: ServingFrame;
  readonly #caller: Caller;

  constructor(parent: Element, script: string) {
    const box = parent.ownerDocument.createElement("div");
    parent.append(box);
    this.#frame = new ServingFrame(box, {
      // why: the page that a link opens is not of this frame, so it is let out of the sandbox.
      sandbox: "allow-scripts allow-popups allow-popups-to-escape-sandbox",
      srcdoc: composeShell(script),
      style: "display: block; width: 100%; height: 100%; border: 0",
    });
    this.#caller = new Caller(this.#frame.channelNamed(showChannelName));
    void answerCalls(this.#frame.channelNamed(heightChannelName), [
      answerTo(setHeightCall, async ({ height }) => {
        box.style.height = `${height}px`;
        return {};
      }),
    ]);
    this.#box = box;
  }

  /** must: `blobs` hold every blob that the body is read from, as the frame is given no other. */
  async show(body: Link<unknown>, blobs: Iterable<Blob>): Promise<void> {
    await this.#caller.call(showCall, (attach) => ({ body: attach(body, blobs) }));
  }

  remove(): void {
    this.#frame.remove();
    this.#box.remove();
  }
}
