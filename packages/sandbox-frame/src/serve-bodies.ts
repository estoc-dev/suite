import { answerCalls, answerTo, Caller, serveFrameChannels } from "@estoc/channel";
import { type Implementations, readObject } from "@estoc/object";
import type { Body } from "./body.ts";
import { heightChannelName, setHeightCall, showCall, showChannelName } from "./calls.ts";

/** must: call this as the script of the frame starts and before it awaits anything. */
export function serveBodies(window: Window, bodies: Implementations<Body>): void {
  const { document } = window;
  const root = document.documentElement;
  // why: a drop that no document turns down is left to the browser, which may open or save the dropped file.
  window.addEventListener("dragover", (event) => {
    event.preventDefault();
    if (event.dataTransfer !== null) event.dataTransfer.dropEffect = "none";
  });
  const heightCaller = Promise.withResolvers<Caller>();
  const sendHeight = (caller: Caller) =>
    caller.call(setHeightCall, { height: Math.ceil(root.getBoundingClientRect().height) });
  serveFrameChannels(window, [
    [
      showChannelName,
      (channel) =>
        answerCalls(channel, [
          answerTo(showCall, async (parameters) => {
            const body = await readObject(parameters, parameters.data.body.link);
            document.body.innerHTML = (await bodies.read(body)).html;
            // why: the page is told the height of the body before it is told that the body is shown, so the frame
            // is as tall as the body by then. It is not left to the observer, which a browser may hold back while
            // the frame is out of view.
            await sendHeight(await heightCaller.promise);
            return {};
          }),
        ]),
    ],
    [
      heightChannelName,
      async (channel) => {
        const caller = new Caller(channel);
        heightCaller.resolve(caller);
        const observer = new ResizeObserver(() => {
          // why: the call fails only as the channel closes, and by then the page has no frame to fit.
          void sendHeight(caller).catch(() => {});
        });
        // why: the height that the page is told of is that of the border box, which is not the box that an
        // observer goes by unless told so.
        observer.observe(root, { box: "border-box" });
        await caller.isToldOfClose;
        observer.disconnect();
      },
    ],
  ]);
}
