import type { TaggedObject } from "@estoc/object";
import { SandboxFrame } from "@estoc/sandbox-frame";
import { createContext, use, useLayoutEffect, useRef } from "react";

export const FrameScript = createContext<string | undefined>(undefined);

export function SandboxFrameView({ body, onShow }: { body: TaggedObject; onShow: (isShown: Promise<void>) => void }) {
  const script = use(FrameScript);
  if (script === undefined) throw new Error("no frame script is given to the view");
  const parent = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (parent.current === null) throw new Error("the view of a frame is committed with no element");
    const frame = new SandboxFrame(parent.current, script);
    onShow(frame.show(body));
    return () => frame.remove();
  }, [script, body, onShow]);
  return <div ref={parent} />;
}
