import type { Implementations, Reader, TaggedObject } from "@estoc/object";
import type { ReactNode } from "react";

export interface ValueView {
  readonly view: ReactNode;
  /**
   * why: a value that the page leaves to a frame is read as the frame shows it, after the view is committed. A
   * value that the page reads itself has no reading left by then.
   */
  readonly isRead?: Promise<void>;
}

export interface ReadingAs<T> {
  readonly name: string;
  readonly implementations: Implementations<unknown>;
  read(object: TaggedObject, reader: Reader): Promise<T>;
  viewOf(value: T): ValueView;
}

export type Reading<T = unknown> =
  | { readonly kind: "read"; readonly as: ReadingAs<T>; readonly value: T }
  | { readonly kind: "unread"; readonly as: ReadingAs<T>; readonly error: unknown };

/**
 * why: a reading is picked by the descriptor of the object against the schemas the page holds, as the reader need
 * not hold the schema blob.
 */
export async function readingOf(
  object: TaggedObject,
  reader: Reader,
  readings: readonly ReadingAs<unknown>[],
): Promise<Reading | undefined> {
  const as = readings.find(({ implementations }) => implementations.implementationOf(object.descriptor) !== undefined);
  if (as === undefined) return undefined;
  try {
    return { kind: "read", as, value: await as.read(object, reader) };
  } catch (error) {
    return { kind: "unread", as, error };
  }
}
