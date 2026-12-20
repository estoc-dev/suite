import { isObjectInspection, textOf } from "@estoc/inspector";
import { AbsentBlob, MalformedObject } from "@estoc/object";
import { bytesToHex } from "@noble/hashes/utils.js";
import { h, mono } from "./dom.ts";
import { objectView } from "./object-view.ts";
import { readingView } from "./reading-view.ts";
import type { PageRendering, ReadingViews } from "./renderer.ts";
import { sizeOf } from "./text.ts";

export function inspectionView({ inspection, isSchemaLent, reading }: PageRendering, views: ReadingViews): HTMLElement {
  if (isObjectInspection(inspection))
    return objectView(inspection, views.linkView, {
      isSchemaLent,
      readingPart: reading && readingView(reading, views),
    });
  if (inspection instanceof AbsentBlob)
    return h(
      "section",
      { class: "card" },
      h("dl", { class: "head" }, h("dt", null, "Link"), h("dd", null, mono(inspection.link))),
      h("p", { class: "note" }, "No blob is given for it."),
    );
  const isMalformed = inspection instanceof MalformedObject;
  const { link, bytes } = isMalformed ? inspection.blob : inspection;
  const text = textOf(bytes);
  return h(
    "section",
    { class: "card" },
    h(
      "dl",
      { class: "head" },
      h("dt", null, "Link"),
      h("dd", null, mono(link)),
      h("dt", null, "Size"),
      h("dd", null, sizeOf(bytes)),
    ),
    isMalformed
      ? h(
          "p",
          { class: "problem" },
          `Starts as an object of the Estoc Object Format, and is not one: ${inspection.reason}.`,
        )
      : h("p", { class: "note" }, "Not an object of the Estoc Object Format: bytes, which link to nothing."),
    bytes.length > 0 &&
      (text === undefined
        ? h("p", { class: "mono bytes dump" }, bytesToHex(bytes))
        : h("p", { class: "mono string dump" }, text)),
  );
}
