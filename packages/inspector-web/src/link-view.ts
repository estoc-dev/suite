import type { Link } from "@estoc/object";
import { fragmentOf } from "./address.ts";
import { h } from "./dom.ts";

export type LinkView = (link: Link<unknown>) => HTMLElement;

/**
 * why: an address does not say in which load its link was drawn, so a link followed in its page is given
 * to `followLink`; a click that opens the address elsewhere, as in another tab, is left to the browser.
 */
export const bundleLinkView =
  (bundleUrl: string | undefined, followLink: (link: Link<unknown>) => void): LinkView =>
  (link) =>
    h(
      "a",
      {
        class: "mono link",
        href: fragmentOf({ bundleUrl, link }),
        onClick: (event) => {
          if (!(event instanceof MouseEvent) || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
            return;
          event.preventDefault();
          followLink(link);
        },
      },
      link,
    );
