import { type DataObject, encodeObject, GivenBlobs, joinedReader, Reference, TaggedObject } from "@estoc/object";
import { type InboundData, type InboundObject, inboundSchema } from "./inbound.ts";
import type { Reading, Task, TaskOutcome } from "./task.ts";

/**
 * - must: the Inbound says only that the bundle came in, so a reader of it verifies what it reads
 *   itself.
 * - must: receive this way what comes from elsewhere; it is a rule for programs, which the store does
 *   not enforce.
 */
export class ReceiveBundleTask implements Task<InboundObject> {
  readonly #bundle: TaggedObject;
  readonly #via: DataObject | undefined;

  constructor(bundle: TaggedObject, via?: DataObject) {
    this.#bundle = bundle;
    this.#via = via;
  }

  async outcomeAt(reading: Reading): Promise<TaskOutcome<InboundObject>> {
    const [bundle, via] = [this.#bundle, this.#via];
    // why: asked here and not left to the commit, which takes a bundle that leaves out a blob written with the Record.
    const unheldBlobs = await reading.readUnheldBlobs(bundle);
    // why: a bundle may leave out what the store holds, so the Inbound links to its root as one that reads those of the reading.
    const receivedRoot = new TaggedObject(bundle, joinedReader(new GivenBlobs(unheldBlobs), reading));
    const data: InboundData = { bundle: Reference.fromBlob(receivedRoot), at: reading.at };
    const inbound = encodeObject(inboundSchema, via === undefined ? data : { ...data, via: Reference.fromBlob(via) });
    return { output: inbound, batch: { roots: [bundle], statements: [inbound] } };
  }
}
