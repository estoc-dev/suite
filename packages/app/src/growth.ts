import { answerCalls, answerTo, type Channel } from "@estoc/channel";
import { growthCall } from "./calls.ts";
import { GrowthWaits } from "./growth-waits.ts";

export class Growth {
  readonly #waits = new GrowthWaits();

  constructor(channel: Channel) {
    const growthAnswer = answerTo(growthCall, async ({ data: { revision } }) => {
      this.#waits.tell(revision);
      return {};
    });
    void answerCalls(channel, [growthAnswer]).then(() =>
      this.#waits.end(new Error("the channel closed before the store grew")),
    );
  }

  revisionPast(revision: number): Promise<number> {
    return this.#waits.revisionPast(revision);
  }
}
