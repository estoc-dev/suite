import { onTestFinished } from "vitest";
import { type Channel, portChannel } from "../src/index.ts";

export function channelEnds(): [Channel, Channel] {
  const { port1, port2 } = new MessageChannel();
  const near = portChannel(port1);
  onTestFinished(() => near.close());
  return [near, portChannel(port2)];
}
