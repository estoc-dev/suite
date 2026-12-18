import { Caller, ServingFrame } from "@estoc/channel";
import type { Blob, Link } from "@estoc/object";
import { showCall, showChannelName } from "./show-call.ts";

/**
 * - why: a sandbox keeps a document from the page and not from the network, so it is the policy that has the
 *   document load nothing that a body names, and run nothing but a script given as a `data:` address.
 * - why: the script is given as a `data:` address, which takes any text whole, where the text of a `script`
 *   element ends at the first `</script` in it.
 */
const composeShell = (script: string): string =>
  `<!doctype html>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src data:; style-src 'unsafe-inline'" />
<script type="module" src="data:text/javascript,${encodeURIComponent(script)}"></script>`;

/**
 * - must: `script` is `frameScript`, or serves the same call on the same channel, as `show` waits for a reply
 *   that no other script gives.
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
      sandbox: "allow-scripts",
      srcdoc: composeShell(script),
      style: "display: block; width: 100%; height: 100%; border: 0",
    });
    this.#caller = new Caller(this.#frame.channelNamed(showChannelName));
    this.#box = box;
  }

  /** must: `blobs` hold every blob that the body is read from, as the frame is given no other. */
  async show(body: Link<unknown>, blobs: Iterable<Blob>): Promise<void> {
    const { result } = await this.#caller.call(showCall, (attach) => ({ body: attach(body, blobs) }));
    this.#box.style.height = `${result.height}px`;
  }

  remove(): void {
    this.#frame.remove();
    this.#box.remove();
  }
}
