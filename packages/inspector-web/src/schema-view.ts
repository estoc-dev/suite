import type { Link } from "@estoc/object";
import { type Child, h } from "./dom.ts";
import type { LinkView } from "./link-view.ts";

/**
 * why: a title is the one the schema gave itself, so it is shown beside the link of the schema, which
 * is what tells one schema from another of the same title.
 */
export function schemaView(
  { title, link }: { readonly title: string; readonly link: Link<unknown> },
  linkView: LinkView,
): Child {
  return [h("span", { class: "title" }, title), " ", linkView(link)];
}
