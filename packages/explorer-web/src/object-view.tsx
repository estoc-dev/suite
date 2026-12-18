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
import {
  AbsentBlob,
  blobAt,
  DataObject,
  type Link,
  LinkValue,
  MisfitObject,
  type Reader,
  schemaRoot,
  typeNameOf,
  type Value,
} from "@estoc/object";
import type { JSX } from "@solidjs/web";
import { createMemo, Show } from "solid-js";
import { RenderingView, renderContextOf } from "./rendering-view.tsx";
import { quantityOf } from "./text.ts";
import { linkView, valueView } from "./value-view.tsx";

// why: a value has a line to itself here, so a string is shown with its quotes and what an array or a
// map holds is shown under it.
function heldView(value: Value, partCount: number): JSX.Element {
  if (typeof value === "string") return <span class="mono string">{JSON.stringify(value)}</span>;
  if (value instanceof LinkValue) return linkView(value.link);
  if (Array.isArray(value)) return <span class="muted">array · {quantityOf(partCount, "item", "items")}</span>;
  return valueView(value);
}

// why: the problems of an array or a map come before what it holds, so they are not read as those of its last part.
function slotView({ value, meaning, problems, parts }: Slot, key?: string): JSX.Element {
  return (
    <div class={key === undefined ? "slot" : "slot part"}>
      {(value !== undefined || problems.length === 0) && (
        <div class="line">
          {key !== undefined && <span class="mono key">{key}</span>}
          {value === undefined ? <span class="muted">left out</span> : heldView(value, parts.length)}
          {meaning !== undefined && <span class="muted"> · {meaning}</span>}
        </div>
      )}
      {problems.map((problem) => (
        <p class="problem">{problem}</p>
      ))}
      {parts.map((part) => slotView(part.slot, part.key))}
    </div>
  );
}

function typeCell({ field }: FieldRow): JSX.Element {
  return (
    <td>
      {field !== undefined && <span class="mono">{typeNameOf(field)}</span>}
      {field?.optional === true && <span class="muted"> · optional</span>}
    </td>
  );
}

function fieldTableView(table: FieldTable | undefined, dataLinks: readonly Link<unknown>[]): JSX.Element {
  if (table === undefined)
    return (
      <>
        <p class="note">The data is not read as fields.</p>
        {dataLinks.length > 0 && (
          <ul class="data-links">
            {dataLinks.map((link) => (
              <li>{linkView(link)}</li>
            ))}
          </ul>
        )}
      </>
    );
  const { rows, isTyped } = table;
  if (rows.length === 0) return <p class="note">The object has no fields.</p>;
  return (
    <table class="fields">
      <thead>
        <tr>
          <th>Field</th>
          <th>Value</th>
          {isTyped && <th>Type</th>}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr>
            <td>
              <span class="mono name">{row.name}</span>
            </td>
            <td>{slotView(row.slot)}</td>
            {isTyped && typeCell(row)}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function HeldSchemaNote(props: { reader: Reader; schema: Link<unknown> }) {
  const isGiven = createMemo(async () => (await blobAt(props.reader, props.schema)) !== undefined);
  return (
    <Show when={!isGiven()}>
      <p class="note">The runtime gives no blob for it. The page holds this schema, and checks the data by it.</p>
    </Show>
  );
}

// why: a title is the one the schema gave itself, so it is shown beside the link of the schema, which
// is what tells one schema from another of the same title.
function schemaView(inspection: ObjectInspection, reader: Reader): JSX.Element {
  if (inspection instanceof UncheckedObject) {
    const { object, schema } = inspection;
    return (
      <>
        {linkView(object.descriptor)}
        {schema instanceof AbsentBlob ? (
          <p class="note">The runtime gives no blob for it.</p>
        ) : (
          <p class="problem">Not a schema of Estoc Schema: {schema.reason}</p>
        )}
      </>
    );
  }
  const schema = schemaOf(inspection);
  return (
    <>
      <span class="title">{schema.title}</span> {linkView(schema.link)}
      {schema !== schemaRoot && <HeldSchemaNote reader={reader} schema={schema.link} />}
      {inspection instanceof MisfitObject ? (
        <p class="problem">The data does not fit it: {misfitText(inspection)}.</p>
      ) : (
        <p class="note">The data fits it.</p>
      )}
    </>
  );
}

const misfitText = ({ data, problems, reason }: MisfitObject) =>
  data === undefined ? reason : quantityOf(problems.length, "problem", "problems");

export function objectView(inspection: ObjectInspection, reader: Reader): JSX.Element {
  const object = inspectedObjectOf(inspection);
  const context = renderContextOf(reader);
  return (
    <>
      <dl class="head">
        <dt>Link</dt>
        <dd class="mono">{object.link}</dd>
        <dt>Size</dt>
        <dd>{quantityOf(object.bytes.length, "byte", "bytes")}</dd>
        <dt>Schema</dt>
        <dd>{schemaView(inspection, reader)}</dd>
      </dl>
      {inspection instanceof DataObject && <RenderingView object={inspection} context={context} />}
      {fieldTableView(fieldTableOf(inspection), object.links.slice(1))}
    </>
  );
}
