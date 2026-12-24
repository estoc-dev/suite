import { BareLink, PlainBlob, Reference, type Value } from "@estoc/object";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { describe, expect, it, onTestFinished } from "vitest";
import { InspectorPageContext, ValueView } from "../src/index.ts";
import { inspectorPage } from "./fixtures.ts";

const photo = new PlainBlob(Uint8Array.of(0, 10, 255));

function viewOf(value: Value): HTMLElement {
  const view = document.createElement("div");
  const reactRoot = createRoot(view);
  flushSync(() =>
    reactRoot.render(
      <InspectorPageContext value={inspectorPage}>
        <ValueView value={value} />
      </InspectorPageContext>,
    ),
  );
  onTestFinished(() => reactRoot.unmount());
  return view;
}

describe("the view of a value", () => {
  it.each<[string, Value]>([
    ["a bare link", new BareLink(photo.link)],
    ["a reference", Reference.fromBlob(photo)],
    ["a bare link in an array", [new BareLink(photo.link)]],
    ["a reference in an array", [Reference.fromBlob(photo)]],
  ])("shows %s as its text, which leads to the address that the page gives it", (_, value) => {
    const view = viewOf(value);
    expect(view.textContent).toBe(photo.link);
    expect(Array.from(view.querySelectorAll("a"), (node) => node.getAttribute("href"))).toEqual([`#${photo.link}`]);
  });
});
