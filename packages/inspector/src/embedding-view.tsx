import { LinkView } from "./link-view.tsx";
import { ReadingView } from "./reading-view.tsx";
import type { Embedding } from "./renderer.ts";
import { messageOf } from "./text.ts";

export function EmbeddingView({ embedding: { link, rendering } }: { embedding: Embedding }) {
  if (rendering.status === "fulfilled" && rendering.value.reading !== undefined)
    return <ReadingView reading={rendering.value.reading} />;
  return (
    <div className="reading">
      <p className="band">Not read by this page</p>
      <p className="note">
        <LinkView link={link} />
      </p>
      {rendering.status === "rejected" && <p className="problem">{messageOf(rendering.reason)}</p>}
    </div>
  );
}
