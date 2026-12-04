import { Caller, type Channel, type ChannelService } from "@estoc/channel";
import { arrivalCall } from "./pickup-calls.ts";

class ArrivalCaller {
  readonly sendId: string;
  readonly #caller: Caller;
  #arrivalSinceCall = Promise.withResolvers<void>();

  constructor(sendId: string, channel: Channel) {
    this.sendId = sendId;
    this.#caller = new Caller(channel);
  }

  tellOfArrival(): void {
    this.#arrivalSinceCall.resolve();
  }

  /**
   * - why: a channel is called as it opens as well, so that what waits by then is not left untold.
   * - why: a call is made once the one before was replied to, and not at each arrival, so whoever answers
   *   can pick up before it replies, and is called once more for what arrived meanwhile.
   */
  async callUntilClosed(): Promise<void> {
    const close = this.#caller.isToldOfClose.then(() => "closed" as const);
    do {
      this.#arrivalSinceCall = Promise.withResolvers();
      // why: a call fails where the receiver refuses it or its channel closed, and neither leaves the
      // service anything to do.
      await this.#caller.call(arrivalCall, {}).catch(() => {});
    } while ((await Promise.race([close, this.#arrivalSinceCall.promise])) !== "closed");
  }
}

/**
 * must: one service takes the posts to a mailbox and serves the channels of its arrivals, as each
 * service calls only the channels that it serves itself.
 */
export class ArrivalCallers {
  readonly #callers = new Set<ArrivalCaller>();

  serviceAt(sendId: string): ChannelService {
    return async (channel) => {
      const caller = new ArrivalCaller(sendId, channel);
      this.#callers.add(caller);
      await caller.callUntilClosed();
      this.#callers.delete(caller);
    };
  }

  tellOfArrivalAt(sendId: string): void {
    for (const caller of this.#callers) if (caller.sendId === sendId) caller.tellOfArrival();
  }
}
