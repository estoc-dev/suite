import { listedAction, Trigger, type TriggerHost } from "@estoc/app";
import { actorFor } from "@estoc/keyring";
import { heldMailboxKeys, type MailboxData, type MailboxKeyData, receive } from "@estoc/mailbox";
import { type EncodedObject, type Link, LinkValue } from "@estoc/object";
import type { DataOf } from "@estoc/schema";
import { type ServiceMailbox, serviceMailboxAt } from "./service-mailbox.ts";

type Host = TriggerHost<DataOf<typeof receive.requestSchema>>;

const RETRY_DELAY_MILLISECONDS = 1000;

// why: a listener that is added once the signal has aborted is not called, so that is asked first.
function delayUnlessAborted(signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const end = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", end);
      resolve();
    };
    const timer = setTimeout(end, RETRY_DELAY_MILLISECONDS);
    signal.addEventListener("abort", end);
  });
}

/**
 * - why: an arrival is dropped only once `receive` was performed on it, so what the store failed to take stays
 *   at the service and is picked up again.
 * - why: one that `receive` gave no Inbound of is dropped as well, rather than wait for the blobs that its
 *   bundle leaves out to reach the store.
 */
async function receiveWhatWaits(
  serviceMailbox: ServiceMailbox,
  mailboxKey: Link<EncodedObject<MailboxKeyData>>,
  host: Host,
  signal: AbortSignal,
): Promise<void> {
  const actor = await actorFor(serviceMailbox.opener.link, await host.reading());
  for await (const arrival of serviceMailbox.pickup(actor, () => host.reading()).arrivals(signal)) {
    await host.perform({ mailboxKey: new LinkValue(mailboxKey), ciphertext: arrival.ciphertext });
    await arrival.drop();
  }
}

/**
 * why: whether a service opened the mailbox is asked here and not where the Mailbox Keys are read, so a read
 * that fails of one mailbox holds up the receiving at no other.
 */
async function keepReceivingAt(
  mailbox: Link<EncodedObject<MailboxData>>,
  mailboxKey: Link<EncodedObject<MailboxKeyData>>,
  host: Host,
  signal: AbortSignal,
): Promise<void> {
  while (!signal.aborted) {
    try {
      const reading = await host.reading();
      const serviceMailbox = await serviceMailboxAt(mailbox, reading);
      if (serviceMailbox === undefined) {
        await host.blobCountPast(reading.snapshot.blobCount);
        continue;
      }
      await serviceMailbox.answerArrivalCalls(() => receiveWhatWaits(serviceMailbox, mailboxKey, host, signal), signal);
    } catch {
      // why: a failure is thrown no further, as it leaves what a channel that closed does: this to do again.
    }
    await delayUnlessAborted(signal);
  }
}

/**
 * - must: the app lists the functions that the lists of this package and of `@estoc/people` name.
 * - must: the store records a Secret Key of the root, or of an agent of the current version, of whoever opened
 *   a mailbox, as nothing is picked up at that mailbox otherwise, and nothing says so.
 */
export const receiveArrivals = new Trigger(listedAction(receive), async (host, signal) => {
  const receivers = new Map<Link<unknown>, Promise<void>>();
  while (!signal.aborted) {
    try {
      const reading = await host.reading();
      for await (const { data } of heldMailboxKeys.boundTo(reading.snapshot)) {
        if (receivers.has(data.key.link)) continue;
        receivers.set(data.key.link, keepReceivingAt(data.mailbox.link, data.key.link, host, signal));
      }
      await host.blobCountPast(reading.snapshot.blobCount);
      continue;
    } catch {
      // why: a failure is thrown no further, as the receivers that run are no part of it, and it is done again.
    }
    await delayUnlessAborted(signal);
  }
  await Promise.all(receivers.values());
});
