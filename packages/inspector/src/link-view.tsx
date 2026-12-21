import type { Link } from "@estoc/object";
import { useInspectorPage } from "./inspector-page.ts";

export function LinkView({ link }: { link: Link<unknown> }) {
  const { addressOf } = useInspectorPage();
  return (
    <a className="mono link" href={addressOf(link)}>
      {link}
    </a>
  );
}
