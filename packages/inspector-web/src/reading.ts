import { DataObject, type Implementations, type Reader, type TaggedObject } from "@estoc/object";
import type { Child } from "./dom.ts";
import type { LinkView } from "./link-view.ts";

export interface ReadingAs<T> {
  readonly name: string;
  readonly implementations: Implementations<T>;
  viewOf(value: T, linkView: LinkView): Child;
}

export type Reading<T = unknown> =
  | { readonly kind: "read"; readonly as: ReadingAs<T>; readonly value: T }
  | { readonly kind: "unread"; readonly as: ReadingAs<T>; readonly error: unknown };

/** why: the object is decoded with the schema the page holds, so it is read whether or not the reader gives it. */
export async function readingOf(
  object: TaggedObject,
  reader: Reader,
  readings: readonly ReadingAs<unknown>[],
): Promise<Reading | undefined> {
  for (const as of readings) {
    const implementation = as.implementations.implementationOf(object.descriptor);
    if (implementation === undefined) continue;
    try {
      const value = await implementation.read(new DataObject(object, implementation.schema), reader);
      return { kind: "read", as, value };
    } catch (error) {
      return { kind: "unread", as, error };
    }
  }
  return undefined;
}
