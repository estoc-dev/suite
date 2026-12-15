import type { Signature } from "@estoc/identity";
import { type Blob, blobsOf, type DataObject } from "@estoc/object";
import type { Actor } from "@estoc/people";
import type { Reading, Task, TaskOutcome } from "@estoc/task";
import { batchWriting } from "./batch-writing.ts";

export class SignTask implements Task<Signature> {
  readonly #actor: Actor;
  readonly #object: DataObject;
  readonly #blobs: readonly Blob<unknown>[];

  constructor(actor: Actor, object: DataObject, blobs: readonly Blob<unknown>[]) {
    this.#actor = actor;
    this.#object = object;
    this.#blobs = blobs;
  }

  async outcomeAt(reading: Reading): Promise<TaskOutcome<Signature>> {
    const signature = await this.#actor.sign(this.#object, reading);
    return {
      output: signature,
      batch: batchWriting(signature, reading, [...blobsOf(this.#object), ...this.#blobs]),
    };
  }
}
