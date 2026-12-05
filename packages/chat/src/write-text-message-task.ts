import { WriteMessageTask, type WrittenMessage } from "@estoc/correspondence";
import type { SignatureData } from "@estoc/identity";
import { blobsOf, type EncodedObject, encodeObject, type Link } from "@estoc/object";
import type { Actor } from "@estoc/people";
import { joinedBatch, type Reading, type Task, type TaskOutcome } from "@estoc/store";
import { type TextData, textSchema } from "./text.ts";

export class WriteTextMessageTask implements Task<WrittenMessage> {
  readonly #body: EncodedObject<TextData>;
  readonly #message: WriteMessageTask;

  constructor(actor: Actor, card: Link<EncodedObject<SignatureData>>, text: string) {
    this.#body = encodeObject(textSchema, { text });
    this.#message = new WriteMessageTask(actor, card, this.#body.link);
  }

  async outcomeAt(reading: Reading): Promise<TaskOutcome<WrittenMessage>> {
    const { output, batch } = await this.#message.outcomeAt(reading);
    return { output, batch: joinedBatch(batch, { blobs: blobsOf(this.#body) }) };
  }
}
