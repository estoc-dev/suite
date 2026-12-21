import type { TaggedObject } from "@estoc/object";
import { SandboxFrame } from "@estoc/sandbox-frame";
import { useLayoutEffect, useRef } from "react";
import { useInspectorPage } from "./inspector-page.ts";

export function SandboxFrameView({ body, onShow }: { body: TaggedObject; onShow: (isShown: Promise<void>) => void }) {
  const { frameScript } = useInspectorPage();
  const parent = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (parent.current === null) throw new Error("the view of a frame is committed with no element");
    const frame = new SandboxFrame(parent.current, frameScript);
    onShow(frame.show(body));
    return () => frame.remove();
  }, [frameScript, body, onShow]);
  return <div ref={parent} />;
}
