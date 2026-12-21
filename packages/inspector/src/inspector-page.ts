import type { Link } from "@estoc/object";
import { createContext, use } from "react";

export interface InspectorPage {
  /**
   * must: this is the `frameScript` of `@estoc/sandbox-frame/frame-script`, from a build that has
   * `inspectorFrameScript` among its plugins.
   */
  readonly frameScript: string;
  readonly blobSourceName: string;
  addressOf(link: Link<unknown>): string;
}

export const InspectorPageContext = createContext<InspectorPage | undefined>(undefined);

export function useInspectorPage(): InspectorPage {
  const page = use(InspectorPageContext);
  if (page === undefined) throw new Error("a view of the inspector is given no page");
  return page;
}
