import type { Inspection } from "@estoc/inspector";
import { type Bytes, EncodedObject, type Implementations, type Link, type Reader, type Schema } from "@estoc/object";
import type { Child } from "./dom.ts";

export interface ReadingAs<T> {
  readonly name: string;
  readonly implementations: Implementations<T>;
  viewOf(value: T): Child;
}

export type Reading<T = unknown> =
  | { readonly kind: "read"; readonly as: ReadingAs<T>; readonly value: T }
  | { readonly kind: "unread"; readonly as: ReadingAs<T>; readonly error: unknown };

/** why: the object is decoded with the schema the page holds, so it is read whether or not the reader gives it. */
export async function readingOf(
  inspection: Inspection,
  reader: Reader,
  readings: readonly ReadingAs<unknown>[],
): Promise<Reading | undefined> {
  if (inspection.kind !== "object") return undefined;
  for (const as of readings) {
    const implementation = as.implementations.implementationOf(inspection.schema.link as Link<Schema>);
    if (implementation === undefined) continue;
    try {
      const object = new EncodedObject(inspection.blob as Bytes<never>, implementation.schema);
      return { kind: "read", as, value: await implementation.read(object, reader) };
    } catch (error) {
      return { kind: "unread", as, error };
    }
  }
  return undefined;
}
