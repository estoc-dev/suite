import { answerCalls, answerTo, type ChannelService } from "@estoc/channel";
import type { LinkValue, Reader, SchemaObject, ValueMap } from "@estoc/object";
import type { Tasks } from "@estoc/task";
import type { Mailboxes, OpenMailbox } from "./mailboxes.ts";
import { dropCall, pickUpCall } from "./pickup-calls.ts";
import { receiveSignedRequest } from "./received-request.ts";
import { pickupRequestSchema, receiptSchema } from "./schemas.ts";

const BATCH = { count: 100, bytes: 1024 * 1024 } as const;

async function batchOf(queue: AsyncIterable<Uint8Array>): Promise<Uint8Array[]> {
  const batch: Uint8Array[] = [];
  let bytes = 0;
  for await (const ciphertext of queue) {
    if (batch.length === BATCH.count || (batch.length > 0 && bytes + ciphertext.length > BATCH.bytes)) break;
    batch.push(ciphertext);
    bytes += ciphertext.length;
  }
  return batch;
}

/**
 * why: each call carries a signature of its own, and whether it is honored is told by a reading that
 * begins once the call has come in, so the service keeps nothing for a channel.
 */
export function pickupServiceOf(mailbox: OpenMailbox, tasks: Tasks, mailboxes: Mailboxes): ChannelService {
  async function receiveSignedObject<F extends ValueMap & { readonly mailbox: LinkValue<unknown> }>(
    signatureLink: LinkValue<unknown>,
    attachments: Reader,
    schema: SchemaObject<F>,
  ) {
    const receivedRequest = await receiveSignedRequest(signatureLink.link, attachments, tasks);
    const reading = await tasks.reading();
    const { signature, object } = await receivedRequest.signedObjectHonoredIn(reading, schema);
    if (object.data.mailbox.link !== mailbox.request)
      throw new Error(`the request names ${object.data.mailbox.link}, not this mailbox`);
    if (signature.signedIdentity.identity.identifier !== mailbox.identifier)
      throw new Error("the request is signed for another identifier than the mailbox's account");
    return { object, reading };
  }
  return (channel) =>
    answerCalls(channel, [
      answerTo(pickUpCall, async ({ request }, { attachments }) => {
        const { reading } = await receiveSignedObject(request, attachments, pickupRequestSchema);
        const since = reading.at - mailbox.terms.retentionMilliseconds;
        return { ciphertexts: await batchOf(mailboxes.queue(mailbox.sendId, since)) };
      }),
      answerTo(dropCall, async ({ receipt }, { attachments }) => {
        const { object } = await receiveSignedObject(receipt, attachments, receiptSchema);
        await mailboxes.drop(mailbox.sendId, [object.data.ciphertext.link]);
        return {};
      }),
    ]);
}
