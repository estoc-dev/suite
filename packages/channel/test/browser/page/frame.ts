import { answerCalls, answerTo, serveFrameChannels } from "../../../src/index.ts";
import { halfCall } from "../../call-kinds.ts";

serveFrameChannels(window, [
  ["halves", (channel) => answerCalls(channel, [answerTo(halfCall, async ({ of }) => ({ half: of / 2 }))])],
  ["waits", () => Promise.withResolvers<void>().promise],
]);
