import { CollectionQueryable, FunctionTable } from "@estoc/collection";
import { ed25519, identityKit, SoftwareSigner } from "@estoc/identity";
import { mailboxSchema } from "@estoc/mailbox";
import { encodeObject, LinkValue } from "@estoc/object";
import { actorSigningWith, peopleFunctions } from "@estoc/people";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeDatabase } from "@estoc/store/node";
import { arrivalFunctions, Tasks } from "@estoc/task";
import { mailboxServiceFunctions } from "./acknowledgements.ts";
import { serviceMailboxAt } from "./client/service-mailbox.ts";
import { Services } from "./client/services.ts";
import { KeepMailboxTask } from "./keep-mailbox-task.ts";
import { WriteIdentityVersionTask } from "./write-identity-version-task.ts";

// why: anyone who reads this can sign as the test identity, which is all right for an account that
// only tests a service. Nothing here opens what is sealed to the mailbox's key, so any 32 bytes do
// for it.
const IDENTITY_KEY = new Uint8Array(32).fill(1);
const MAILBOX_KEY = new Uint8Array(32).fill(2);

export interface TestMailbox {
  readonly url: string;
  pickUp(): Promise<Uint8Array[]>;
}

/**
 * why: the identity is published at time 0, so each run signs the same acceptance and reaches the
 * same account. While the service offers mailboxes on the same terms, each run signs the same
 * request too, and reaches the same mailbox.
 */
export async function openTestMailbox(origin: string): Promise<TestMailbox> {
  const signer = SoftwareSigner.fromSecretKey(ed25519, IDENTITY_KEY);
  const queryable = new CollectionQueryable(
    new Store(new BlobsBackend(nodeDatabase())),
    new FunctionTable([...arrivalFunctions, ...peopleFunctions, ...mailboxServiceFunctions]),
  );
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
  const transport = await mailboxOffer.open(actor, MAILBOX_KEY);
  const mailbox = encodeObject(mailboxSchema, { key: MAILBOX_KEY, transport: new LinkValue(transport.link) });
  await tasks.run(new KeepMailboxTask(mailbox));
  return {
    url: transport.data.url,
    async pickUp() {
      const ciphertexts: Uint8Array[] = [];
      const serviceMailbox = await serviceMailboxAt(mailbox.link, await tasks.reading());
      if (serviceMailbox === undefined) throw new Error(`the store has no record of opening ${mailbox.link}`);
      for await (const arrival of serviceMailbox.pickup(actor, () => tasks.reading()).arrivals()) {
        ciphertexts.push(arrival.ciphertext);
        await arrival.drop();
      }
      return ciphertexts;
    },
  };
}

export async function smoke(origin: string): Promise<void> {
  const mailbox = await openTestMailbox(origin);
  const message = new TextEncoder().encode(`smoke test at ${new Date().toISOString()}`);
  const response = await fetch(mailbox.url, { method: "POST", body: message });
  if (response.status !== 204) throw new Error(`${mailbox.url} answered ${response.status}: ${await response.text()}`);
  const ciphertexts = await mailbox.pickUp();
  if (!ciphertexts.some((ciphertext) => Buffer.from(ciphertext).equals(message)))
    throw new Error(`the pickup at ${origin} did not bring the message`);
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
