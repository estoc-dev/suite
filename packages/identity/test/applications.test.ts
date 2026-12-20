import {
  type Blob,
  blobAt,
  DataObject,
  type DataOf,
  encodeObject,
  type Link,
  LinkValue,
  type Reader,
  TaggedObject,
} from "@estoc/object";
import { link, schema, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import {
  type CurveScheme,
  ed25519,
  eip191,
  type Identity,
  identityKit,
  type Signature,
  type Signer,
  SoftwareSigner,
  solanaOffchain,
} from "../src/index.ts";
import { byLink } from "./fixtures.ts";

const { keys, identities, publish, signatures } = identityKit;

const signer = (scheme: CurveScheme, fill: number) =>
  SoftwareSigner.fromSecretKey(scheme, new Uint8Array(32).fill(fill));
const sign = async (object: { readonly link: Link<unknown> }, by: Signer) =>
  signatures.sign(object, by, await publish(by, { at: 0 }));

interface ReceivedSignatures {
  readonly blobs: Reader;
  readonly signatures: readonly Link<unknown>[];
}

async function signersOf(link: Link<unknown>, receivedSignatures: ReceivedSignatures): Promise<Identity[]> {
  const read = receivedSignatures.signatures.map((signature) => signatures.read(signature, receivedSignatures.blobs));
  return (await Promise.all(read))
    .filter((signature) => signature.signedObject === link)
    .map((signature) => signature.signedIdentity.identity);
}

const login = schema("Login", { audience: string(), nonce: string() });

// why: the server knows its audience and the nonce it handed out, so it builds the object itself
// and takes back only the signature, with its blobs.
async function loggedInIdentity(
  audience: string,
  nonce: string,
  signature: Link<unknown>,
  blobs: readonly Blob[],
): Promise<Identity | undefined> {
  const expected = encodeObject(login, { audience, nonce });
  const read = await signatures.read(signature, byLink(blobs));
  return read.signedObject === expected.link ? read.signedIdentity.identity : undefined;
}

describe("a login", () => {
  const user = signer(eip191, 1);
  const loginSignature = sign(encodeObject(login, { audience: "https://app.estoc.dev", nonce: "6f1c0a9e" }), user);
  const logIn = async (audience: string, nonce: string) => {
    const { link, blobs } = await loginSignature;
    return loggedInIdentity(audience, nonce, link, blobs);
  };

  it("logs in whoever signed it, though the object names no one", async () => {
    expect(await logIn("https://app.estoc.dev", "6f1c0a9e")).toEqual(identities.encode(user.publicKey, { at: 0 }));
  });

  it("for another nonce or audience logs no one in", async () => {
    expect(await logIn("https://app.estoc.dev", "0b5e7d21")).toBeUndefined();
    expect(await logIn("https://other.example", "6f1c0a9e")).toBeUndefined();
  });

  it("signed by a browser key that a later identity version of the user lists logs the user in", async () => {
    const browser = signer(ed25519, 5);
    const prior = (await loginSignature).signedIdentity;
    const { link, blobs } = await signatures.sign(
      encodeObject(login, { audience: "https://app.estoc.dev", nonce: "6f1c0a9e" }),
      browser,
      await publish(user, { prior, agents: [browser.publicKey], at: 1 }),
    );
    const identity = await loggedInIdentity("https://app.estoc.dev", "6f1c0a9e", link, blobs);
    expect(identity?.link).not.toBe(identities.encode(user.publicKey, { at: 0 }).link);
    expect(identity?.identifier).toBe((await logIn("https://app.estoc.dev", "6f1c0a9e"))?.identifier);
  });
});

const sale = schema("Sale", {
  buyer: link(),
  seller: link(),
  goods: string(),
  price: string(),
});
type Sale = DataOf<typeof sale>;

const delivery = schema("Delivery", { sale: link<DataObject<typeof sale>>() });

async function saleInForce(
  link: Link<DataObject<typeof sale>>,
  receivedSignatures: ReceivedSignatures,
): Promise<Sale | undefined> {
  const blob = await blobAt(receivedSignatures.blobs, link);
  if (blob === undefined) return undefined;
  const terms = new DataObject(new TaggedObject(blob), sale).data;
  const signers = await signersOf(link, receivedSignatures);
  const hasSigned = (party: LinkValue<unknown>) => signers.some((identity) => identity.identifier === party.link);
  return hasSigned(terms.buyer) && hasSigned(terms.seller) ? terms : undefined;
}

async function isDeliveryConfirmed(link: Link<unknown>, receivedSignatures: ReceivedSignatures): Promise<boolean> {
  const blob = await blobAt(receivedSignatures.blobs, link);
  if (blob === undefined) return false;
  const terms = await saleInForce(new DataObject(new TaggedObject(blob), delivery).data.sale.link, receivedSignatures);
  return (
    terms !== undefined &&
    (await signersOf(link, receivedSignatures)).some((identity) => identity.identifier === terms.buyer.link)
  );
}

const buyer = signer(eip191, 1);
const seller = signer(ed25519, 2);
const witness = signer(solanaOffchain, 3);
const terms = encodeObject(sale, {
  buyer: new LinkValue(keys.encode(buyer.publicKey).link),
  seller: new LinkValue(keys.encode(seller.publicKey).link),
  goods: "one bicycle",
  price: "120.00 CAD",
});
const confirmation = encodeObject(delivery, { sale: new LinkValue(terms.link) });
const receive = (givenSignatures: readonly Signature[]): ReceivedSignatures => ({
  blobs: byLink([terms, confirmation, ...givenSignatures.flatMap(({ blobs }) => blobs)]),
  signatures: givenSignatures.map(({ link }) => link),
});
const signedBy = (...pairs: [{ readonly link: Link<unknown> }, SoftwareSigner][]) =>
  Promise.all(pairs.map(([object, by]) => sign(object, by)));

describe("a sale", () => {
  it("is in force only once its buyer and its seller have both signed it", async () => {
    expect(await saleInForce(terms.link, receive(await signedBy([terms, buyer])))).toBeUndefined();
    const both = await signedBy([terms, buyer], [terms, seller]);
    expect(await saleInForce(terms.link, receive(both))).toEqual(terms.data);
  });

  it("takes a signature from someone it does not name, without counting it as a party's", async () => {
    const witnessed = await sign(terms, witness);
    const receivedSignatures = receive([...(await signedBy([terms, buyer])), witnessed]);
    expect(await signersOf(terms.link, receivedSignatures)).toContainEqual(
      identities.encode(witness.publicKey, { at: 0 }),
    );
    expect(await saleInForce(terms.link, receivedSignatures)).toBeUndefined();
  });
});

describe("a delivery", () => {
  it("is confirmed when the buyer of a sale in force signs for it", async () => {
    const receivedSignatures = receive(await signedBy([terms, buyer], [terms, seller], [confirmation, buyer]));
    expect(await isDeliveryConfirmed(confirmation.link, receivedSignatures)).toBe(true);
  });

  it("is not confirmed when only the seller signs for it", async () => {
    const receivedSignatures = receive(await signedBy([terms, buyer], [terms, seller], [confirmation, seller]));
    expect(await isDeliveryConfirmed(confirmation.link, receivedSignatures)).toBe(false);
  });

  it("is not confirmed while the sale is not in force", async () => {
    const receivedSignatures = receive(await signedBy([terms, buyer], [confirmation, buyer]));
    expect(await isDeliveryConfirmed(confirmation.link, receivedSignatures)).toBe(false);
  });
});
