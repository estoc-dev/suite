import { listedAction, Trigger, type TriggerHost } from "@estoc/app";
import { heldMailboxKeys, type mailboxKeySchema, readMailboxKey, receive } from "@estoc/mailbox";
import { httpTransport } from "@estoc/mailbox/http";
import { type DataObject, type Link, objectNaming, readBlob } from "@estoc/object";

import { takeCiphertexts } from "./take-ciphertexts.ts";

type Host = TriggerHost<typeof receive.requestSchema>;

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
 * - why: the Mailbox Key and the transport of the mailbox are read here, by the one Mailbox Key, and are not
 *   handed over from where the Mailbox Keys are listed. The listing fails as a whole where a blob that one of
 *   them links to cannot be read, so a mailbox that is received at already is held up by a failed read of no other.
 * - why: a ciphertext is taken once `receive` was performed on it, so what the store failed to take stays at
 *   the carrier and is taken again.
 * - why: one that `receive` gave no Inbound of is taken as well, rather than wait for the blobs that its
 *   bundle leaves out to reach the store.
 */
async function keepReceivingAt(
  key: Link<DataObject<typeof mailboxKeySchema>>,
  host: Host,
  signal: AbortSignal,
): Promise<void> {
  while (!signal.aborted) {
    try {
      const reading = await host.reading();
      const { mailbox, opener } = await readMailboxKey(key, reading);
      const mailboxKey = await readBlob(key, reading.scope);
      const transport = objectNaming(await mailbox.readLinkedBlob(mailbox.data.transport.link), httpTransport.schema);
      if (transport === undefined) return;
      const receiveCiphertext = (ciphertext: Uint8Array) => host.perform({ mailboxKey, ciphertext });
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
      const keys = await reading.bind(heldMailboxKeys).readRoots();
      for (const { data } of keys) {
        const { link } = data.key;
        if (!receivers.has(link)) receivers.set(link, keepReceivingAt(link, host, signal));
      }
      await host.revisionPast(reading.revision);
      continue;
    } catch {
      // why: a failure is thrown no further, as the receivers that run are no part of it, and it is done again.
    }
    await delayUnlessAborted(signal);
  }
  await Promise.all(receivers.values());
});
