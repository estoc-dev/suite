import { WriteMessageTask } from "@estoc/correspondence";
import type { Signature } from "@estoc/identity";
import { encodeObject, type Link } from "@estoc/object";
import type { Actor } from "@estoc/people";
import type { Reading, Task, TaskOutcome } from "@estoc/task";
import { textSchema } from "./text.ts";

export class WriteTextMessageTask implements Task<Signature> {
  readonly #message: WriteMessageTask;

  constructor(actor: Actor, to: Link<unknown>, text: string) {
    this.#message = new WriteMessageTask(actor, to, encodeObject(textSchema, { text }));
  }

  outcomeAt(reading: Reading): Promise<TaskOutcome<Signature>> {
    return this.#message.outcomeAt(reading);
  }
}
