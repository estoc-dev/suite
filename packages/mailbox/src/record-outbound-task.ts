import { blobsOf, type EncodedObject, encodeObject, type Link, LinkValue } from "@estoc/object";
import type { Reading, Task, TaskOutcome } from "@estoc/store";
import type { Delivery } from "./post.ts";
import { type MailboxData, outboundSchema } from "./schema.ts";

export class RecordOutboundTask implements Task<Delivery> {
  readonly #bundle: Link<never>;
  readonly #mailbox: Link<EncodedObject<MailboxData>>;

  constructor(bundle: Link<never>, mailbox: Link<EncodedObject<MailboxData>>) {
    this.#bundle = bundle;
    this.#mailbox = mailbox;
  }

  async outcomeAt({ at }: Reading): Promise<TaskOutcome<Delivery>> {
    const [bundle, mailbox] = [this.#bundle, this.#mailbox];
    const outbound = encodeObject(outboundSchema, {
      bundle: new LinkValue(bundle),
      mailbox: new LinkValue(mailbox),
      at,
    });
    return {
      output: { direction: "outbound", bundle, mailbox, at, link: outbound.link },
      batch: { statements: [outbound.link], blobs: blobsOf(outbound) },
    };
  }
}
