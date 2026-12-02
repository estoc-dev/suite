import type { Signature } from "@estoc/identity";
import { type Bytes, blobsOf, type EncodedObject } from "@estoc/object";
import type { Actor } from "@estoc/people";
import type { Reading, Task, TaskOutcome } from "@estoc/store";
import { batchWriting } from "./batch-writing.ts";

export class SignTask implements Task<Signature> {
  readonly #actor: Actor;
  readonly #object: EncodedObject;
  readonly #blobs: readonly Bytes<unknown>[];

  constructor(actor: Actor, object: EncodedObject, blobs: readonly Bytes<unknown>[]) {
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
