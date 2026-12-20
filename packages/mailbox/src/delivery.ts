import { type Blob, blobsOf, type DataObject, type Link, Model, type TaggedObject } from "@estoc/object";
import type { UnixMilliseconds } from "@estoc/schema";
import type { inboundSchema } from "@estoc/task";
import { type mailboxSchema, outboundSchema } from "./schema.ts";

/**
 * why: the mailbox is given and not taken from the object alone, as the `via` of an Inbound links to
 * whatever the bundle came in through, which need not be a mailbox.
 */
export class Delivery extends Model<typeof outboundSchema | typeof inboundSchema> {
  readonly mailbox: Link<DataObject<typeof mailboxSchema>>;

  constructor(
    object: DataObject<typeof outboundSchema> | DataObject<typeof inboundSchema>,
    mailbox: Link<DataObject<typeof mailboxSchema>>,
  ) {
    super(object);
    const linkedMailbox = isOutbound(object) ? object.data.mailbox : object.data.via;
    if (linkedMailbox?.link !== mailbox) throw new Error(`${object.link} does not link to ${mailbox} as its mailbox`);
    this.mailbox = mailbox;
  }

  get direction(): "inbound" | "outbound" {
    return isOutbound(this.object) ? "outbound" : "inbound";
  }

  get bundle(): Link<TaggedObject> {
    return this.object.data.bundle.link;
  }

  get at(): UnixMilliseconds {
    return this.object.data.at;
  }

  get blobs(): readonly Blob[] {
    return blobsOf(this.object);
  }
}

function isOutbound(
  object: DataObject<typeof outboundSchema | typeof inboundSchema>,
): object is DataObject<typeof outboundSchema> {
  return object.schema.link === outboundSchema.link;
}
