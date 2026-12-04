import { Caller, type ChannelService } from "@estoc/channel";
import { arrivalCall } from "./pickup-calls.ts";

// why: a call fails where the receiver refuses it or its channel closed, and neither leaves the service
// anything to do.
function tellOfArrival(caller: Caller): void {
  caller.call(arrivalCall, {}).catch(() => {});
}

/**
 * must: one service takes the posts to a mailbox and serves the channels of its arrivals, as each
 * service calls only the channels that it serves itself.
 */
export class ArrivalCallers {
  readonly #callersBySendId = new Map<string, Set<Caller>>();

  /**
   * why: a channel is called as it opens as well, so that what came to wait before it opened is not left
   * untold.
   */
  serviceAt(sendId: string): ChannelService {
    return async (channel) => {
      const caller = new Caller(channel);
      const callers = this.#callersBySendId.get(sendId) ?? new Set();
      this.#callersBySendId.set(sendId, callers.add(caller));
      tellOfArrival(caller);
      await caller.isToldOfClose;
      callers.delete(caller);
    };
  }

  tellOfArrivalAt(sendId: string): void {
    for (const caller of this.#callersBySendId.get(sendId) ?? []) tellOfArrival(caller);
  }
}
