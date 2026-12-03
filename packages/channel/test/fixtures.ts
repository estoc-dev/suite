import { integer, schema } from "@estoc/schema";
import { onTestFinished } from "vitest";
import { type Channel, portChannel } from "../src/index.ts";

export function channelEnds(): [Channel, Channel] {
  const { port1, port2 } = new MessageChannel();
  onTestFinished(() => port1.close());
  return [portChannel(port1), portChannel(port2)];
}

export const halfCall = {
  name: "half",
  parameters: schema("Half Parameters", { of: integer() }),
  result: schema("Half Result", { half: integer() }),
};

export const thirdCall = {
  name: "third",
  parameters: schema("Third Parameters", { of: integer() }),
  result: schema("Third Result", { third: integer() }),
};
