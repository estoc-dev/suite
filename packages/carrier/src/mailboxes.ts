import type { Link } from "@estoc/object";
import type { UnixMilliseconds } from "@estoc/schema";
import { computeCiphertextLink, type MailboxTerms } from "./schemas.ts";

export interface OpenMailbox {
  readonly request: Link<unknown>;
  readonly acknowledgement: Link<unknown>;
  readonly key: Uint8Array;
  readonly sendId: string;
  readonly pickupId: string;
  readonly terms: MailboxTerms;
}

export interface WaitingCiphertext {
  readonly ciphertext: Uint8Array;
  /**
   * why: drops these bytes wherever they wait at the mailbox, and not the one time they were put, as a
   * reply to them says that the receiver holds them, however often they came to wait.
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
   * must: an implementation keeps `mailbox` unless one is kept for its request in one step, so that of
   * two requests at once only one is kept.
   */
  open(mailbox: OpenMailbox): Promise<OpenMailbox>;
  mailboxOpenedBy(request: Link<unknown>): Promise<OpenMailbox | undefined>;
  mailboxNamed(id: string): Promise<OpenMailbox | undefined>;
  /**
   * - must: an implementation keeps `ciphertext` waiting at the mailbox `sendId` unless the bytes that
   *   wait there and it would come to more than `quotaBytes`, in one step.
   * - must: a ciphertext that waits already waits once, and `put` gives true for it.
   */
  put(
    sendId: string,
    ciphertext: Uint8Array,
    limits: { readonly at: UnixMilliseconds; readonly since: UnixMilliseconds; readonly quotaBytes: number },
  ): Promise<boolean>;
  /** must: an implementation gives what waits the earliest put first. */
  waitingCiphertexts(sendId: string, since: UnixMilliseconds): Promise<readonly WaitingCiphertext[]>;
}

type HeldMessage = { readonly ciphertext: Uint8Array; readonly at: UnixMilliseconds };

export class MemoryMailboxes implements Mailboxes {
  readonly #byRequest = new Map<Link<unknown>, OpenMailbox>();
  readonly #byId = new Map<string, OpenMailbox>();
  readonly #queues = new Map<string, Map<Link<Uint8Array>, HeldMessage>>();

  async open(mailbox: OpenMailbox): Promise<OpenMailbox> {
    const existingMailbox = this.#byRequest.get(mailbox.request);
    if (existingMailbox !== undefined) return existingMailbox;
    this.#byRequest.set(mailbox.request, mailbox);
    this.#byId.set(mailbox.sendId, mailbox).set(mailbox.pickupId, mailbox);
    this.#queues.set(mailbox.sendId, new Map());
    return mailbox;
  }

  async mailboxOpenedBy(request: Link<unknown>): Promise<OpenMailbox | undefined> {
    return this.#byRequest.get(request);
  }

  async mailboxNamed(id: string): Promise<OpenMailbox | undefined> {
    return this.#byId.get(id);
  }

  async put(
    sendId: string,
    ciphertext: Uint8Array,
    {
      at,
      since,
      quotaBytes,
    }: { readonly at: UnixMilliseconds; readonly since: UnixMilliseconds; readonly quotaBytes: number },
  ): Promise<boolean> {
    const queue = this.#removeExpired(sendId, since);
    const link = computeCiphertextLink(ciphertext);
    if (queue.has(link)) return true;
    let bytes = ciphertext.length;
    for (const held of queue.values()) bytes += held.ciphertext.length;
    if (bytes > quotaBytes) return false;
    queue.set(link, { ciphertext, at });
    return true;
  }

  async waitingCiphertexts(sendId: string, since: UnixMilliseconds): Promise<readonly WaitingCiphertext[]> {
    const queue = this.#removeExpired(sendId, since);
    return [...queue].map(([link, { ciphertext }]) => ({ ciphertext, drop: async () => void queue.delete(link) }));
  }

  #removeExpired(sendId: string, since: UnixMilliseconds): Map<Link<Uint8Array>, HeldMessage> {
    const queue = this.#queues.get(sendId);
    if (queue === undefined) throw new Error(`no mailbox is opened at ${sendId}`);
    for (const [link, { at }] of queue) if (at < since) queue.delete(link);
    return queue;
  }
}
