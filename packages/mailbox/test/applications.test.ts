import type { Bundle } from "@estoc/bundle";
import {
  type CurveScheme,
  ed25519,
  eip191,
  type Identity,
  identityKit,
  type Signature,
  SoftwareSigner,
  solanaOffchain,
} from "@estoc/identity";
import { type Blob, type DataObject, encodeObject, LinkValue, readObject, type SchemaObject } from "@estoc/object";
import { link, optional, schema, string } from "@estoc/schema";
import { assert, describe, expect, it } from "vitest";
import { readClosureBlobs } from "../../identity/test/fixtures.ts";
import { type Mailbox, MailboxKey, mailboxAt } from "../src/index.ts";
import { type Faults, MemoryNetwork } from "./memory-network.ts";

const identity = identityKit;
const { keys, identities, signatures, publish } = identity;

const signer = (scheme: CurveScheme, fill: number) =>
  SoftwareSigner.fromSecretKey(scheme, new Uint8Array(32).fill(fill));
// why: a bundle holds the Signature, the closure of its Signed Identity and the object signed, and not what
// that object links to, which whoever reads the bundle here does not read.
const signedBlobsOf = async (signature: Signature, object: Blob) => [
  signature.object,
  object,
  ...(await readClosureBlobs(signature.signedIdentity.object)),
];
const sendSigned = async (mailbox: Mailbox, object: DataObject, by: SoftwareSigner) => {
  const signature = await signatures.sign(object, by, await publish(by, { at: 0 }));
  await mailbox.send(signature.link, await signedBlobsOf(signature, object));
  return signature;
};

async function readSigned<F extends SchemaObject>(bundle: Bundle, schema: F) {
  const signature = await signatures.read(bundle.link, bundle);
  return {
    signature,
    identity: signature.signedIdentity.identity,
    object: await readObject(bundle, signature.signedObject, schema),
  };
}

async function receiver(network: MemoryNetwork, fill: number) {
  const key = await MailboxKey.fromSecretKey(new Uint8Array(32).fill(fill));
  const queue = network.queue();
  return {
    mailbox: queue.mailbox(key.publicKey),
    take: () => Promise.all(queue.take().map((ciphertext) => key.open(ciphertext))),
  };
}

const chat = schema("Chat", { to: optional(link()), text: string() });

async function readChat(bundle: Bundle, reader: Identity) {
  const { identity, object } = await readSigned(bundle, chat);
  const { text, to } = object.data;
  return { author: identity, text, forReader: to === undefined ? undefined : to.link === reader.identifier };
}

describe("a chat line", () => {
  const alice = signer(ed25519, 1);
  const bob = signer(ed25519, 2);
  const carol = signer(ed25519, 3);

  const passOn = async (line: DataObject) => {
    const network = new MemoryNetwork();
    const [atBob, atCarol] = await Promise.all([receiver(network, 12), receiver(network, 13)]);
    const sentSignature = await sendSigned(
      await mailboxAt(atBob.mailbox.link, atBob.mailbox, { transports: [network.transport] }),
      line,
      alice,
    );
    const [receivedBundle] = await atBob.take();
    assert.exists(receivedBundle);
    const signedLine = await readSigned(receivedBundle, chat);
    const carolsMailbox = await mailboxAt(atCarol.mailbox.link, atCarol.mailbox, { transports: [network.transport] });
    await carolsMailbox.send(signedLine.signature.link, await signedBlobsOf(signedLine.signature, signedLine.object));
    const [passedBundle] = await atCarol.take();
    assert.exists(passedBundle);
    return { sentSignature, receivedBundle, passedBundle };
  };

  it("that Bob passes on reads at Carol's as Alice's, and nothing in it shows that Bob sent it", async () => {
    const { sentSignature, passedBundle } = await passOn(encodeObject(chat, { text: "lunch at noon?" }));
    expect(passedBundle.link).toBe(sentSignature.link);
    expect(await readChat(passedBundle, identities.encode(carol.publicKey, { at: 0 }))).toEqual({
      author: identities.encode(alice.publicKey, { at: 0 }),
      text: "lunch at noon?",
      forReader: undefined,
    });
  });

  it("written to Bob shows at Carol's that it is not for her", async () => {
    const line = encodeObject(chat, { to: new LinkValue(keys.encode(bob.publicKey).link), text: "lunch at noon?" });
    const { receivedBundle, passedBundle } = await passOn(line);
    expect((await readChat(receivedBundle, identities.encode(bob.publicKey, { at: 0 }))).forReader).toBe(true);
    expect((await readChat(passedBundle, identities.encode(carol.publicKey, { at: 0 }))).forReader).toBe(false);
  });
});

