import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { describe, expect, it, onTestFinished } from "vitest";
import { MessageTime } from "../src/message-time.tsx";

function shownTimeOf(at: number): HTMLElement {
  const root = document.createElement("div");
  const reactRoot = createRoot(root);
  // why: the time is shown before the test looks at it, while React otherwise renders it later.
  flushSync(() => reactRoot.render(<MessageTime at={at} />));
  onTestFinished(() => reactRoot.unmount());
  return root;
}

describe("the time of a message", () => {
  it("is shown as a time element of the date that the milliseconds are", () => {
    expect(shownTimeOf(0).querySelector("time")?.getAttribute("datetime")).toBe("1970-01-01T00:00:00.000Z");
  });

  it("is shown as the milliseconds where they are past what a date holds", () => {
    const root = shownTimeOf(8_640_000_000_000_001);
    expect(root.querySelector("time")).toBeNull();
    expect(root.textContent).toBe("8640000000000001");
  });
});
