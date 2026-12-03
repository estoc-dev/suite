import type { EncodedObject, Link } from "@estoc/object";
import type { MailboxData } from "./schema.ts";

/**
 * - why: the transport's receiving side makes it, bound to a mailbox and whatever it takes to
 *   receive there, so a `Transport` stays the sending half alone.
 * - must: the receiving side makes one only for a mailbox whose key its queue was opened for, since
 *   an inbox is done with whatever does not open with its key.
 */
export interface Pickup {
  readonly mailbox: Link<EncodedObject<MailboxData>>;
  /**
   * - must: an implementation ends once `signal` aborts, and, unless the transport waits for more to
   *   come, once nothing more waits.
   * - must: handing an arrival out takes nothing from what waits, so one that the receiver fails to
   *   keep comes again, on a later call or later in the same one, while no one dropped it and the
   *   transport still keeps it.
   * - must: whoever takes the arrivals drops each one or stops, since an implementation may hand out
   *   what was not dropped again and again in one call.
   */
  arrivals(signal?: AbortSignal): AsyncIterable<Arrival>;
}

export interface Arrival {
  readonly ciphertext: Uint8Array;
  drop(): Promise<void>;
}
