import { type Blob, MalformedObject } from "@estoc/object";
import { bytesToHex } from "@noble/hashes/utils.js";
import { BlobHeadView } from "./blob-head-view.tsx";
import { isObjectInspection } from "./inspection.ts";
import { ObjectView } from "./object-view.tsx";
import type { Rendering } from "./rendering.ts";
import { textOf } from "./text.ts";

function BytesView({ inspection }: { inspection: Blob | MalformedObject }) {
  const isMalformed = inspection instanceof MalformedObject;
  const blob = isMalformed ? inspection.blob : inspection;
  const text = textOf(blob.bytes);
  return (
    <>
      <BlobHeadView blob={blob} />
      {isMalformed ? (
        <p className="problem">Starts as an object of the Estoc Object Format, and is not one: {inspection.reason}.</p>
      ) : (
        <p className="note">Not an object of the Estoc Object Format: bytes, which link to nothing.</p>
      )}
      {blob.bytes.length > 0 &&
        (text === undefined ? (
          <p className="mono bytes dump">{bytesToHex(blob.bytes)}</p>
        ) : (
          <p className="mono string dump">{text}</p>
        ))}
    </>
  );
}

export function RenderingView({ rendering: { inspection, reading } }: { rendering: Rendering }) {
  return isObjectInspection(inspection) ? (
    <ObjectView inspection={inspection} reading={reading} />
  ) : (
    <BytesView inspection={inspection} />
  );
}
