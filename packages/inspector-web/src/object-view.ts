import {
  type FieldRow,
  type FieldTable,
  fieldTableOf,
  inspectedObjectOf,
  type ObjectInspection,
  type Slot,
  schemaOf,
  UncheckedObject,
} from "@estoc/inspector";
import { AbsentBlob, isValueMap, type Link, LinkValue, MisfitObject, typeNameOf, type Value } from "@estoc/object";
import { type Child, h, mono, muted } from "./dom.ts";
import type { LinkView } from "./link-view.ts";
import type { Reading } from "./reading.ts";
import { hexOf, messageOf, sizeOf } from "./text.ts";

const quantityOf = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

function valueView(value: Value, partCount: number, linkView: LinkView): HTMLElement {
  if (typeof value === "string") return mono(JSON.stringify(value), "string");
  if (value instanceof Uint8Array) return h("span", null, muted(`${sizeOf(value)} `), mono(hexOf(value), "bytes"));
  if (value instanceof LinkValue) return linkView(value.link);
  if (Array.isArray(value)) return muted(`array · ${quantityOf(partCount, "item", "items")}`);
  if (isValueMap(value)) return muted(`map · ${quantityOf(partCount, "member", "members")}`);
  return mono(String(value));
}

// why: the problems of an array or a map come before what it holds, so they are not read as those of its last part.
function slotView({ value, meaning, problems, parts }: Slot, linkView: LinkView, key?: string): HTMLElement {
  const content =
    value === undefined ? problems.length === 0 && muted("left out") : valueView(value, parts.length, linkView);
  return h(
    "div",
    { class: key === undefined ? "slot" : "slot part" },
    content &&
      h(
        "div",
        { class: "line" },
        key !== undefined && mono(key, "key"),
        content,
        meaning !== undefined && muted(` · ${meaning}`),
      ),
    problems.map((problem) => h("p", { class: "problem" }, problem)),
    parts.map((part) => slotView(part.slot, linkView, part.key)),
  );
}

function typeCell({ field }: FieldRow): HTMLElement {
  if (field === undefined) return h("td");
  return h("td", null, mono(typeNameOf(field)), field.optional === true && muted(" · optional"));
}

function fieldTableView(table: FieldTable | undefined, dataLinks: readonly Link<unknown>[], linkView: LinkView): Child {
  if (table === undefined)
    return [
      h("p", { class: "note" }, "The data is not read as fields."),
      dataLinks.length > 0 &&
        h(
          "ul",
          { class: "data-links" },
          dataLinks.map((link) => h("li", null, linkView(link))),
        ),
    ];
  const { rows, isTyped } = table;
  if (rows.length === 0) return h("p", { class: "note" }, "The object has no fields.");
  return h(
    "table",
    null,
    h("thead", null, h("tr", null, h("th", null, "Field"), h("th", null, "Value"), isTyped && h("th", null, "Type"))),
    h(
      "tbody",
      null,
      rows.map((row) =>
        h(
          "tr",
          null,
          h("td", null, mono(row.name, "name")),
          h("td", null, slotView(row.slot, linkView)),
          isTyped && typeCell(row),
        ),
      ),
    ),
  );
}

// why: a title is the one the schema gave itself, so it is shown beside the link of the schema, which
// is what tells one schema from another of the same title.
function schemaView(inspection: ObjectInspection, linkView: LinkView): Child[] {
  if (inspection instanceof UncheckedObject) {
    const { object, schema } = inspection;
    return [
      linkView(object.descriptor),
      schema instanceof AbsentBlob
        ? h("p", { class: "note" }, "No blob is given for it.")
        : h("p", { class: "problem" }, `Not a schema of Estoc Schema: ${schema.reason}`),
    ];
  }
  const { title, link } = schemaOf(inspection);
  return [
    h("span", { class: "title" }, title),
    " ",
    linkView(link),
    inspection instanceof MisfitObject
      ? h("p", { class: "problem" }, `The data does not fit it: ${misfitText(inspection)}.`)
      : h("p", { class: "note" }, "The data fits it."),
  ];
}

const misfitText = ({ data, problems, reason }: MisfitObject) =>
  data === undefined ? reason : quantityOf(problems.length, "problem", "problems");

// why: a bundle can leave out a blob that its reader already holds, so a blob the reading lacks is not
// shown as a fault of the file.
function unreadView(error: unknown, linkView: LinkView): HTMLElement {
  return error instanceof AbsentBlob
    ? h("p", { class: "note" }, "No blob is given for ", linkView(error.link), ".")
    : h("p", { class: "problem" }, messageOf(error));
}

// why: what the page reads the object as stands above its fields and does not take their place, as the
// fields are what the blob says of itself.
function readingView(reading: Reading, linkView: LinkView): HTMLElement {
  const { name } = reading.as;
  return h(
    "div",
    { class: "reading" },
    reading.kind === "read"
      ? [h("p", { class: "band" }, `Read by this page as ${name}`), reading.as.viewOf(reading.value, linkView)]
      : [h("p", { class: "band" }, `Not read by this page as ${name}`), unreadView(reading.error, linkView)],
  );
}

export function objectView(inspection: ObjectInspection, linkView: LinkView, reading?: Reading): HTMLElement {
  const object = inspectedObjectOf(inspection);
  return h(
    "section",
    { class: "card" },
    h(
      "dl",
      { class: "head" },
      h("dt", null, "Link"),
      h("dd", null, mono(object.link)),
      h("dt", null, "Size"),
      h("dd", null, sizeOf(object.bytes)),
      h("dt", null, "Schema"),
      h("dd", null, schemaView(inspection, linkView)),
    ),
    reading !== undefined && readingView(reading, linkView),
    fieldTableView(fieldTableOf(inspection), object.links.slice(1), linkView),
  );
}
