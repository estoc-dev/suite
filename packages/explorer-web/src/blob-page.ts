import { type BlobInspection, inspectBlob, inspectedObjectOf, isObjectInspection } from "@estoc/inspector";
import type { Blob } from "@estoc/object";
import { bodyReading } from "./body-reading.tsx";
import { type Reading, type ReadingAs, readingOf } from "./reading.ts";
import { signatureReading } from "./signature-reading.tsx";

const readings: readonly ReadingAs<unknown>[] = [bodyReading, signatureReading];

export interface BlobPage {
  readonly inspection: BlobInspection;
  readonly reading: Reading | undefined;
}

export async function readBlobPage(blob: Blob): Promise<BlobPage> {
  const inspection = await inspectBlob(blob);
  return {
    inspection,
    reading: isObjectInspection(inspection) ? await readingOf(inspectedObjectOf(inspection), readings) : undefined,
  };
}
