import type { Link } from "@estoc/object";
import type { UnixMilliseconds } from "@estoc/schema";
import { computeCiphertextLink, type MailboxTerms } from "./schemas.ts";

export interface OpenMailbox {
  readonly hexKey: string;
  readonly terms: MailboxTerms;
}

export interface WaitingCiphertext {
  readonly ciphertext: Uint8Array;
  /**
   * why: drops these bytes wherever they wait at the mailbox, and not the one time they were put, as a
   * reply to them says that the receiver is done with them, however often they came to wait.
   */
  drop(): Promise<void>;
}

/**
 * - why: the carrier gives `at` and `since` rather than an implementation reading a clock, since
 *   when the carrier receives the ciphertexts, and which of them still count, is the carrier's to say.
 * - must: an implementation counts what was received before `since` as no longer waiting.
 */
export interface Mailboxes {
  /**
   * must: an implementation keeps `mailbox` unless one is kept for its key in one step, so that of two
   * opened at once only one is kept.
   */
  open(mailbox: OpenMailbox): Promise<void>;
  mailboxWithKey(hexKey: string): Promise<OpenMailbox | undefined>;
  /**
   * - must: an implementation keeps `ciphertext` waiting at the mailbox of `hexKey` unless the bytes that
   *   wait there and it would come to more than `quotaBytes`, in one step.
   * - must: a ciphertext that waits already waits once, and `put` gives true for it.
   */
  put(
    hexKey: string,
    ciphertext: Uint8Array,
    limits: { readonly at: UnixMilliseconds; readonly since: UnixMilliseconds; readonly quotaBytes: number },
  ): Promise<boolean>;
  /** must: an implementation gives what waits the earliest put first. */
  waitingCiphertexts(hexKey: string, since: UnixMilliseconds): Promise<readonly WaitingCiphertext[]>;
}

type HeldMessage = { readonly ciphertext: Uint8Array; readonly at: UnixMilliseconds };
type MessageQueue = Map<Link<Uint8Array>, HeldMessage>;

export class MemoryMailboxes implements Mailboxes {
  readonly #entries = new Map<string, { readonly mailbox: OpenMailbox; readonly queue: MessageQueue }>();

  async open(mailbox: OpenMailbox): Promise<void> {
    if (!this.#entries.has(mailbox.hexKey)) this.#entries.set(mailbox.hexKey, { mailbox, queue: new Map() });
  }

  async mailboxWithKey(hexKey: string): Promise<OpenMailbox | undefined> {
    return this.#entries.get(hexKey)?.mailbox;
  }

  async put(
    hexKey: string,
    ciphertext: Uint8Array,
    {
      at,
      since,
      quotaBytes,
    }: { readonly at: UnixMilliseconds; readonly since: UnixMilliseconds; readonly quotaBytes: number },
  ): Promise<boolean> {
    const queue = this.#removeExpired(hexKey, since);
    const link = computeCiphertextLink(ciphertext);
    if (queue.has(link)) return true;
    let bytes = ciphertext.length;
    for (const held of queue.values()) bytes += held.ciphertext.length;
    if (bytes > quotaBytes) return false;
    queue.set(link, { ciphertext, at });
    return true;
  }

  async waitingCiphertexts(hexKey: string, since: UnixMilliseconds): Promise<readonly WaitingCiphertext[]> {
    const queue = this.#removeExpired(hexKey, since);
    return [...queue].map(([link, { ciphertext }]) => ({ ciphertext, drop: async () => void queue.delete(link) }));
  }

  #removeExpired(hexKey: string, since: UnixMilliseconds): MessageQueue {
    const queue = this.#entries.get(hexKey)?.queue;
    if (queue === undefined) throw new Error(`no mailbox is opened for the key ${hexKey}`);
    for (const [link, { at }] of queue) if (at < since) queue.delete(link);
    return queue;
  }
}
