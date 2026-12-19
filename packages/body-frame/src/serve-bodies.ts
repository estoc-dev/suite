import { answerCalls, answerTo, Caller, serveFrameChannels } from "@estoc/channel";
import type { Implementations } from "@estoc/object";
import type { Body } from "./body.ts";
import { heightChannelName, setHeightCall, showCall, showChannelName } from "./calls.ts";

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
        observer.observe(root);
        await caller.isToldOfClose;
        observer.disconnect();
      },
    ],
  ]);
}
