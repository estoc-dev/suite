import { decodeBlob, LinkValue, type Value } from "@estoc/object";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { describe, expect, it, onTestFinished } from "vitest";
import { InspectorPageContext, ValueView } from "../src/index.ts";
import { inspectorPage } from "./fixtures.ts";

const photo = decodeBlob(Uint8Array.of(0, 10, 255));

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
    ["a link", new LinkValue(photo.link)],
    ["a link in an array", [new LinkValue(photo.link)]],
  ])("shows %s as its text, which leads to the address that the page gives it", (_, value) => {
    const view = viewOf(value);
    expect(view.textContent).toBe(photo.link);
    expect(Array.from(view.querySelectorAll("a"), (node) => node.getAttribute("href"))).toEqual([`#${photo.link}`]);
  });
});
