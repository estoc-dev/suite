import { Caller, ServingFrame } from "../../../src/index.ts";
import { halfCall } from "../../call-kinds.ts";

declare global {
  var halveInSandboxedFrame: (of: number) => Promise<number>;
  var failCallWaitingInRemovedFrame: () => Promise<string>;
}

function openSandboxedFrame(): ServingFrame {
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-scripts");
  frame.src = "/frame.html";
  document.body.append(frame);
  return new ServingFrame(frame);
}

const halve = async (frame: ServingFrame, of: number) =>
  (await new Caller(frame.channelNamed("halves")).call(halfCall, () => ({ of }))).result.half;

globalThis.halveInSandboxedFrame = (of) => halve(openSandboxedFrame(), of);

globalThis.failCallWaitingInRemovedFrame = async () => {
  const frame = openSandboxedFrame();
  // why: the frame has answered, so its document is serving when the next call is made.
  await halve(frame, 2);
  const call = new Caller(frame.channelNamed("waits")).call(halfCall, () => ({ of: 2 }));
  frame.remove();
  return call.then(
    () => "answered",
    (error: unknown) => String(error),
  );
};
