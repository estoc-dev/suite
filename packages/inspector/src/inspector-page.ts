import type { Link } from "@estoc/object";
import { createContext, use } from "react";

/**
 * must: the Content Security Policy of the page allows and blocks what `SandboxFrame` of `@estoc/sandbox-frame` asks
 * it to, as the views show a body in one.
 */
export interface InspectorPage {
  /**
   * must: this is the `frameScript` of `@estoc/sandbox-frame/frame-script`, from a build that has
   * `inspectorFrameScript` among its plugins.
   */
  readonly frameScript: string;
  readonly blobSourceName: string;
  addressOf(link: Link<unknown>): string;
  /**
   * why: an address does not tell in which reading of a file a link was drawn, where two files are read from one
   * address, so a page may follow the link itself.
   */
  followLink?(link: Link<unknown>): void;
}

export const InspectorPageContext = createContext<InspectorPage | undefined>(undefined);

export function useInspectorPage(): InspectorPage {
  const page = use(InspectorPageContext);
  if (page === undefined) throw new Error("a view of the inspector is given no page");
  return page;
}
