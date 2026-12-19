import { Caller, ServingFrame } from "../../../src/index.ts";
import { halfCall } from "../../call-kinds.ts";

declare global {
  var openSandboxedFrame: () => ServingFrame;
  var removeSandboxedFrame: () => void;
  var waitUntilSandboxedFrameLoadsAnotherDocument: () => Promise<void>;
  var halveInFrame: (dividend: number) => Promise<number>;
  var waitInFrame: (dividend: number) => void;
  var waitingCallOutcome: Promise<string>;
}

let servingFrame: ServingFrame;

globalThis.openSandboxedFrame = () => {
  servingFrame = new ServingFrame(document.body, { sandbox: "allow-scripts", src: "/frame.html" });
  return servingFrame;
};

globalThis.removeSandboxedFrame = () => servingFrame.remove();

globalThis.waitUntilSandboxedFrameLoadsAnotherDocument = () => servingFrame.hasLoadedAnotherDocument;

const callNamed = (name: string, dividend: number) =>
  new Caller(servingFrame.channelNamed(name)).call(halfCall, () => ({ dividend }));

globalThis.halveInFrame = async (dividend) => (await callNamed("halves", dividend)).result.half;

globalThis.waitInFrame = (dividend) => {
  globalThis.waitingCallOutcome = callNamed("waits", dividend).then(
    () => "answered",
    (error: unknown) => String(error),
  );
};
