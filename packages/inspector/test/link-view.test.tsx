import { Blob, type Link } from "@estoc/object";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { assert, describe, expect, it, onTestFinished } from "vitest";
import { type InspectorPage, InspectorPageContext, LinkView } from "../src/index.ts";
import { inspectorPage } from "./fixtures.ts";

const { link } = new Blob(Uint8Array.of(0, 10, 255));

function clickOn(page: InspectorPage, modifiers: MouseEventInit = {}): MouseEvent {
  const view = document.createElement("div");
  document.body.append(view);
  const reactRoot = createRoot(view);
  flushSync(() =>
    reactRoot.render(
      <InspectorPageContext value={page}>
        <LinkView link={link} />
      </InspectorPageContext>,
    ),
  );
  onTestFinished(() => {
    reactRoot.unmount();
    view.remove();
  });
  const anchor = view.querySelector("a");
  assert.exists(anchor);
  expect(anchor.getAttribute("href")).toBe(page.addressOf(link));
  const click = new MouseEvent("click", { bubbles: true, cancelable: true, ...modifiers });
  anchor.dispatchEvent(click);
  return click;
}

function pageThatFollows(): { readonly page: InspectorPage; readonly followedLinks: readonly Link<unknown>[] } {
  const followedLinks: Link<unknown>[] = [];
  return { page: { ...inspectorPage, followLink: (link) => followedLinks.push(link) }, followedLinks };
}

describe("a click on the view of a link", () => {
  it("is taken by a page that follows links itself", () => {
    const { page, followedLinks } = pageThatFollows();
    expect(clickOn(page).defaultPrevented).toBe(true);
    expect(followedLinks).toEqual([link]);
  });

  it.each(["ctrlKey", "metaKey", "shiftKey", "altKey"])(
    "is left to the browser where %s has it open the address elsewhere",
    (key) => {
      const { page, followedLinks } = pageThatFollows();
      expect(clickOn(page, { [key]: true }).defaultPrevented).toBe(false);
      expect(followedLinks).toEqual([]);
    },
  );

  it("is left to the browser by a page that follows no link itself", () => {
    expect(clickOn(inspectorPage).defaultPrevented).toBe(false);
  });
});
