import { Caller, type Channel, type ChannelService } from "@estoc/channel";
import { sealChallenge } from "@estoc/mailbox";
import type { UnixMilliseconds } from "@estoc/schema";
import type { Mailboxes, OpenMailbox } from "./mailboxes.ts";
import { proveMailboxKeyCall, takeCiphertextCall } from "./pickup-calls.ts";
import { computeCiphertextLink } from "./schemas.ts";

class Pickup {
  readonly mailbox: OpenMailbox;
  readonly #caller: Caller;
  #wakeup = Promise.withResolvers<void>();

  constructor(mailbox: OpenMailbox, channel: Channel) {
    this.mailbox = mailbox;
    this.#caller = new Caller(channel);
  }

  tellOfArrival(): void {
    this.#wakeup.resolve();
  }

  async isProvenAt(origin: string): Promise<boolean> {
    const { challenge, isAnsweredBy } = await sealChallenge(this.mailbox.key, origin);
    const { result } = await this.#caller.call(proveMailboxKeyCall, () => ({ challenge }));
    return isAnsweredBy(result.nonce);
  }

  /**
   * - why: one ciphertext is handed over at a time, and dropped at the reply to it, so what the receiver took
   *   and what the carrier dropped are the same.
   * - why: the close wakes what an arrival wakes, rather than be raced against it after each round, as each
   *   race would leave one more reaction on the promise of the close for as long as the channel is open.
   */
  async handOverUntilClosed(mailboxes: Mailboxes, now: () => Promise<UnixMilliseconds>): Promise<void> {
    const { sendId, terms } = this.mailbox;
    let isClosed = false;
    void this.#caller.isToldOfClose.then(() => {
      isClosed = true;
      this.#wakeup.resolve();
    });
    while (!isClosed) {
      this.#wakeup = Promise.withResolvers();
      for await (const ciphertext of mailboxes.queue(sendId, (await now()) - terms.retentionMilliseconds)) {
        await this.#caller.call(takeCiphertextCall, () => ({ ciphertext }));
        await mailboxes.drop(sendId, [computeCiphertextLink(ciphertext)]);
      }
      await this.#wakeup.promise;
    }
  }
}

/**
 * must: one carrier takes the posts to a mailbox and serves the channels that pick up there, as each
 * carrier calls only the channels that it serves itself.
 */
export class Pickups {
  readonly #origin: string;
  readonly #mailboxes: Mailboxes;
  readonly #now: () => Promise<UnixMilliseconds>;
  readonly #provenPickups = new Set<Pickup>();

  constructor(origin: string, mailboxes: Mailboxes, now: () => Promise<UnixMilliseconds>) {
    this.#origin = origin;
    this.#mailboxes = mailboxes;
    this.#now = now;
  }

  serviceOf(mailbox: OpenMailbox): ChannelService {
    return async (channel) => {
      const pickup = new Pickup(mailbox, channel);
      try {
        if (!(await pickup.isProvenAt(this.#origin))) return;
        this.#provenPickups.add(pickup);
        await pickup.handOverUntilClosed(this.#mailboxes, this.#now);
      } catch {
        // why: a service's promise does not reject, and a failure leaves nothing to undo: what was not dropped
        // waits for a channel that the receiver opens after.
      } finally {
        this.#provenPickups.delete(pickup);
      }
    };
  }

  tellOfArrivalAt(sendId: string): void {
    for (const pickup of this.#provenPickups) if (pickup.mailbox.sendId === sendId) pickup.tellOfArrival();
  }
}
