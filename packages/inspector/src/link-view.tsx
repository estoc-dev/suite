import type { Link } from "@estoc/object";
import type { MouseEvent } from "react";
import { useInspectorPage } from "./inspector-page.ts";

const hasModifier = ({ metaKey, ctrlKey, shiftKey, altKey }: MouseEvent) => metaKey || ctrlKey || shiftKey || altKey;

export function LinkView({ link }: { link: Link<unknown> }) {
  const { addressOf, followLink } = useInspectorPage();
  const follow = (event: MouseEvent) => {
    if (followLink === undefined || hasModifier(event)) return;
    event.preventDefault();
    followLink(link);
  };
  return (
    <a className="mono link" href={addressOf(link)} onClick={follow}>
      {link}
    </a>
  );
}
