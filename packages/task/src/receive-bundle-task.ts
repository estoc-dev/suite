import type { Bundle } from "@estoc/bundle";
import { type DataObject, encodeObject, Reference } from "@estoc/object";
import { type InboundData, type InboundObject, inboundSchema } from "./inbound.ts";
import type { Reading, Task, TaskOutcome } from "./task.ts";

/**
 * - must: the Inbound says only that the bundle came in, so a reader of it verifies what it reads
 *   itself.
 * - must: receive this way what comes from elsewhere; it is a rule for programs, which the store does
 *   not enforce.
 */
export class ReceiveBundleTask implements Task<InboundObject> {
  readonly #bundle: Bundle;
  readonly #via: DataObject | undefined;

  constructor(bundle: Bundle, via?: DataObject) {
    this.#bundle = bundle;
    this.#via = via;
  }

  async outcomeAt(reading: Reading): Promise<TaskOutcome<InboundObject>> {
    const [root, via] = [this.#bundle.rootOver(reading.scope), this.#via];
    // why: read of the bundle alone, ahead of the Inbound. Read under the Inbound, a blob that the bundle leaves
    // out would pass where the Inbound reads it for itself, as it does the blobs of its schema.
    await reading.readUnheldBlobs(root);
    const data: InboundData = { bundle: Reference.fromBlob(root), at: reading.at };
    const inbound = encodeObject(inboundSchema, via === undefined ? data : { ...data, via: Reference.fromBlob(via) });
    return { output: inbound, batch: { roots: [inbound] } };
  }
}
