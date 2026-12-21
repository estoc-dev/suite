import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { onTestFinished } from "vitest";

export function render(node: ReactNode): HTMLElement {
  const view = document.createElement("div");
  document.body.append(view);
  const reactRoot = createRoot(view);
  flushSync(() => reactRoot.render(node));
  onTestFinished(() => {
    reactRoot.unmount();
    view.remove();
  });
  return view;
}
