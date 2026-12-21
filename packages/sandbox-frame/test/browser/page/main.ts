import { encodeObject, type TaggedObject } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { frameScript } from "../../../src/frame-script.ts";
import { SandboxFrame } from "../../../src/index.ts";
import { markupBodySchema } from "./markup-body.ts";

declare global {
  var showMarkup: (markup: string) => Promise<void>;
  var showPlainBody: (text: string) => Promise<void>;
  var removeSandboxFrame: () => void;
  var openAnotherSandboxFrame: () => void;
}

let sandboxFrame: SandboxFrame | undefined;

function show(body: TaggedObject): Promise<void> {
  sandboxFrame ??= new SandboxFrame(document.body, frameScript);
  return sandboxFrame.show(body);
}

globalThis.showMarkup = (markup) => show(encodeObject(markupBodySchema, { markup }));

globalThis.showPlainBody = (text) => show(encodeObject(schema("Plain Body", { text: string() }), { text }));

globalThis.removeSandboxFrame = () => sandboxFrame?.remove();

globalThis.openAnotherSandboxFrame = () => {
  sandboxFrame = new SandboxFrame(document.body, frameScript);
};
