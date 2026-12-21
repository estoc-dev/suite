import {
  type BlobInspection,
  isObjectInspection,
  LinkView,
  quantityOf,
  SchemaView,
  schemaOf,
  UncheckedObject,
} from "@estoc/inspector";
import { type Link, MalformedObject, MisfitObject } from "@estoc/object";
import type { ListedBlob } from "./blob-list.ts";

function SummaryView({ inspection }: { inspection: BlobInspection }) {
  if (inspection instanceof MalformedObject) return <span className="muted">malformed object</span>;
  if (!isObjectInspection(inspection)) return <span className="muted">bytes</span>;
  if (inspection instanceof UncheckedObject)
    return (
      <>
        <span className="muted">object written to </span>
        <LinkView link={inspection.object.type} />
        <span className="muted">, which is not a schema of Estoc Schema</span>
      </>
    );
  return (
    <>
      <SchemaView schema={schemaOf(inspection)} />
      {inspection instanceof MisfitObject && <span className="muted">, which its data does not fit</span>}
    </>
  );
}

function ListedBlobView({ listedBlob, isShown }: { listedBlob: ListedBlob; isShown: boolean }) {
  const { blob, inspection, isRoot } = listedBlob;
  return (
    <li aria-current={isShown || undefined}>
      <div className="line">
        <LinkView link={blob.link} />
        {isRoot && <span className="mark">root</span>}
        {isShown && <span className="mark">shown</span>}
      </div>
      <div className="line">
        <span>
          <SummaryView inspection={inspection} />
        </span>
        <span className="muted size">{quantityOf(blob.bytes.length, "byte", "bytes")}</span>
      </div>
    </li>
  );
}

export function BlobListView({ blobs, shownLink }: { blobs: readonly ListedBlob[]; shownLink: Link<unknown> }) {
  return (
    <section className="card">
      <ul className="blobs">
        {blobs.map((listedBlob) => (
          <ListedBlobView
            key={listedBlob.blob.link}
            listedBlob={listedBlob}
            isShown={listedBlob.blob.link === shownLink}
          />
        ))}
      </ul>
    </section>
  );
}
