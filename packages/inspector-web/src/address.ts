import { isLink, type Link } from "@estoc/object";

export function fragmentOf(link: Link<unknown>): string {
  return `#${link}`;
}

export function linkIn(fragment: string): Link<unknown> | undefined {
  const link = fragment.slice(1);
  return isLink(link) ? link : undefined;
}
