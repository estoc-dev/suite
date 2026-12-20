import { type BlobInspection, isObjectInspection, schemaOf, UncheckedObject } from "@estoc/inspector";
import { type Link, MalformedObject, MisfitObject } from "@estoc/object";
import type { ListedBlob } from "./blob-list.ts";
import { type Child, h, muted } from "./dom.ts";
import type { LinkView } from "./link-view.ts";
import { schemaView } from "./schema-view.ts";
import { sizeOf } from "./text.ts";

function summaryOf(inspection: BlobInspection, linkView: LinkView): Child {
  if (inspection instanceof MalformedObject) return muted("malformed object");
  if (!isObjectInspection(inspection)) return muted("bytes");
  if (inspection instanceof UncheckedObject)
    return [
      muted("object written to "),
      linkView(inspection.object.descriptor),
      muted(", which is not a schema of Estoc Schema"),
    ];
  return [
    schemaView(schemaOf(inspection), linkView),
    inspection instanceof MisfitObject && muted(", which its data does not fit"),
  ];
}

function blobView({ blob, inspection, isRoot }: ListedBlob, isShown: boolean, linkView: LinkView): HTMLElement {
  return h(
    "li",
    { "aria-current": isShown && "true" },
    h(
      "div",
      { class: "line" },
      linkView(blob.link),
      isRoot && h("span", { class: "mark" }, "root"),
      isShown && h("span", { class: "mark" }, "shown"),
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
