import { answerCalls, answerTo, serveFrameChannels } from "../../../src/index.ts";
import { halfCall } from "../../call-kinds.ts";

declare global {
  var dividendsReceived: number[];
}

globalThis.dividendsReceived = [];

serveFrameChannels(window, [
  [
    "halves",
    (channel) =>
      answerCalls(channel, [
        answerTo(halfCall, async ({ data: { dividend } }) => {
          dividendsReceived.push(dividend);
          return { half: dividend / 2 };
        }),
      ]),
  ],
  [
    "waits",
    (channel) =>
      answerCalls(channel, [
        answerTo(halfCall, ({ data: { dividend } }) => {
          dividendsReceived.push(dividend);
          return Promise.withResolvers<{ half: number }>().promise;
        }),
      ]),
  ],
]);