const join = schema("Join", { invitation: link() });

describe("a one-time invitation", () => {
  const dave = signer(ed25519, 4);
  const erin = signer(solanaOffchain, 5);

  const invite = async () => {
    const network = new MemoryNetwork();
    const inviter = await receiver(network, 14);
    const { link } = inviter.mailbox;
    const answer = async (guest: SoftwareSigner) => {
      const mailbox = await mailboxAt(link, inviter.mailbox, { transports: [network.transport] });
      await sendSigned(mailbox, encodeObject(join, { invitation: new LinkValue(link) }), guest);
    };
    let isUsed = false;
    const letIn = async () => {
      const admitted: Identity[] = [];
      for (const bundle of await inviter.take()) {
        const { identity, object } = await readSigned(bundle, join);
        if (isUsed || object.data.invitation.link !== link) continue;
        isUsed = true;
        admitted.push(identity);
      }
      return admitted;
    };
    return { answer, letIn };
  };

  it("lets in the first who answers at its mailbox and no one after", async () => {
    const { answer, letIn } = await invite();
    await answer(dave);
    await answer(erin);
    expect(await letIn()).toEqual([identities.encode(dave.publicKey, { at: 0 })]);
    await answer(erin);
    expect(await letIn()).toEqual([]);
  });
});

type Sale = {
  readonly buyer: LinkValue<unknown>;
  readonly seller: LinkValue<unknown>;
  readonly goods: string;
  readonly price: string;
};

const sale = schema("Sale", {
  buyer: link(),
  seller: link(),
  goods: string(),
  price: string(),
});

async function salesInForce(receivedBundles: readonly Bundle[]): Promise<Sale[]> {
  const signers = new Map<string, { terms: Sale; identities: Identity[] }>();
  for (const bundle of receivedBundles) {
    const { identity, object } = await readSigned(bundle, sale);
    const record = signers.get(object.link) ?? { terms: object.data, identities: [] };
    record.identities.push(identity);
    signers.set(object.link, record);
  }
  const signedBy = (identities: Identity[]) => (party: LinkValue<unknown>) =>
    identities.some((identity) => identity.identifier === party.link);
  return [...signers.values()]
    .filter(({ terms, identities }) => [terms.buyer, terms.seller].every(signedBy(identities)))
    .map(({ terms }) => terms);
}

describe("a sale sent to a registry", () => {
  const buyer = signer(eip191, 6);
  const seller = signer(solanaOffchain, 7);
  const terms = encodeObject(sale, {
    buyer: new LinkValue(keys.encode(buyer.publicKey).link),
    seller: new LinkValue(keys.encode(seller.publicKey).link),
    goods: "one bicycle",
    price: "120.00 CAD",
  });

  const withRegistry = async (faults: Faults) => {
    const network = new MemoryNetwork(faults);
    const registry = await receiver(network, 15);
    const mailbox = await mailboxAt(registry.mailbox.link, registry.mailbox, { transports: [network.transport] });
    return { send: (party: SoftwareSigner) => sendSigned(mailbox, terms, party), take: registry.take };
  };

  it("is in force when every message arrives twice, the latest first", async () => {
    const { send, take } = await withRegistry({ deliversTwice: true, isLatestFirst: true });
    await send(buyer);
    await send(seller);
    const receivedBundles = await take();
    expect(receivedBundles).toHaveLength(4);
    expect(await salesInForce(receivedBundles)).toEqual([terms.data]);
  });

  it("is not in force while the buyer's signature is lost, and is once the buyer sends it again", async () => {
    const { send, take } = await withRegistry({ isLost: (n) => n === 0 });
    await send(buyer);
    await send(seller);
    const receivedBundles = await take();
    expect(await salesInForce(receivedBundles)).toEqual([]);
    await send(buyer);
    expect(await salesInForce([...receivedBundles, ...(await take())])).toEqual([terms.data]);
  });
});
