import { inspectedObjectOf, inspectLink, isObjectInspection, type LinkInspection } from "@estoc/inspector";
import type { Link, Reader } from "@estoc/object";
import { bodyReading } from "./body-reading.tsx";
import { type Reading, type ReadingAs, readingOf } from "./reading.ts";
import { signatureReading } from "./signature-reading.tsx";

const readings: readonly ReadingAs<unknown>[] = [bodyReading, signatureReading];

export interface BlobPage {
  readonly inspection: LinkInspection;
  readonly reading: Reading | undefined;
}

export async function readBlobPage(reader: Reader, link: Link<unknown>): Promise<BlobPage> {
  const inspection = await inspectLink(link, reader);
  return {
    inspection,
    reading: isObjectInspection(inspection)
      ? await readingOf(inspectedObjectOf(inspection), reader, readings)
      : undefined,
  };
}
