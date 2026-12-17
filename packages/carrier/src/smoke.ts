import { MailboxKey } from "@estoc/mailbox";
import { peopleFunctions } from "@estoc/people";
import { FunctionTable } from "@estoc/query";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table";
import { Tasks } from "@estoc/task";
import { equalBytes } from "@noble/curves/utils.js";
import { Services } from "./client/services.ts";
import { takeCiphertexts } from "./client/take-ciphertexts.ts";

// why: each run reaches the mailbox of the one key, so runs leave no more than one mailbox at a carrier.
// Anyone who reads this can take what waits there, which is all right for a mailbox that only tests a carrier.
const MAILBOX_SECRET_KEY = new Uint8Array(32).fill(2);

const TAKE_TIMEOUT_MILLISECONDS = 10_000;

export interface TestMailbox {
  readonly url: string;
  takeUntil(ciphertext: Uint8Array): Promise<void>;
}

export async function openTestMailbox(origin: string): Promise<TestMailbox> {
  const queryable = new TableQueryable(new Store(new BlobsBackend(nodeDatabase())), new FunctionTable(peopleFunctions));
  const {
    mailboxOffers: [offer],
  } = await new Services(new Tasks(queryable, Date.now)).fetch(origin);
  if (offer === undefined) throw new Error(`${origin} offers no mailboxes`);
  const key = await MailboxKey.fromSecretKey(MAILBOX_SECRET_KEY);
  const { url } = (await offer.open(key.publicKey)).data;
  return {
    url,
    /**
     * why: the channel is closed in a later turn than the one in which `take` is done, by when the reply that
     * has the carrier drop the ciphertext is sent.
     */
    async takeUntil(awaited) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), TAKE_TIMEOUT_MILLISECONDS);
      let isTaken = false;
      const take = async (ciphertext: Uint8Array) => {
        if (!equalBytes(ciphertext, awaited)) return;
        isTaken = true;
        setTimeout(() => controller.abort());
      };
      await takeCiphertexts(new URL(url), key, take, controller.signal);
      clearTimeout(timer);
      if (!isTaken) throw new Error(`${origin} handed over no such ciphertext in ${TAKE_TIMEOUT_MILLISECONDS} ms`);
    },
  };
}

export async function smoke(origin: string): Promise<void> {
  const mailbox = await openTestMailbox(origin);
  const message = new TextEncoder().encode(`smoke test at ${new Date().toISOString()}`);
  const response = await fetch(mailbox.url, { method: "POST", body: message });
  if (response.status !== 204) throw new Error(`${mailbox.url} answered ${response.status}: ${await response.text()}`);
  await mailbox.takeUntil(message);
}

if (import.meta.main) {
  const [origin, ...rest] = process.argv.slice(2);
  if (origin === undefined || rest.length > 0) {
    console.error("Usage: smoke.ts <origin>");
    process.exitCode = 1;
  } else {
    await smoke(origin);
    console.log(`${origin} took a message and handed it back`);
  }
}
