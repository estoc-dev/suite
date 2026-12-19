import type { Implementations, Reader, TaggedObject } from "@estoc/object";
import type { Child } from "./dom.ts";
import type { DrawnFrames } from "./drawn-frames.ts";
import type { LinkView } from "./link-view.ts";

export interface ReadingViews {
  readonly linkView: LinkView;
  readonly frames: DrawnFrames;
  showUnread(error: unknown): void;
}

export interface ReadingAs<T> {
  readonly name: string;
  readonly implementations: Implementations<unknown>;
  read(object: TaggedObject, reader: Reader): Promise<T>;
  viewOf(value: T, views: ReadingViews): Child;
}

export type Reading<T = unknown> =
  | { readonly kind: "read"; readonly as: ReadingAs<T>; readonly value: T }
  | { readonly kind: "unread"; readonly as: ReadingAs<T>; readonly error: unknown };

/** why: an object is told apart by the schema the page holds, so it is read whether or not the reader gives it. */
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
