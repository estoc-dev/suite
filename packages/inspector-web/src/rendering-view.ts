import type { RenderContext, Rendering } from "@estoc/inspector";
import { AbsentBlob, type Blob, type DataObject, type Link } from "@estoc/object";
import { awaitedView, type Child, h } from "./dom.ts";
import type { LinkView } from "./link-view.ts";
import { renderers } from "./renderers.ts";
import { messageOf } from "./text.ts";

export interface FileContext extends RenderContext<Child> {
  readonly linkView: LinkView;
  isGiven(link: Link<unknown>): boolean;
}

export function fileContextOf(file: { get(link: Link<unknown>): Blob | undefined }, linkView: LinkView): FileContext {
  const context: FileContext = {
    reader: file,
    linkView,
    isGiven: (link) => file.get(link) !== undefined,
    embed: (link) => awaitedView({ class: "embedded" }, embeddedView(link, context)),
  };
  return context;
}

// why: a bundle can leave out a blob that its reader already holds, so a blob the renderer lacks is not
// shown as a fault of the file.
function unrenderedView(error: unknown, linkView: LinkView): HTMLElement {
  return error instanceof AbsentBlob
    ? h("p", { class: "note" }, "No blob is given for ", linkView(error.link), ".")
    : h("p", { class: "problem" }, messageOf(error));
}

const renderedView = (rendering: Rendering<Child>, linkView: LinkView): Child =>
  rendering.kind === "rendered" ? rendering.view : unrenderedView(rendering.error, linkView);

// why: the title is shown of the schema of a renderer alone, as another schema gives itself its title.
async function embeddedView(link: Link<unknown>, context: FileContext): Promise<Child> {
  const { inspection, rendering } = await renderers.renderLink(link, context);
  if (rendering !== undefined)
    return [
      h("p", { class: "band" }, h("span", { class: "title" }, rendering.schema.title), " ", context.linkView(link)),
      renderedView(rendering, context.linkView),
    ];
  return [
    h("p", { class: "band" }, context.linkView(link)),
    h(
      "p",
      { class: "note" },
      inspection instanceof AbsentBlob ? "No blob is given for it." : "This page does not render it.",
    ),
  ];
}

// why: what the page renders the object as stands above its fields and does not take their place, as the
// fields are what the blob says of itself.
export function renderingView(object: DataObject, context: FileContext): Child {
  const rendering = renderers.render(object, context);
  return (
    rendering &&
    awaitedView(
      { class: "rendering" },
      rendering.then((ended) => [
        h("p", { class: "band" }, ended.kind === "rendered" ? "Rendered by this page" : "Not rendered by this page"),
        renderedView(ended, context.linkView),
      ]),
    )
  );
}
