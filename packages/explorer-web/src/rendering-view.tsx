import type { RenderContext, Rendering } from "@estoc/inspector";
import { AbsentBlob, type DataObject, type Link, type Reader } from "@estoc/object";
import type { JSX } from "@solidjs/web";
import { createMemo, Show } from "solid-js";
import { renderers } from "./renderers.ts";
import { messageOf } from "./text.ts";
import { linkView } from "./value-view.tsx";
import type { View } from "./view.ts";

export function renderContextOf(reader: Reader): RenderContext<View> {
  const context: RenderContext<View> = {
    reader,
    linkView: (link) => () => linkView(link),
    embed: (link) => () => <EmbeddedView link={link} context={context} />,
  };
  return context;
}

// why: a store need not hold what an object links to, so a blob the renderer lacks is not shown as a fault.
function unrenderedView(error: unknown): JSX.Element {
  return error instanceof AbsentBlob ? (
    <p class="note">The runtime gives no blob for {linkView(error.link)}.</p>
  ) : (
    <p class="problem">{messageOf(error)}</p>
  );
}

const renderedView = (rendering: Rendering<View>): JSX.Element =>
  rendering.kind === "rendered" ? rendering.view() : unrenderedView(rendering.error);

// why: the title is shown of the schema of a renderer alone, as another schema gives itself its title.
async function embeddedView(link: Link<unknown>, context: RenderContext<View>): Promise<View> {
  const { inspection, rendering } = await renderers.renderLink(link, context);
  if (rendering !== undefined)
    return () => (
      <>
        <p class="band">
          <span class="title">{rendering.schema.title}</span> {linkView(link)}
        </p>
        {renderedView(rendering)}
      </>
    );
  return () => (
    <>
      <p class="band">{linkView(link)}</p>
      <p class="note">
        {inspection instanceof AbsentBlob ? "The runtime gives no blob for it." : "This page does not render it."}
      </p>
    </>
  );
}

function EmbeddedView(props: { link: Link<unknown>; context: RenderContext<View> }) {
  const view = createMemo(() => embeddedView(props.link, props.context));
  return <div class="embedded">{view()()}</div>;
}

// why: what the page renders the object as stands above its fields and does not take their place, as the
// fields are what the blob says of itself.
export function RenderingView(props: { object: DataObject; context: RenderContext<View> }) {
  const rendering = createMemo(() => renderers.render(props.object, props.context));
  return (
    <Show when={rendering()}>
      {(ended) => (
        <div class="rendering">
          <p class="band">{ended().kind === "rendered" ? "Rendered by this page" : "Not rendered by this page"}</p>
          {renderedView(ended())}
        </div>
      )}
    </Show>
  );
}
