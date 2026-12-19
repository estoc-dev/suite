import type { Blob, Link } from "@estoc/object";
import { SandboxFrame } from "@estoc/sandbox-frame";
import { createContext, use, useLayoutEffect, useRef } from "react";

export const FrameScript = createContext<string | undefined>(undefined);

export function SandboxFrameView({
  body,
  blobs,
  onShow,
}: {
  body: Link<unknown>;
  blobs: readonly Blob[];
  onShow: (isShown: Promise<void>) => void;
}) {
  const script = use(FrameScript);
  if (script === undefined) throw new Error("no frame script is given to the view");
  const parent = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (parent.current === null) throw new Error("the view of a frame is committed with no element");
    const frame = new SandboxFrame(parent.current, script);
    onShow(frame.show(body, blobs));
    return () => frame.remove();
  }, [script, body, blobs, onShow]);
  return <div ref={parent} />;
}
