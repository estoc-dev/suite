import { isLink, type Link } from "@estoc/object";

export interface Address {
  readonly bundleUrl?: string | undefined;
  readonly link?: Link<unknown> | undefined;
}

export function parseAddress(text: string): Address {
  if (isLink(text)) return { link: text };
  const url = URL.parse(text);
  if (url === null || !["https:", "http:"].includes(url.protocol)) return {};
  const link = url.hash.slice(1);
  url.hash = "";
  return { bundleUrl: url.href, link: isLink(link) ? link : undefined };
}

export function parseFragment(fragment: string): Address {
  try {
    return parseAddress(decodeURIComponent(fragment.slice(1)));
  } catch {
    return {};
  }
}

/** why: an address goes in the fragment, which a browser keeps from the server that gives the page. */
export function fragmentOf({ bundleUrl, link }: Address): string {
  if (bundleUrl === undefined) return link === undefined ? "" : `#${link}`;
  return `#${encodeURIComponent(link === undefined ? bundleUrl : `${bundleUrl}#${link}`)}`;
}
