import { blobsOf, type EncodedObject, encodeObject, type Link, LinkValue } from "@estoc/object";
import type { Task, TaskOutcome } from "@estoc/store";
import { openedMailboxSchema } from "../schemas.ts";

export class RecordOpenedMailboxTask implements Task<void> {
  readonly #transport: EncodedObject;
  readonly #acknowledgement: Link<unknown>;

  constructor(transport: EncodedObject, acknowledgement: Link<unknown>) {
    this.#transport = transport;
    this.#acknowledgement = acknowledgement;
  }

  async outcomeAt(): Promise<TaskOutcome<void>> {
    const openedMailbox = encodeObject(openedMailboxSchema, {
      transport: new LinkValue(this.#transport.link),
      acknowledgement: new LinkValue(this.#acknowledgement),
    });
    return {
      output: undefined,
      batch: {
        statements: [openedMailbox.link],
        blobs: [...blobsOf(openedMailbox), ...blobsOf(this.#transport)],
      },
    };
  }
}
