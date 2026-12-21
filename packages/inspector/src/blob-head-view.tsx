import type { Blob } from "@estoc/object";
import type { ReactNode } from "react";
import { quantityOf } from "./text.ts";

export function BlobHeadView({ blob: { link, bytes }, children }: { blob: Blob; children?: ReactNode }) {
  return (
    <dl className="head">
      <dt>Link</dt>
      <dd>
        <span className="mono">{link}</span>
      </dd>
      <dt>Size</dt>
      <dd>{quantityOf(bytes.length, "byte", "bytes")}</dd>
      {children}
    </dl>
  );
}
