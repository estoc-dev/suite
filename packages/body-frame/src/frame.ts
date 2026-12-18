import { answerCalls, answerTo, serveFrameChannels } from "@estoc/channel";
import { bodies } from "./body.ts";
import { showCall, showChannelName } from "./show-call.ts";

serveFrameChannels(window, [
  [
    showChannelName,
    (channel) =>
      answerCalls(channel, [
        answerTo(showCall, async ({ body }, { attachments }) => {
          document.body.innerHTML = (await bodies.read(body.link, attachments)).html;
          // why: the root element is as tall as the body laid out, where its scroll height is no less than the
          // height of the frame, which is yet to be set from this one.
          return { height: Math.ceil(document.documentElement.getBoundingClientRect().height) };
        }),
      ]),
  ],
]);
