import { type Link, MisfitObject, Reference, typeNameOf, type Value } from "@estoc/object";
import { BlobHeadView } from "./blob-head-view.tsx";
import { type FieldRow, type FieldTable, fieldTableOf, type Slot } from "./field-table.ts";
import { inspectedObjectOf, type ObjectInspection, schemaOf, UncheckedObject } from "./inspection.ts";
import { LinkView } from "./link-view.tsx";
import type { Reading } from "./reading.ts";
import { ReadingView } from "./reading-view.tsx";
import { SchemaView } from "./schema-view.tsx";
import { quantityOf } from "./text.ts";
import { ValueView } from "./value-view.tsx";

// why: a value has a line to itself here, so a string is shown with its quotes and what an array or a
// map holds is shown under it.
function HeldValueView({ value, partCount }: { value: Value; partCount: number }) {
  if (typeof value === "string") return <span className="mono string">{JSON.stringify(value)}</span>;
  if (value instanceof Reference) return <LinkView link={value.link} />;
  if (Array.isArray(value)) return <span className="muted">array · {quantityOf(partCount, "item", "items")}</span>;
  return <ValueView value={value} />;
}

// why: the problems of an array or a map come before what it holds, so they are not read as those of its last part.
function SlotView({ slot: { value, meaning, problems, parts }, partKey }: { slot: Slot; partKey?: string }) {
  return (
    <div className={partKey === undefined ? "slot" : "slot part"}>
      {(value !== undefined || problems.length === 0) && (
        <div className="line">
          {partKey !== undefined && <span className="mono key">{partKey}</span>}
          {value === undefined ? (
            <span className="muted">left out</span>
          ) : (
            <HeldValueView value={value} partCount={parts.length} />
          )}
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
        <SlotView key={part.key} slot={part.slot} partKey={part.key} />
      ))}
    </div>
  );
}

function FieldRowView({ row: { name, field, slot }, isTyped }: { row: FieldRow; isTyped: boolean }) {
  return (
    <tr>
      <td>
        <span className="mono name">{name}</span>
      </td>
      <td>
        <SlotView slot={slot} />
      </td>
      {isTyped && (
        <td>
          {field !== undefined && <span className="mono">{typeNameOf(field)}</span>}
          {field?.optional === true && <span className="muted"> · optional</span>}
        </td>
      )}
    </tr>
  );
}

function FieldTableView({ table: { rows, isTyped } }: { table: FieldTable }) {
  if (rows.length === 0) return <p className="note">The object has no fields.</p>;
  return (
    <div className="fields">
      <table>
        <thead>
          <tr>
            <th>Field</th>
            <th>Value</th>
            {isTyped && <th>Type</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <FieldRowView key={row.name} row={row} isTyped={isTyped} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function DataLinksView({ links }: { links: readonly Link<unknown>[] }) {
  return (
    <>
      <p className="note">The data is not read as fields.</p>
      {links.length > 0 && (
        <ul className="data-links">
          {links.map((link, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: data may link to a blob twice, and its links are shown in their order and not moved.
            <li key={index}>
              <LinkView link={link} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

const misfitText = ({ data, problems, reason }: MisfitObject) =>
  data === undefined ? reason : quantityOf(problems.length, "problem", "problems");

function SchemaCheckView({ inspection }: { inspection: ObjectInspection }) {
  if (inspection instanceof UncheckedObject)
    return (
      <>
        <LinkView link={inspection.object.type} />
        <p className="problem">Not a schema of Estoc Schema: {inspection.schema.reason}</p>
      </>
    );
  return (
    <>
      <SchemaView schema={schemaOf(inspection)} />
      {inspection instanceof MisfitObject ? (
        <p className="problem">The data does not fit it: {misfitText(inspection)}.</p>
      ) : (
        <p className="note">The data fits it.</p>
      )}
    </>
  );
}

export function ObjectView({ inspection, reading }: { inspection: ObjectInspection; reading: Reading | undefined }) {
  const object = inspectedObjectOf(inspection);
  const table = fieldTableOf(inspection);
  return (
    <>
      <BlobHeadView blob={object}>
        <dt>Schema</dt>
        <dd>
          <SchemaCheckView inspection={inspection} />
        </dd>
      </BlobHeadView>
      {/* why: what the page reads the object as stands above its fields and does not take their place, as the
      fields are what the blob says of itself. */}
      {/* why: keyed by the object, so another object shown in the same place is viewed anew, where the view
      made for the one before would be kept. */}
      {reading !== undefined && <ReadingView key={object.link} reading={reading} />}
      {table === undefined ? <DataLinksView links={object.links.slice(1)} /> : <FieldTableView table={table} />}
    </>
  );
}
