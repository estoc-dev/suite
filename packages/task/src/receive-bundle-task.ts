import { blobsOf, type EncodedObject, encodeObject, LinkValue } from "@estoc/object";
import { type InboundData, type InboundObject, inboundSchema, type ReceivedBundle } from "./inbound.ts";
import type { Reading, Task, TaskOutcome } from "./task.ts";

/**
 * - must: the Inbound says only that the bundle came in, so a reader of it verifies what it reads
 *   itself.
 * - must: receive this way what comes from elsewhere; it is a rule for programs, which the store does
 *   not enforce.
 */
export class ReceiveBundleTask implements Task<InboundObject> {
  readonly #bundle: ReceivedBundle;
  readonly #via: EncodedObject | undefined;

  constructor(bundle: ReceivedBundle, via?: EncodedObject) {
    this.#bundle = bundle;
    this.#via = via;
  }

  async outcomeAt({ at }: Reading): Promise<TaskOutcome<InboundObject>> {
    const data: InboundData = { bundle: new LinkValue(this.#bundle.link), at };
    const via = this.#via;
    const inbound = encodeObject(inboundSchema, via === undefined ? data : { ...data, via: new LinkValue(via.link) });
    const viaBlobs = via === undefined ? [] : blobsOf(via);
    return {
      output: inbound,
      batch: {
        roots: [this.#bundle.link],
        statements: [inbound.link],
        blobs: [...this.#bundle.blobs(), ...blobsOf(inbound), ...viaBlobs],
      },
    };
  }
}
