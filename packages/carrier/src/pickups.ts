import { Caller, type Channel, type ChannelService } from "@estoc/channel";
import { MailboxPublicKey } from "@estoc/mailbox";
import type { UnixMilliseconds } from "@estoc/schema";
import { hex } from "@scure/base";
import type { Mailboxes, OpenMailbox } from "./mailboxes.ts";
import { proveMailboxKeyCall, takeCiphertextCall } from "./pickup-calls.ts";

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

  async verifyMailboxKey(origin: string): Promise<boolean> {
    const key = await MailboxPublicKey.decode(hex.decode(this.mailbox.hexKey));
    const { challenge, isAnsweredBy } = await key.sealChallenge(origin);
    const { result } = await this.#caller.call(proveMailboxKeyCall, () => ({ challenge }));
    return isAnsweredBy(result.nonce);
  }

  /**
   * why: the close wakes what an arrival wakes, rather than be raced against it after each round, as each
   * race would leave one more reaction on the promise of the close for as long as the channel is open.
   */
  async handOverUntilClosed(mailboxes: Mailboxes, now: () => UnixMilliseconds): Promise<void> {
    const { hexKey, terms } = this.mailbox;
    let isClosed = false;
    void this.#caller.isToldOfClose.then(() => {
      isClosed = true;
      this.#wakeup.resolve();
    });
    while (!isClosed) {
      this.#wakeup = Promise.withResolvers();
      const [earliest] = await mailboxes.waitingCiphertexts(hexKey, now() - terms.retentionMilliseconds);
      if (earliest === undefined) {
        await this.#wakeup.promise;
        continue;
      }
      const { ciphertext } = earliest;
      await this.#caller.call(takeCiphertextCall, () => ({ ciphertext }));
      await earliest.drop();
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
  readonly #now: () => UnixMilliseconds;
  readonly #provenPickups = new Set<Pickup>();

  constructor(origin: string, mailboxes: Mailboxes, now: () => UnixMilliseconds) {
    this.#origin = origin;
    this.#mailboxes = mailboxes;
    this.#now = now;
  }

  serviceOf(mailbox: OpenMailbox): ChannelService {
    return async (channel) => {
      const pickup = new Pickup(mailbox, channel);
      try {
        if (!(await pickup.verifyMailboxKey(this.#origin))) return;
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

  tellOfArrivalAt(hexKey: string): void {
    for (const pickup of this.#provenPickups) if (pickup.mailbox.hexKey === hexKey) pickup.tellOfArrival();
  }
}
