import { answerCalls, answerTo, type Channel } from "@estoc/channel";
import { growthCall } from "./calls.ts";

export class Growth {
  readonly #waits = new Set<{
    readonly blobCount: number;
    resolve(blobCount: number): void;
    reject(error: Error): void;
  }>();
  #toldBlobCount = Number.NEGATIVE_INFINITY;
  #isClosed = false;

  constructor(channel: Channel) {
    const growthAnswer = answerTo(growthCall, async ({ blobCount }) => {
      // why: each telling reads the count on its own and nothing puts the tellings in order, so a lower
      // count can come after a higher one.
      this.#toldBlobCount = Math.max(this.#toldBlobCount, blobCount);
      for (const wait of this.#waits) {
        if (wait.blobCount >= this.#toldBlobCount) continue;
        this.#waits.delete(wait);
        wait.resolve(this.#toldBlobCount);
      }
      return {};
    });
    void answerCalls(channel, [growthAnswer]).then(() => {
      this.#isClosed = true;
      for (const { reject } of this.#waits) reject(new Error("the channel closed before the store grew"));
      this.#waits.clear();
    });
  }

  async blobCountPast(blobCount: number): Promise<number> {
    if (this.#toldBlobCount > blobCount) return this.#toldBlobCount;
    if (this.#isClosed) throw new Error("the channel is closed");
    return new Promise((resolve, reject) => this.#waits.add({ blobCount, resolve, reject }));
  }
}
