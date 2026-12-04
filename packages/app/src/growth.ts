import { answerCalls, answerTo, type Channel } from "@estoc/channel";
import { growthCall } from "./calls.ts";
import { ToldBlobCounts } from "./told-blob-counts.ts";

export class Growth {
  readonly #toldBlobCounts = new ToldBlobCounts();

  constructor(channel: Channel) {
    const growthAnswer = answerTo(growthCall, async ({ blobCount }) => {
      this.#toldBlobCounts.tell(blobCount);
      return {};
    });
    void answerCalls(channel, [growthAnswer]).then(() =>
      this.#toldBlobCounts.end(new Error("the channel closed before the store grew")),
    );
  }

  blobCountPast(blobCount: number): Promise<number> {
    return this.#toldBlobCounts.blobCountPast(blobCount);
  }
}
