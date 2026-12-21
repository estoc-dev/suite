import type { Blob } from "@estoc/object";
import { bodyReading } from "./body-reading.tsx";
import { type BlobInspection, inspectBlob, inspectedObjectOf, isObjectInspection } from "./inspection.ts";
import { type Reading, type ReadingAs, readingOf } from "./reading.ts";
import { signatureReading } from "./signature-reading.tsx";

const readings: readonly ReadingAs<unknown>[] = [bodyReading, signatureReading];

export interface Rendering {
  readonly inspection: BlobInspection;
  readonly reading: Reading | undefined;
}

export async function readRendering(blob: Blob): Promise<Rendering> {
  const inspection = await inspectBlob(blob);
  return {
    inspection,
    reading: isObjectInspection(inspection) ? await readingOf(inspectedObjectOf(inspection), readings) : undefined,
  };
}
