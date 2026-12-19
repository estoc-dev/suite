import type { Implementations, Reader, TaggedObject } from "@estoc/object";
import type { Child } from "./dom.ts";
import type { DrawnFrames } from "./drawn-frames.ts";
import type { LinkView } from "./link-view.ts";

export interface ReadingViews {
  readonly linkView: LinkView;
  readonly frames: DrawnFrames;
}

export interface ValueView {
  readonly view: Child;
  /**
   * why: a value that the page leaves to a frame is read as the frame shows it, after the view is drawn. A
   * value that the page reads itself has no reading left by then.
   */
  readonly isRead?: Promise<void>;
}

export interface ReadingAs<T> {
  readonly name: string;
  readonly implementations: Implementations<unknown>;
  read(object: TaggedObject, reader: Reader): Promise<T>;
  viewOf(value: T, views: ReadingViews): ValueView;
}

export type Reading<T = unknown> =
  | { readonly kind: "read"; readonly as: ReadingAs<T>; readonly value: T }
  | { readonly kind: "unread"; readonly as: ReadingAs<T>; readonly error: unknown };

/**
 * why: a bundle can leave out the blob of a schema, so an object is told apart by the schemas the page holds
 * and not by the one the reader gives.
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
