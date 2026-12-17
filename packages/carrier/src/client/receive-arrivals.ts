import { listedAction, Trigger, type TriggerHost } from "@estoc/app";
import { heldMailboxKeys, type MailboxKeyData, readMailboxKey, receive } from "@estoc/mailbox";
import { httpTransport } from "@estoc/mailbox/http";
import { type DataObject, type Link, LinkValue, readObjectNaming } from "@estoc/object";
import type { DataOf } from "@estoc/schema";
import { takeCiphertexts } from "./take-ciphertexts.ts";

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
 * - why: the transport of the mailbox is read here and not where the Mailbox Keys are read, so a read that
 *   fails of one mailbox holds up the receiving at no other.
 * - why: a ciphertext is taken once `receive` was performed on it, so what the store failed to take stays at
 *   the carrier and is taken again.
 * - why: one that `receive` gave no Inbound of is taken as well, rather than wait for the blobs that its
 *   bundle leaves out to reach the store.
 */
async function keepReceivingAt(
  mailboxKey: Link<DataObject<MailboxKeyData>>,
  host: Host,
  signal: AbortSignal,
): Promise<void> {
  const receiveCiphertext = (ciphertext: Uint8Array) =>
    host.perform({ mailboxKey: new LinkValue(mailboxKey), ciphertext });
  while (!signal.aborted) {
    try {
      const reading = await host.reading();
      const { mailbox, opener } = await readMailboxKey(mailboxKey, reading);
      const transport = await readObjectNaming(reading, mailbox.data.transport.link, httpTransport.schema);
      if (transport === undefined) return;
      await takeCiphertexts(new URL(transport.data.url), opener, receiveCiphertext, signal);
    } catch {
      // why: a failure is thrown no further, as it leaves what a channel that closed does: this to do again.
    }
    await delayUnlessAborted(signal);
  }
}

/**
 * must: a program records a Mailbox Key of a mailbox with an HTTP transport only where a carrier opened the
 * mailbox, as the transport does not say whether what waits at its url is handed over there.
 */
export const receiveArrivals = new Trigger(listedAction(receive), async (host, signal) => {
  const receivers = new Map<Link<unknown>, Promise<void>>();
  while (!signal.aborted) {
    try {
      const reading = await host.reading();
      for (const { data } of await reading.snapshot.rowsOf(heldMailboxKeys)) {
        if (receivers.has(data.key.link)) continue;
        receivers.set(data.key.link, keepReceivingAt(data.key.link, host, signal));
      }
      await host.revisionPast(reading.snapshot.revision);
      continue;
    } catch {
      // why: a failure is thrown no further, as the receivers that run are no part of it, and it is done again.
    }
    await delayUnlessAborted(signal);
  }
  await Promise.all(receivers.values());
});
