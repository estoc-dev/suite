import { answerCalls, answerTo, Caller, ServingFrame } from "@estoc/channel";
import type { Blob, Link } from "@estoc/object";
import { dragChannelName, heightChannelName, passDragCall, setHeightCall, showCall, showChannelName } from "./calls.ts";

/**
 * - why: a sandbox keeps a document from the page and not from the network, so it is the policy that has the
 *   document fetch nothing that a body names, and run nothing but a script given as a `data:` address.
 * - why: a link that names no target opens in a page of its own, as a document that the frame goes to takes
 *   the place of this one, and the body goes with it.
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
 * - must: `script` serves the channels that `serveBodies` serves.
 * - must: the policy of the page lets a document run a module script given as a `data:` address, as the
 *   document of the frame is held to that policy too.
 * - must: the policy of the page keeps its frames from every address that a body may name, as `frame-src
 *   'none'` does. It is that policy, and not the one of the shell, that the frame is held to as the markup of
 *   a body takes it to another document, and without it the request for that document is sent.
 * - must: the policy of the page lets the `style` attribute of the frame take effect, as it is by that
 *   attribute that the frame fills the box that is made as tall as the body.
 * - must: the frame leaves its document by `remove` here, and not along with `parent`.
 * - must: a page that takes drops lets a drag through the frame from the time `takeDrag` is called until the
 *   drag ends, as `pointer-events: none` on the frame does. Till then a drag over the frame is in its
 *   document, which takes no drop, and the page hears of it by `takeDrag` alone.
 */
export class SandboxFrame {
  readonly #script: string;
  readonly #takeDrag: () => void;
  #box: HTMLElement | undefined;
  #frame: ServingFrame | undefined;

  constructor(parent: Element, script: string, takeDrag: () => void = () => {}) {
    const box = parent.ownerDocument.createElement("div");
    parent.append(box);
    this.#box = box;
    this.#script = script;
    this.#takeDrag = takeDrag;
  }

  /** must: `blobs` hold every blob that the body is read from, as the frame is given no other. */
  async show(body: Link<unknown>, blobs: Iterable<Blob>): Promise<void> {
    const box = this.#box;
    if (box === undefined) throw new Error("the frame was removed");
    // why: a refresh that the markup of a body sets for later stays due in its document, and would take the
    // next body with it.
    this.#frame?.remove();
    const frame = new ServingFrame(box, {
      // why: a page that a link opens would be held to this sandbox, and so have no origin of its own.
      sandbox: "allow-scripts allow-popups allow-popups-to-escape-sandbox",
      srcdoc: composeShell(this.#script),
      style: "display: block; width: 100%; height: 100%; border: 0",
    });
    this.#frame = frame;
    void answerCalls(frame.channelNamed(heightChannelName), [
      answerTo(setHeightCall, async ({ height }) => {
        box.style.height = `${height}px`;
        return {};
      }),
    ]);
    void answerCalls(frame.channelNamed(dragChannelName), [
      answerTo(passDragCall, async () => {
        this.#takeDrag();
        return {};
      }),
    ]);
    await new Caller(frame.channelNamed(showChannelName)).call(showCall, (attach) => ({
      body: attach(body, blobs),
    }));
  }

  remove(): void {
    this.#frame?.remove();
    this.#box?.remove();
    this.#box = undefined;
  }
}
