import { WriteMessageTask } from "@estoc/correspondence";
import type { Signature } from "@estoc/identity";
import { blobsOf, type EncodedObject, encodeObject, type Link } from "@estoc/object";
import type { Actor } from "@estoc/people";
import { joinedBatch, type Reading, type Task, type TaskOutcome } from "@estoc/store";
import { type TextData, textSchema } from "./text.ts";

export class WriteTextMessageTask implements Task<Signature> {
  readonly #body: EncodedObject<TextData>;
  readonly #message: WriteMessageTask;

  constructor(actor: Actor, to: Link<unknown>, text: string) {
    this.#body = encodeObject(textSchema, { text });
    this.#message = new WriteMessageTask(actor, to, this.#body.link);
  }

  async outcomeAt(reading: Reading): Promise<TaskOutcome<Signature>> {
    const { output, batch } = await this.#message.outcomeAt(reading);
    return { output, batch: joinedBatch(batch, { blobs: blobsOf(this.#body) }) };
  }
}
