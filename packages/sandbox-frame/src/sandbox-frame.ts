import { answerCalls, answerTo, Caller, ServingFrame } from "@estoc/channel";
import type { Blob, Link } from "@estoc/object";
import { heightChannelName, setHeightCall, showCall, showChannelName } from "./calls.ts";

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

interface Shell {
  readonly frame: ServingFrame;
  readonly caller: Caller;
}

/**
 * - must: the page trusts `script` with every blob that `show` is given.
 * - must: `script` serves the channels that `serveBodies` serves.
 * - must: the policy of the page lets a document run a module script given as a `data:` address, as the
 *   document of the frame is held to that policy too.
 * - must: the policy of the page keeps its frames from every address that a body may name, as `frame-src
 *   'none'` does. It is that policy, and not the one of the shell, that the frame is held to as the markup of
 *   a body takes it to another document, and without it the request for that document is sent.
 * - must: the frame leaves its document by `remove` here, and not along with `parent`.
 */
export class SandboxFrame {
  readonly #box: HTMLElement;
  readonly #script: string;
  #shell: Shell;

  constructor(parent: Element, script: string) {
    const box = parent.ownerDocument.createElement("div");
    parent.append(box);
    this.#box = box;
    this.#script = script;
    this.#shell = this.#openShell();
  }

  #openShell(): Shell {
    const box = this.#box;
    const frame = new ServingFrame(box, {
      // why: a page that a link opens would be held to this sandbox, and so have no origin of its own.
      sandbox: "allow-scripts allow-popups allow-popups-to-escape-sandbox",
      srcdoc: composeShell(this.#script),
      style: "display: block; width: 100%; height: 100%; border: 0",
    });
    void answerCalls(frame.channelNamed(heightChannelName), [
      answerTo(setHeightCall, async ({ height }) => {
        box.style.height = `${height}px`;
        return {};
      }),
    ]);
    // why: a document that the markup of a body took the frame to is not the shell, and serves nothing. The
    // body is not shown again, as it would take the frame there again.
    void frame.hasLoadedAnotherDocument.then(() => {
      frame.remove();
      this.#shell = this.#openShell();
    });
    return { frame, caller: new Caller(frame.channelNamed(showChannelName)) };
  }

  /** must: `blobs` hold every blob that the body is read from, as the frame is given no other. */
  async show(body: Link<unknown>, blobs: Iterable<Blob>): Promise<void> {
    await this.#shell.caller.call(showCall, (attach) => ({ body: attach(body, blobs) }));
  }

  remove(): void {
    this.#shell.frame.remove();
    this.#box.remove();
  }
}
