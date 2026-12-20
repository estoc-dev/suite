import { type DataObject, encodeObject, LinkValue } from "@estoc/object";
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
  readonly #via: DataObject | undefined;

  constructor(bundle: ReceivedBundle, via?: DataObject) {
    this.#bundle = bundle;
    this.#via = via;
  }

  async outcomeAt(reading: Reading): Promise<TaskOutcome<InboundObject>> {
    const bundle = await reading.readReceivedObject(this.#bundle.link, this.#bundle.blobs());
    const data: InboundData = { bundle: new LinkValue(bundle), at: reading.at };
    const via = this.#via;
    const inbound = encodeObject(inboundSchema, via === undefined ? data : { ...data, via: new LinkValue(via) });
    return { output: inbound, batch: { roots: [bundle], statements: [inbound] } };
  }
}
