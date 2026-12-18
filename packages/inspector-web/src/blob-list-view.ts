import { isObjectInspection, type LinkInspection, schemaOf, UncheckedObject } from "@estoc/inspector";
import { AbsentBlob, type Link, MalformedObject, MisfitObject, schemaRoot } from "@estoc/object";
import type { ListedBlob } from "./blob-list.ts";
import { type Child, h, muted } from "./dom.ts";
import type { LinkView } from "./link-view.ts";
import { schemaView } from "./schema-view.ts";
import { sizeOf } from "./text.ts";

function summaryOf(inspection: LinkInspection, givenLinks: ReadonlySet<Link<unknown>>, linkView: LinkView): Child {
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
  const schema = schemaOf(inspection);
  return [
    schemaView(schema, linkView),
    schema !== schemaRoot && !givenLinks.has(schema.link) && muted(", for which no blob is given"),
    inspection instanceof MisfitObject && muted(", which its data does not fit"),
  ];
}

function blobView(
  { blob, inspection, isRoot, isReachedFromRoot }: ListedBlob,
  isShown: boolean,
  givenLinks: ReadonlySet<Link<unknown>>,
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
      h("span", null, summaryOf(inspection, givenLinks, linkView)),
      h("span", { class: "muted size" }, sizeOf(blob.bytes)),
    ),
  );
}

export function blobListView(blobs: readonly ListedBlob[], shownLink: Link<unknown>, linkView: LinkView): HTMLElement {
  const givenLinks = new Set(blobs.map(({ blob }) => blob.link));
  return h(
    "section",
    { class: "card" },
    h(
      "ul",
      { class: "blobs" },
      blobs.map((listedBlob) => blobView(listedBlob, listedBlob.blob.link === shownLink, givenLinks, linkView)),
    ),
  );
}
