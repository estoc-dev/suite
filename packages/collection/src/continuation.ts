import type { Blob, Link } from "@estoc/object";
import type { Closed } from "./closed.ts";
import type { Collection } from "./collection.ts";

/**
 * must: an implementation gives as a head a collection that holds each root of the heads it gave before, so a head
 * that is not the one named is no earlier than it.
 */
export interface Continuation<C extends Closed<Collection<Blob>>> {
  readHead(): Promise<C>;
  readHeadOtherThan(name: Link<unknown>, signal: AbortSignal): Promise<C>;
}
