import { markdownBodyOf } from "@estoc/blog";
import { type Blob, encodeObject } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { frameScript } from "../../../src/frame-script.ts";
import { BodyFrame } from "../../../src/index.ts";

declare global {
  var showMarkdown: (text: string) => Promise<void>;
  var showPlainBody: (text: string) => Promise<void>;
  var removeBodyFrame: () => void;
}

let bodyFrame: BodyFrame;

function show(body: Blob): Promise<void> {
  bodyFrame = new BodyFrame(document.body, frameScript);
  return bodyFrame.show(body.link, [body]);
}

globalThis.showMarkdown = (text) => show(markdownBodyOf(text));

globalThis.showPlainBody = (text) => show(encodeObject(schema("Plain Body", { text: string() }), { text }));

globalThis.removeBodyFrame = () => bodyFrame.remove();
