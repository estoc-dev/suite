import { setImmediate } from "node:timers/promises";
import { describe, expect, it } from "vitest";
import type { Channel } from "./channel.ts";

export interface ChannelEnds {
  readonly near: Channel;
  readonly far: Channel;
  /** must: it ends once the next message is at the far end, whether or not that end has a receiver. */
  nextMessageAtFar(): Promise<unknown>;
  /** must: it ends once the far end has what the near end sent and then its close, whether or not it has a receiver. */
  nextCloseAtFar(): Promise<unknown>;
}

export function recordEventsOf(channel: Channel) {
  const events: (number | "closed")[] = [];
  const close = Promise.withResolvers<void>();
  channel.receive(
    (message) => events.push(...message),
    () => {
      events.push("closed");
      close.resolve();
    },
  );
  return { events, isToldOfClose: close.promise };
}

/** must: `ends` gives the two ends of a channel that is open, each made over `carrier`, with no receiver yet. */
export function describeChannel(carrier: string, ends: () => ChannelEnds | Promise<ChannelEnds>): void {
  describe(`a channel over ${carrier}`, () => {
    it("gives the receiver of the other end each message whole, in the order sent", async () => {
      const { near, far } = await ends();
      const messages: Uint8Array[] = [];
      far.receive(
        (message) => messages.push(message),
        () => {},
      );
      near.send(Uint8Array.of(1));
      near.send(new Uint8Array(100_000).fill(2));
      near.send(new Uint8Array());
      await expect.poll(() => messages.length).toBe(3);
      expect(messages).toEqual([Uint8Array.of(1), new Uint8Array(100_000).fill(2), new Uint8Array()]);
    });

    it("keeps for its receiver what arrives before it is given one", async () => {
      const { near, far, nextMessageAtFar } = await ends();
      const arrival = nextMessageAtFar();
      near.send(Uint8Array.of(1));
      await arrival;
      near.send(Uint8Array.of(2));
      const { events } = recordEventsOf(far);
      await expect.poll(() => events).toEqual([1, 2]);
    });

    it("gives a receiver that comes after the other end closed what waited for it, and then tells it", async () => {
      const { near, far, nextCloseAtFar } = await ends();
      const close = nextCloseAtFar();
      near.send(Uint8Array.of(1));
      near.send(Uint8Array.of(2));
      near.close();
      await close;
      expect(recordEventsOf(far).events).toEqual([1, 2, "closed"]);
    });

    describe.each([
      ["is open", false],
      ["closed first", true],
    ] as const)("where the other end %s", (_, isOtherEndClosed) => {
      it("gives a receiver that comes after its end closed none of what waited for it", async () => {
        const { near, far, nextMessageAtFar, nextCloseAtFar } = await ends();
        const arrival = isOtherEndClosed ? nextCloseAtFar() : nextMessageAtFar();
        near.send(Uint8Array.of(1));
        if (isOtherEndClosed) near.close();
        await arrival;
        far.close();
        expect(recordEventsOf(far).events).toEqual(["closed"]);
      });

      it("gives a receiver that closes its end no more of what waited for it", async () => {
        const { near, far, nextMessageAtFar, nextCloseAtFar } = await ends();
        const firstArrival = nextMessageAtFar();
        near.send(Uint8Array.of(1));
        await firstArrival;
        const secondArrival = isOtherEndClosed ? nextCloseAtFar() : nextMessageAtFar();
        near.send(Uint8Array.of(2));
        if (isOtherEndClosed) near.close();
        await secondArrival;
        const events: (number | "closed")[] = [];
        far.receive(
          (message) => {
            events.push(...message);
            far.close();
          },
          () => events.push("closed"),
        );
        expect(events).toEqual([1, "closed"]);
      });
    });

    it.each(["near", "far"] as const)(
      "tells the receiver of each end once when the %s end closes",
      async (closingEnd) => {
        const { near, far } = await ends();
        const nearReceiver = recordEventsOf(near);
        const farReceiver = recordEventsOf(far);
        ({ near, far })[closingEnd].close();
        await Promise.all([nearReceiver.isToldOfClose, farReceiver.isToldOfClose]);
        await setImmediate();
        expect(nearReceiver.events).toEqual(["closed"]);
        expect(farReceiver.events).toEqual(["closed"]);
      },
    );

    it("tells its receiver at once when its end closes, and gives it nothing that arrives later", async () => {
      const { near, far } = await ends();
      const nearReceiver = recordEventsOf(near);
      const farReceiver = recordEventsOf(far);
      far.close();
      expect(farReceiver.events).toEqual(["closed"]);
      near.send(Uint8Array.of(1));
      await nearReceiver.isToldOfClose;
      await setImmediate();
      expect(farReceiver.events).toEqual(["closed"]);
    });

    it("gives its receiver no message after telling it that the channel closed", async () => {
      const { near, far } = await ends();
      const nearReceiver = recordEventsOf(near);
      const events: (number | "closed")[] = [];
      const farClose = Promise.withResolvers<void>();
      far.receive(
        (message) => {
          events.push(...message);
          far.close();
        },
        () => {
          events.push("closed");
          farClose.resolve();
        },
      );
      near.send(Uint8Array.of(1));
      near.send(Uint8Array.of(2));
      await Promise.all([nearReceiver.isToldOfClose, farClose.promise]);
      await setImmediate();
      expect(events.at(-1)).toBe("closed");
    });

    it("drops what it is given to send once it is closed", async () => {
      const { near, far } = await ends();
      const nearReceiver = recordEventsOf(near);
      const farReceiver = recordEventsOf(far);
      near.close();
      near.send(Uint8Array.of(1));
      await Promise.all([nearReceiver.isToldOfClose, farReceiver.isToldOfClose]);
      near.send(Uint8Array.of(2));
      await setImmediate();
      expect(farReceiver.events).toEqual(["closed"]);
    });
  });
}
