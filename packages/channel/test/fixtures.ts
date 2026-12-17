import { integer, schema } from "@estoc/schema";
import { onTestFinished } from "vitest";
import { type Channel, portChannel } from "../src/index.ts";

export function channelEnds(): [Channel, Channel] {
  const { port1, port2 } = new MessageChannel();
  const near = portChannel(port1);
  onTestFinished(() => near.close());
  return [near, portChannel(port2)];
}

export const halfCall = {
  parameters: schema("Half Parameters", { of: integer() }),
  result: schema("Half Result", { half: integer() }),
};

export const thirdCall = {
  parameters: schema("Third Parameters", { of: integer() }),
  result: schema("Third Result", { third: integer() }),
};
