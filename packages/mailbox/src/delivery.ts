import { type Blob, blobsOf, type DataObject, type Link, Model, type TaggedObject } from "@estoc/object";
import type { UnixMilliseconds } from "@estoc/schema";
import type { InboundData } from "@estoc/task";
import { type MailboxData, type OutboundData, outboundSchema } from "./schema.ts";

/**
 * why: the mailbox is given and not taken from the object alone, as the `via` of an Inbound links to
 * whatever the bundle came in through, which need not be a mailbox.
 */
export class Delivery extends Model<OutboundData | InboundData> {
  readonly mailbox: Link<DataObject<MailboxData>>;

  constructor(object: DataObject<OutboundData> | DataObject<InboundData>, mailbox: Link<DataObject<MailboxData>>) {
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

function isOutbound(object: DataObject<OutboundData | InboundData>): object is DataObject<OutboundData> {
  return object.schema.link === outboundSchema.link;
}
