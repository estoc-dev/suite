import { answerCalls, answerTo, Caller, serveFrameChannels } from "@estoc/channel";
import type { Implementations } from "@estoc/object";
import type { Body } from "./body.ts";
import { dragChannelName, heightChannelName, passDragCall, setHeightCall, showCall, showChannelName } from "./calls.ts";

/** must: call this as the script of the frame starts and before it awaits anything. */
export function serveBodies(window: Window, bodies: Implementations<Body>): void {
  const { document } = window;
  serveFrameChannels(window, [
    [
      showChannelName,
      (channel) =>
        answerCalls(channel, [
          answerTo(showCall, async ({ body }, { attachments }) => {
            document.body.innerHTML = (await bodies.read(body.link, attachments)).html;
            return {};
          }),
        ]),
    ],
    [
      heightChannelName,
      async (channel) => {
        const caller = new Caller(channel);
        const root = document.documentElement;
        const observer = new ResizeObserver(() => {
          // why: the call fails only as the channel closes, and by then the page has no frame to fit.
          void caller
            .call(setHeightCall, () => ({ height: Math.ceil(root.getBoundingClientRect().height) }))
            .catch(() => {});
        });
        // why: the height that the page is told of is that of the border box, which is not the box that an
        // observer goes by unless told so.
        observer.observe(root, { box: "border-box" });
        await caller.isToldOfClose;
        observer.disconnect();
      },
    ],
    [
      dragChannelName,
      async (channel) => {
        const caller = new Caller(channel);
        // why: the call fails only as the channel closes, and by then the page has no frame to take a drag from.
        const passDrag = () => void caller.call(passDragCall, () => ({})).catch(() => {});
        window.addEventListener("dragenter", passDrag);
        await caller.isToldOfClose;
        window.removeEventListener("dragenter", passDrag);
      },
    ],
  ]);
}
