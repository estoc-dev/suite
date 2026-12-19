import { type Blob, encodeObject } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { frameScript } from "../../../src/frame-script.ts";
import { BodyFrame } from "../../../src/index.ts";
import { markupBodySchema } from "./markup-body.ts";

declare global {
  var showMarkup: (markup: string) => Promise<void>;
  var showPlainBody: (text: string) => Promise<void>;
  var removeBodyFrame: () => void;
}

let bodyFrame: BodyFrame | undefined;

function show(body: Blob): Promise<void> {
  bodyFrame ??= new BodyFrame(document.body, frameScript);
  return bodyFrame.show(body.link, [body]);
}

globalThis.showMarkup = (markup) => show(encodeObject(markupBodySchema, { markup }));

globalThis.showPlainBody = (text) => show(encodeObject(schema("Plain Body", { text: string() }), { text }));

globalThis.removeBodyFrame = () => {
  bodyFrame?.remove();
  bodyFrame = undefined;
};
