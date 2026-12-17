import { ed25519, identityKit, SoftwareSigner } from "@estoc/identity";
import { MailboxKey, mailboxSchema } from "@estoc/mailbox";
import { encodeObject, LinkValue } from "@estoc/object";
import { actorSigningWith, peopleFunctions } from "@estoc/people";
import { FunctionTable } from "@estoc/query";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table";
import { Tasks } from "@estoc/task";
import { serviceMailboxAt } from "./client/service-mailbox.ts";
import { Services } from "./client/services.ts";
import { KeepMailboxTask } from "./keep-mailbox-task.ts";
import { WriteIdentityVersionTask } from "./write-identity-version-task.ts";

// why: anyone who reads this can sign as the test identity and take what waits at its mailbox, which is
// all right for an account and a mailbox that only test a carrier.
const IDENTITY_KEY = new Uint8Array(32).fill(1);
const MAILBOX_SECRET_KEY = new Uint8Array(32).fill(2);

const TAKE_TIMEOUT_MILLISECONDS = 10_000;

const isSameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((byte, at) => byte === b[at]);

export interface TestMailbox {
  readonly url: string;
  takeUntil(ciphertext: Uint8Array): Promise<void>;
}

/**
 * why: the identity is published at time 0, so each run signs the same acceptance and reaches the
 * same account. While the carrier offers mailboxes on the same terms, each run signs the same
 * request too, and reaches the same mailbox.
 */
export async function openTestMailbox(origin: string): Promise<TestMailbox> {
  const signer = SoftwareSigner.fromSecretKey(ed25519, IDENTITY_KEY);
  const queryable = new TableQueryable(new Store(new BlobsBackend(nodeDatabase())), new FunctionTable(peopleFunctions));
  const tasks = new Tasks(queryable, Date.now);
  const signedIdentity = await identityKit.publish(signer, { at: 0 });
  await tasks.run(new WriteIdentityVersionTask(signedIdentity));
  const actor = actorSigningWith(signer, signedIdentity.identity.identifier);
  const services = new Services(tasks);
  const {
    accountOffers: [accountOffer],
    mailboxOffers: [mailboxOffer],
  } = await services.fetch(origin);
  if (accountOffer === undefined || mailboxOffer === undefined)
    throw new Error(`${origin} offers no account or no mailboxes`);
  await accountOffer.accept(actor);
  const key = await MailboxKey.fromSecretKey(MAILBOX_SECRET_KEY);
  const transport = await mailboxOffer.open(actor, key.publicKey);
  const mailbox = encodeObject(mailboxSchema, { key: key.publicKey, transport: new LinkValue(transport.link) });
  await tasks.run(new KeepMailboxTask(mailbox));
  return {
    url: transport.data.url,
    /**
     * why: the channel is closed in a later turn than the one in which `take` is done, by when the reply that
     * has the carrier drop the ciphertext is sent.
     */
    async takeUntil(awaited) {
      const serviceMailbox = await serviceMailboxAt(mailbox.link, await tasks.reading());
      if (serviceMailbox === undefined) throw new Error(`the store has no record of opening ${mailbox.link}`);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), TAKE_TIMEOUT_MILLISECONDS);
      let isTaken = false;
      const take = async (ciphertext: Uint8Array) => {
        if (!isSameBytes(ciphertext, awaited)) return;
        isTaken = true;
        setTimeout(() => controller.abort());
      };
      await serviceMailbox.takeCiphertexts(key, take, controller.signal);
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
