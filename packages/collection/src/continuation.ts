import type { Blob, Link } from "@estoc/object";
import type { Closed } from "./closed.ts";
import type { Collection } from "./collection.ts";

/**
 * - must: the heads of an implementation come one after another, each holding every root of the one before it, and
 *   a call is given the one that is the head at some time during the call.
 * - must: a caller takes the head given as no earlier than the one named only where this continuation gave it the
 *   one named before the call, since a name tells neither which continuation was at a collection nor when.
 */
export interface Continuation<C extends Closed<Collection<Blob>>> {
  readHead(): Promise<C>;
  readHeadOtherThan(name: Link<unknown>, signal: AbortSignal): Promise<C>;
}
