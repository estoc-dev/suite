import type { Link } from "@estoc/object";
import { fragmentOf } from "./address.ts";
import { h } from "./dom.ts";

export type LinkView = (link: Link<unknown>) => HTMLElement;

export const bundleLinkView =
  (bundleUrl: string | undefined): LinkView =>
  (link) =>
    h("a", { class: "mono link", href: fragmentOf({ bundleUrl, link }) }, link);
