import { Caller, ServingFrame } from "../../../src/index.ts";
import { halfCall } from "../../call-kinds.ts";

declare global {
  var openSandboxedFrame: () => void;
  var removeSandboxedFrame: () => void;
  var halveInFrame: (dividend: number) => Promise<number>;
  var waitInFrame: (dividend: number) => void;
  var waitingCallOutcome: Promise<string>;
}

const frame = document.createElement("iframe");
frame.setAttribute("sandbox", "allow-scripts");
frame.src = "/frame.html";

let servingFrame: ServingFrame;

globalThis.openSandboxedFrame = () => {
  document.body.append(frame);
  servingFrame = new ServingFrame(frame);
};

globalThis.removeSandboxedFrame = () => servingFrame.remove();

const callNamed = (name: string, dividend: number) =>
  new Caller(servingFrame.channelNamed(name)).call(halfCall, () => ({ dividend }));

globalThis.halveInFrame = async (dividend) => (await callNamed("halves", dividend)).result.half;

globalThis.waitInFrame = (dividend) => {
  globalThis.waitingCallOutcome = callNamed("waits", dividend).then(
    () => "answered",
    (error: unknown) => String(error),
  );
};
