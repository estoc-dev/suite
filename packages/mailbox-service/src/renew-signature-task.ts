import { identityKit } from "@estoc/identity";
import { type Link, LinkValue } from "@estoc/object";
import { type Actor, honoredSignaturesAmong, verifiedSignaturesOver } from "@estoc/people";
import { type Reading, recordedWrittenObjects, type Task, type TaskOutcome } from "@estoc/store";
import { batchWriting } from "./batch-writing.ts";

const honoredRecordedSignatures = honoredSignaturesAmong(
  verifiedSignaturesOver(recordedWrittenObjects.linksAt("object")),
);

export class RenewSignatureTask implements Task<Link<unknown>> {
  readonly #actor: Actor;
  readonly #signature: Link<unknown>;

  constructor(actor: Actor, signature: Link<unknown>) {
    this.#actor = actor;
    this.#signature = signature;
  }

  async outcomeAt(reading: Reading): Promise<TaskOutcome<Link<unknown>>> {
    const { object } = await identityKit.signatures.read(this.#signature, reading);
    const honoredOverObject = honoredRecordedSignatures.rowsWhere("object", new LinkValue(object));
    const honoredLinks: Link<unknown>[] = [];
    for await (const { data } of honoredOverObject.boundTo(reading.snapshot).orderedBy("signature"))
      honoredLinks.push(data.signature.link);
    if (honoredLinks.includes(this.#signature)) return { output: this.#signature };
    const [honoredLink] = honoredLinks;
    if (honoredLink !== undefined) return { output: honoredLink };
    const renewedSignature = await this.#actor.sign({ link: object }, reading);
    return { output: renewedSignature.link, batch: batchWriting(renewedSignature, reading) };
  }
}
