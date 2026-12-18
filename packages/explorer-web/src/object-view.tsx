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
import { AbsentBlob, type Link, LinkValue, MisfitObject, typeNameOf, type Value } from "@estoc/object";
import { Fragment, type ReactNode } from "react";
import type { Reading } from "./reading.ts";
import { messageOf, quantityOf } from "./text.ts";
import { linkView, valueView } from "./value-view.tsx";

// why: a value has a line to itself here, so a string is shown with its quotes and what an array or a
// map holds is shown under it.
function heldView(value: Value, partCount: number): ReactNode {
  if (typeof value === "string") return <span className="mono string">{JSON.stringify(value)}</span>;
  if (value instanceof LinkValue) return linkView(value.link);
  if (Array.isArray(value)) return <span className="muted">array · {quantityOf(partCount, "item", "items")}</span>;
  return valueView(value);
}

// why: the problems of an array or a map come before what it holds, so they are not read as those of its last part.
function slotView({ value, meaning, problems, parts }: Slot, key?: string): ReactNode {
  return (
    <div className={key === undefined ? "slot" : "slot part"}>
      {(value !== undefined || problems.length === 0) && (
        <div className="line">
          {key !== undefined && <span className="mono key">{key}</span>}
          {value === undefined ? <span className="muted">left out</span> : heldView(value, parts.length)}
          {meaning !== undefined && <span className="muted"> · {meaning}</span>}
        </div>
      )}
      {problems.map((problem, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a value may have one problem twice, and the problems of a slot are shown in their order and not moved.
        <p key={index} className="problem">
          {problem}
        </p>
      ))}
      {parts.map((part) => (
        <Fragment key={part.key}>{slotView(part.slot, part.key)}</Fragment>
      ))}
    </div>
  );
}

function typeCell({ field }: FieldRow): ReactNode {
  return (
    <td>
      {field !== undefined && <span className="mono">{typeNameOf(field)}</span>}
      {field?.optional === true && <span className="muted"> · optional</span>}
    </td>
  );
}

function fieldTableView(table: FieldTable | undefined, dataLinks: readonly Link<unknown>[]): ReactNode {
  if (table === undefined)
    return (
      <>
        <p className="note">The data is not read as fields.</p>
        {dataLinks.length > 0 && (
          <ul className="data-links">
            {dataLinks.map((link, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: data may link to a blob twice, and its links are shown in their order and not moved.
              <li key={index}>{linkView(link)}</li>
            ))}
          </ul>
        )}
      </>
    );
  const { rows, isTyped } = table;
  if (rows.length === 0) return <p className="note">The object has no fields.</p>;
  return (
    <table className="fields">
      <thead>
        <tr>
          <th>Field</th>
          <th>Value</th>
          {isTyped && <th>Type</th>}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.name}>
            <td>
              <span className="mono name">{row.name}</span>
            </td>
            <td>{slotView(row.slot)}</td>
            {isTyped && typeCell(row)}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// why: a title is the one the schema gave itself, so it is shown beside the link of the schema, which
// is what tells one schema from another of the same title.
function schemaView(inspection: ObjectInspection): ReactNode {
  if (inspection instanceof UncheckedObject) {
    const { object, schema } = inspection;
    return (
      <>
        {linkView(object.descriptor)}
        {schema instanceof AbsentBlob ? (
          <p className="note">The runtime gives no blob for it.</p>
        ) : (
          <p className="problem">Not a schema of Estoc Schema: {schema.reason}</p>
        )}
      </>
    );
  }
  const { title, link } = schemaOf(inspection);
  return (
    <>
      <span className="title">{title}</span> {linkView(link)}
      {inspection instanceof MisfitObject ? (
        <p className="problem">The data does not fit it: {misfitText(inspection)}.</p>
      ) : (
        <p className="note">The data fits it.</p>
      )}
    </>
  );
}

const misfitText = ({ data, problems, reason }: MisfitObject) =>
  data === undefined ? reason : quantityOf(problems.length, "problem", "problems");

// why: what the page reads the object as stands above its fields and does not take their place, as the
// fields are what the blob says of itself.
function readingView(reading: Reading): ReactNode {
  return (
    <div className="reading">
      {reading.kind === "read" ? (
        <>
          <p className="band">Read by this page as {reading.as.name}</p>
          {reading.as.viewOf(reading.value)}
        </>
      ) : (
        <>
          <p className="band">Not read by this page as {reading.as.name}</p>
          <p className="problem">{messageOf(reading.error)}</p>
        </>
      )}
    </div>
  );
}

export function objectView(inspection: ObjectInspection, reading: Reading | undefined): ReactNode {
  const object = inspectedObjectOf(inspection);
  return (
    <>
      <dl className="head">
        <dt>Link</dt>
        <dd className="mono">{object.link}</dd>
        <dt>Size</dt>
        <dd>{quantityOf(object.bytes.length, "byte", "bytes")}</dd>
        <dt>Schema</dt>
        <dd>{schemaView(inspection)}</dd>
      </dl>
      {reading !== undefined && readingView(reading)}
      {fieldTableView(fieldTableOf(inspection), object.links.slice(1))}
    </>
  );
}
