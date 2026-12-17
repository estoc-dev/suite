import {
  type FieldRow,
  type FieldTable,
  fieldTableOf,
  type InspectedObject,
  type NamedSchema,
  type Slot,
} from "@estoc/inspector";
import { AbsentBlob, isValueMap, type Link, LinkValue, typeNameOf, type Value } from "@estoc/object";
import { type Child, h, mono, muted } from "./dom.ts";
import { linkView } from "./link-view.ts";
import type { Reading } from "./reading.ts";
import { hexOf, messageOf, sizeOf } from "./text.ts";

const quantityOf = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

function valueView(value: Value, partCount: number): HTMLElement {
  if (typeof value === "string") return mono(JSON.stringify(value), "string");
  if (value instanceof Uint8Array) return h("span", null, muted(`${sizeOf(value)} `), mono(hexOf(value), "bytes"));
  if (value instanceof LinkValue) return linkView(value.link);
  if (Array.isArray(value)) return muted(`array · ${quantityOf(partCount, "item", "items")}`);
  if (isValueMap(value)) return muted(`map · ${quantityOf(partCount, "member", "members")}`);
  return mono(String(value));
}

// why: the problems of an array or a map come before what it holds, so they are not read as those of its last part.
function slotView({ value, meaning, problems, parts }: Slot, key?: string): HTMLElement {
  const content = value === undefined ? problems.length === 0 && muted("left out") : valueView(value, parts.length);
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
    parts.map((part) => slotView(part.slot, part.key)),
  );
}

function typeCell({ field }: FieldRow): HTMLElement {
  if (field === undefined) return h("td");
  return h("td", null, mono(typeNameOf(field)), field.optional === true && muted(" · optional"));
}

function fieldTableView({ rows, isTyped }: FieldTable, dataLinks: readonly Link<unknown>[]): Child {
  if (rows === undefined)
    return [
      h("p", { class: "note" }, "The data is not read as fields."),
      dataLinks.length > 0 &&
        h(
          "ul",
          { class: "data-links" },
          dataLinks.map((link) => h("li", null, linkView(link))),
        ),
    ];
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
          h("td", null, slotView(row.slot)),
          isTyped && typeCell(row),
        ),
      ),
    ),
  );
}

// why: a title is the one the schema gave itself, so it is shown beside the link of the schema, which
// is what tells one schema from another of the same title.
function schemaView(schema: NamedSchema, { unplacedProblems }: FieldTable): Child[] {
  const link = linkView(schema.link);
  if (schema.kind === "absent") return [link, h("p", { class: "note" }, "No blob is given for it.")];
  if (schema.kind === "refused")
    return [link, h("p", { class: "problem" }, `Not a schema of Estoc Schema: ${messageOf(schema.error)}`)];
  const { length } = schema.problems;
  return [
    h("span", { class: "title" }, schema.title),
    " ",
    link,
    h(
      "p",
      { class: length === 0 ? "note" : "problem" },
      length === 0 ? "The data fits it." : `The data does not fit it: ${quantityOf(length, "problem", "problems")}.`,
    ),
    unplacedProblems.length > 0 && [
      h("p", { class: "note" }, "Not marked in the table, since none reads as a problem of one value there:"),
      unplacedProblems.map((problem) => h("p", { class: "mono problem" }, problem)),
    ],
  ];
}

// why: a bundle can leave out a blob that its reader already holds, so a blob the reading lacks is not
// shown as a fault of the file.
function unreadView(error: unknown): HTMLElement {
  return error instanceof AbsentBlob
    ? h("p", { class: "note" }, "No blob is given for ", linkView(error.link), ".")
    : h("p", { class: "problem" }, messageOf(error));
}

// why: what the page reads the object as stands above its fields and does not take their place, as the
// fields are what the blob says of itself.
function readingView(reading: Reading): HTMLElement {
  const { name } = reading.as;
  return h(
    "div",
    { class: "reading" },
    reading.kind === "read"
      ? [h("p", { class: "band" }, `Read by this page as ${name}`), reading.as.viewOf(reading.value)]
      : [h("p", { class: "band" }, `Not read by this page as ${name}`), unreadView(reading.error)],
  );
}

export function objectView(object: InspectedObject, reading?: Reading): HTMLElement {
  const table = fieldTableOf(object);
  return h(
    "section",
    { class: "card" },
    h(
      "dl",
      { class: "head" },
      h("dt", null, "Link"),
      h("dd", null, mono(object.link)),
      h("dt", null, "Size"),
      h("dd", null, sizeOf(object.blob.bytes)),
      h("dt", null, "Schema"),
      h("dd", null, schemaView(object.schema, table)),
    ),
    reading !== undefined && readingView(reading),
    fieldTableView(table, object.blob.links.slice(1)),
  );
}
