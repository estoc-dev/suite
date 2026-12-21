import type { Implementations, TaggedObject } from "@estoc/object";
import type { ReactNode } from "react";

export interface ReadingAs<T> {
  readonly name: string;
  readonly implementations: Implementations<unknown>;
  read(object: TaggedObject): Promise<T>;
  /**
   * why: a value that the page leaves to a frame is read as the frame shows it, after the view is committed, and
   * `isRead` tells of that. A value that the page reads itself has no reading left by then.
   */
  viewOf(value: T): { readonly view: ReactNode; readonly isRead?: Promise<void> };
}

export type Reading<T = unknown> =
  | { readonly kind: "read"; readonly as: ReadingAs<T>; readonly value: T }
  | { readonly kind: "unread"; readonly as: ReadingAs<T>; readonly error: unknown };

export async function readingOf(
  object: TaggedObject,
  readings: readonly ReadingAs<unknown>[],
): Promise<Reading | undefined> {
  const as = readings.find(({ implementations }) => implementations.implementationOf(object.type) !== undefined);
  if (as === undefined) return undefined;
  try {
    return { kind: "read", as, value: await as.read(object) };
  } catch (error) {
    return { kind: "unread", as, error };
  }
}
