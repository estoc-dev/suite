import {
  type Blob,
  DataObject,
  type DataOf,
  encodeObject,
  type Link,
  Reference,
  type TaggedObject,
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
import { publish } from "./fixtures.ts";

const { keys, identities, signatures } = identityKit;

const signer = (scheme: CurveScheme, fill: number) =>
  SoftwareSigner.fromSecretKey(scheme, new Uint8Array(32).fill(fill));
const sign = async (object: Blob, by: Signer) => signatures.sign(object, by, await publish(by, { at: 0 }));

interface ReceivedSignatures {
  readonly objects: ReadonlyMap<Link<unknown>, TaggedObject>;
  readonly signatures: readonly TaggedObject[];
}

async function signersOf(link: Link<unknown>, receivedSignatures: ReceivedSignatures): Promise<Identity[]> {
  return (await Promise.all(receivedSignatures.signatures.map((signature) => signatures.read(signature))))
    .filter((signature) => signature.signedObject === link)
    .map((signature) => signature.signedIdentity.identity);
}

const login = schema("Login", { audience: string(), nonce: string() });

// why: the server knows its audience and the nonce it handed out, so it builds the object itself.
async function loggedInIdentity(
  audience: string,
  nonce: string,
  signature: TaggedObject,
): Promise<Identity | undefined> {
  const expected = encodeObject(login, { audience, nonce });
  const read = await signatures.read(signature);
  return read.signedObject === expected.link ? read.signedIdentity.identity : undefined;
}

describe("a login", () => {
  const user = signer(eip191, 1);
  const loginSignature = sign(encodeObject(login, { audience: "https://app.estoc.dev", nonce: "6f1c0a9e" }), user);
  const logIn = async (audience: string, nonce: string) => {
    return loggedInIdentity(audience, nonce, (await loginSignature).object);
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
    const { object } = await signatures.sign(
      encodeObject(login, { audience: "https://app.estoc.dev", nonce: "6f1c0a9e" }),
      browser,
      await publish(user, { prior, agents: [browser.publicKey], at: 1 }),
    );
    const identity = await loggedInIdentity("https://app.estoc.dev", "6f1c0a9e", object);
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
  const object = receivedSignatures.objects.get(link);
  if (object === undefined) return undefined;
  const terms = new DataObject(object, sale).data;
  const signers = await signersOf(link, receivedSignatures);
  const hasSigned = (party: Reference<unknown>) => signers.some((identity) => identity.identifier === party.link);
  return hasSigned(terms.buyer) && hasSigned(terms.seller) ? terms : undefined;
}

async function isDeliveryConfirmed(link: Link<unknown>, receivedSignatures: ReceivedSignatures): Promise<boolean> {
  const object = receivedSignatures.objects.get(link);
  if (object === undefined) return false;
  const terms = await saleInForce(new DataObject(object, delivery).data.sale.link, receivedSignatures);
  return (
    terms !== undefined &&
    (await signersOf(link, receivedSignatures)).some((identity) => identity.identifier === terms.buyer.link)
  );
}

const buyer = signer(eip191, 1);
const seller = signer(ed25519, 2);
const witness = signer(solanaOffchain, 3);
const terms = encodeObject(sale, {
  buyer: Reference.fromBlob(keys.encode(buyer.publicKey).object),
  seller: Reference.fromBlob(keys.encode(seller.publicKey).object),
  goods: "one bicycle",
  price: "120.00 CAD",
});
const confirmation = encodeObject(delivery, { sale: Reference.fromBlob(terms) });
const receive = (givenSignatures: readonly Signature[]): ReceivedSignatures => ({
  objects: new Map<Link<unknown>, TaggedObject>([terms, confirmation].map((object) => [object.link, object])),
  signatures: givenSignatures.map(({ object }) => object),
});
const signedBy = (...pairs: [Blob, SoftwareSigner][]) => Promise.all(pairs.map(([object, by]) => sign(object, by)));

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
