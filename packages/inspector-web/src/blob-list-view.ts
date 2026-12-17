import { isObjectInspection, type LinkInspection, schemaOf, UncheckedObject } from "@estoc/inspector";
import { AbsentBlob, type Link, MalformedObject, MisfitObject } from "@estoc/object";
import type { ListedBlob } from "./blob-list.ts";
import { type Child, h, muted } from "./dom.ts";
import type { LinkView } from "./link-view.ts";
import { sizeOf } from "./text.ts";

// why: a title is the one the schema gave itself, so the link of the schema stands beside it here too.
function summaryOf(inspection: LinkInspection, linkView: LinkView): Child {
  if (inspection instanceof AbsentBlob) return muted("absent");
  if (inspection instanceof MalformedObject) return muted("malformed object");
  if (!isObjectInspection(inspection)) return muted("bytes");
  if (inspection instanceof UncheckedObject)
    return [
      muted("object written to "),
      linkView(inspection.object.descriptor),
      muted(
        inspection.schema instanceof AbsentBlob
          ? ", for which no blob is given"
          : ", which is not a schema of Estoc Schema",
      ),
    ];
  const { title, link } = schemaOf(inspection);
  return [
    h("span", { class: "title" }, title),
    " ",
    linkView(link),
    inspection instanceof MisfitObject && muted(", which its data does not fit"),
  ];
}

function blobView(
  { blob, inspection, isRoot, isReachedFromRoot }: ListedBlob,
  isShown: boolean,
  linkView: LinkView,
): HTMLElement {
  return h(
    "li",
    { "aria-current": isShown && "true" },
    h(
      "div",
      { class: "line" },
      linkView(blob.link),
      isRoot && h("span", { class: "mark" }, "root"),
      !isReachedFromRoot && h("span", { class: "mark" }, "not reached from the root"),
    ),
    h(
      "div",
      { class: "line" },
      h("span", null, summaryOf(inspection, linkView)),
      h("span", { class: "muted size" }, sizeOf(blob.bytes)),
    ),
  );
}

export function blobListView(blobs: readonly ListedBlob[], shownLink: Link<unknown>, linkView: LinkView): HTMLElement {
  return h(
    "section",
    { class: "card" },
    h(
      "ul",
      { class: "blobs" },
      blobs.map((listedBlob) => blobView(listedBlob, listedBlob.blob.link === shownLink, linkView)),
    ),
  );
}
