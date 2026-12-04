import { listedAction, Trigger, type TriggerHost } from "@estoc/app";
import { actorFor } from "@estoc/keyring";
import { heldMailboxKeys, type MailboxKeyData, receive } from "@estoc/mailbox";
import { type EncodedObject, type Link, LinkValue } from "@estoc/object";
import type { DataOf } from "@estoc/schema";
import { type MailboxOpening, openingOf } from "./mailbox-opening.ts";
import { type ServiceMailbox, serviceMailboxOf } from "./service-mailbox.ts";

type Host = TriggerHost<DataOf<typeof receive.requestSchema>>;

const REOPEN_DELAY_MILLISECONDS = 1000;

// why: a listener that is added once the signal has aborted is not called, so that is asked first.
function delayUnlessAborted(signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const end = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", end);
      resolve();
    };
    const timer = setTimeout(end, REOPEN_DELAY_MILLISECONDS);
    signal.addEventListener("abort", end);
  });
}

/**
 * why: an arrival is dropped only once `receive` was performed on it, so what the store failed to take stays
 * at the service and is picked up again.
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

async function keepReceivingAt(
  opening: MailboxOpening,
  mailboxKey: Link<EncodedObject<MailboxKeyData>>,
  host: Host,
  signal: AbortSignal,
): Promise<void> {
  while (!signal.aborted) {
    try {
      // why: the opening stays as it was read, and the place is read again each time, as it is that of the
      // latest Service that the store holds.
      const serviceMailbox = await serviceMailboxOf(opening, await host.reading());
      await serviceMailbox.answerArrivalCalls(() => receiveWhatWaits(serviceMailbox, mailboxKey, host, signal), signal);
    } catch {
      // why: a failure is thrown no further, as it leaves what a channel that closed does: one to open again.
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
  // why: where this fails, it stops what it began at each mailbox, which `signal` alone would leave running.
  const ending = new AbortController();
  const endingSignal = AbortSignal.any([signal, ending.signal]);
  const receivers = new Map<Link<unknown>, Promise<void>>();
  try {
    for (;;) {
      const reading = await host.reading();
      for await (const { data } of heldMailboxKeys.boundTo(reading.snapshot)) {
        if (receivers.has(data.key.link)) continue;
        const opening = await openingOf(data.mailbox.link, reading);
        if (opening === undefined) continue;
        receivers.set(data.key.link, keepReceivingAt(opening, data.key.link, host, endingSignal));
      }
      await host.blobCountPast(reading.snapshot.blobCount);
    }
  } catch (error) {
    if (!signal.aborted) throw error;
  } finally {
    ending.abort();
    await Promise.all(receivers.values());
  }
});
