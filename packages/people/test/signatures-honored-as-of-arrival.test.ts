import { CollectionQueryable, FunctionTable, uniformCollectionOf } from "@estoc/collection";
import { ed25519, eip191, type SignatureData, type SignedIdentityData } from "@estoc/identity";
import { blobsOf, type EncodedObject, encodeObject, type Link, LinkValue } from "@estoc/object";
import { ascending, heldBlobs, type Rows } from "@estoc/query";
import { link, schema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeDatabase } from "@estoc/store/node";
import { writtenObjectsOf } from "@estoc/task";
import { describe, expect, it } from "vitest";
import {
  honoredSignaturesAmong,
  peopleFunctions,
  signaturesHonoredAsOfArrivalAmong,
  type VerifiedSignatureData,
  verifiedSignaturesOf,
  verifiedSignaturesOver,
} from "../src/index.ts";
import { publish, signatures, signer, sortedLinksOf } from "./fixtures.ts";

const noteSchema = schema("Note", { text: string() });
const hello = encodeObject(noteSchema, { text: "hello" });
const cardSchema = schema("Card", { name: string() });
const card = encodeObject(cardSchema, { name: "hello" });

const signedNoteSchema = schema("Signed Note", {
  identifier: link(),
  signedIdentity: link<EncodedObject<SignedIdentityData>>(),
  signature: link<EncodedObject<SignatureData>>(),
  object: link(),
  key: link(),
  text: string(),
});

const signedNotesAmong = (verifiedSignatures: Rows<VerifiedSignatureData>) =>
  verifiedSignatures
    .rowsJoinedAt("object", heldBlobs.rowsOf(noteSchema))
    .rowsTaking(signedNoteSchema)
    .fieldAt("identifier", "left", "identifier")
    .fieldAt("signedIdentity", "left", "signedIdentity")
    .fieldAt("signature", "left", "signature")
    .fieldAt("object", "left", "object")
    .fieldAt("key", "left", "key")
    .fieldAt("text", "right", "text")
    .rows();

const signaturesHonoredAsOfArrival = signaturesHonoredAsOfArrivalAmong(verifiedSignaturesOver(heldBlobs));

const envelopeSchema = schema("Envelope", { enclosed: link() });

interface HeldObject {
  readonly link: Link<unknown>;
  readonly blobs: readonly Uint8Array[];
}

const emptyQueryable = () =>
  new CollectionQueryable(new Store(new BlobsBackend(nodeDatabase())), new FunctionTable(peopleFunctions));

async function write(queryable: CollectionQueryable, ...held: readonly HeldObject[]): Promise<void> {
  await queryable.store.commit({
    roots: held.map(({ link }) => link),
    blobs: [...blobsOf(hello), ...blobsOf(card), ...held.flatMap(({ blobs }) => blobs)],
  });
}

async function queryableHolding(...arrivals: readonly (readonly [HeldObject, number])[]): Promise<CollectionQueryable> {
  const queryable = emptyQueryable();
  for (const [held, at] of arrivals) {
    await write(queryable, held);
    await queryable.store.commit(writtenObjectsOf([held.link], at));
  }
  return queryable;
}

async function rowsIn(queryable: CollectionQueryable, collection: Rows<VerifiedSignatureData>) {
  const rows: VerifiedSignatureData[] = [];
  for (const { data } of await queryable
    .sourceAt(await queryable.store.snapshot())
    .rowsInOrderOf(collection.orderedBy(ascending("signature"))))
    rows.push(data);
  return rows;
}

const signaturesIn = async (
  queryable: CollectionQueryable,
  collection: Rows<VerifiedSignatureData> = signaturesHonoredAsOfArrival,
) => (await rowsIn(queryable, collection)).map(({ signature }) => signature.link);

describe("the signatures honored as of when each came, among verified ones", () => {
  const [wallet, laptop, phone] = [signer(eip191), signer(ed25519, 2), signer(ed25519, 3)];
  const chain = async () => {
    const first = await publish(wallet, { agents: [laptop.key, phone.key], at: 1_000 });
    const second = await publish(wallet, { prior: first, agents: [phone.key], at: 2_000 });
    return { first, second, signature: await signatures.sign(hello, laptop, first) };
  };

  it("hold the row of a signature that came before an identity version that takes its key out, as the verified signatures give it", async () => {
    const { first, second, signature } = await chain();
    const queryable = await queryableHolding([first, 1], [signature, 5], [second, 9]);
    expect(await rowsIn(queryable, signaturesHonoredAsOfArrival)).toEqual([
      {
        identifier: new LinkValue(first.identity.identifier),
        signedIdentity: new LinkValue(first.link),
        signature: new LinkValue(signature.link),
        object: new LinkValue(hello.link),
        key: new LinkValue(signature.key.link),
      },
    ]);
    expect(await signaturesIn(queryable, honoredSignaturesAmong(verifiedSignaturesOver(heldBlobs)))).toEqual([]);
  });

  it("hold a signature that came in the closure of what was written before that identity version", async () => {
    const { first, second, signature } = await chain();
    const envelope = encodeObject(envelopeSchema, { enclosed: new LinkValue(signature.link) });
    const enclosing = { link: envelope.link, blobs: [...blobsOf(envelope), ...signature.blobs] };
    expect(await signaturesIn(await queryableHolding([first, 1], [enclosing, 5], [second, 9]))).toEqual([
      signature.link,
    ]);
    expect(await signaturesIn(await queryableHolding([first, 1], [second, 5], [enclosing, 9]))).toEqual([]);
  });

  it("hold none of a signature that came after, though the identity version it carries lists its key", async () => {
    const { first, second, signature } = await chain();
    expect(await signaturesIn(await queryableHolding([first, 1], [second, 5], [signature, 9]))).toEqual([]);
  });

  it("hold none of a signature that came at the same time as that identity version", async () => {
    const { first, second, signature } = await chain();
    expect(await signaturesIn(await queryableHolding([first, 1], [second, 5], [signature, 5]))).toEqual([]);
  });

  it("lose the row of a signature when that identity version comes and nothing says when", async () => {
    const { first, second, signature } = await chain();
    const queryable = await queryableHolding([first, 1], [signature, 5]);
    expect(await signaturesIn(queryable)).toEqual([signature.link]);
    await write(queryable, second);
    expect(await signaturesIn(queryable)).toEqual([]);
    expect(uniformCollectionOf(signaturesHonoredAsOfArrival).isMonotone).toBe(false);
  });

  it("hold, of two signatures by one key, the one that came before an identity version that takes the key out, and not the one that came after", async () => {
    const { first, second, signature } = await chain();
    const later = await signatures.sign(card, laptop, first);
    const queryable = await queryableHolding([first, 1], [signature, 5], [second, 9], [later, 12]);
    expect(await signaturesIn(queryable)).toEqual([signature.link]);
  });

  it("hold, of two identity versions at one `at` that came before, the signatures by a key of the one whose signed identity has the greater link", async () => {
    const first = await publish(wallet, { agents: [laptop.key, phone.key], at: 1_000 });
    const withLaptop = {
      agent: laptop,
      version: await publish(wallet, { prior: first, agents: [laptop.key], at: 2_000 }),
    };
    const withPhone = {
      agent: phone,
      version: await publish(wallet, { prior: first, agents: [phone.key], at: 2_000 }),
    };
    const [lesser, greater] =
      withLaptop.version.link < withPhone.version.link ? [withLaptop, withPhone] : [withPhone, withLaptop];
    const [byLesser, byGreater] = [
      await signatures.sign(hello, lesser.agent, first),
      await signatures.sign(hello, greater.agent, first),
    ];
    const queryable = await queryableHolding(
      [first, 1],
      [greater.version, 2],
      [lesser.version, 3],
      [byLesser, 5],
      [byGreater, 5],
    );
    expect(await signaturesIn(queryable)).toEqual([byGreater.link]);
  });

  it("hold a signature as one that comes in now when nothing says when it came", async () => {
    const { first, second, signature } = await chain();
    const byPhone = await signatures.sign(hello, phone, first);
    const queryable = await queryableHolding([first, 1], [second, 9]);
    await write(queryable, signature, byPhone);
    expect(await signaturesIn(queryable)).toEqual([byPhone.link]);
  });

  it("keep the row of a signature when a later identity version that lists no agents comes after it", async () => {
    const { first, second, signature } = await chain();
    const third = await publish(wallet, { prior: second, at: 3_000 });
    const queryable = await queryableHolding([first, 1], [signature, 5], [second, 9]);
    expect(await signaturesIn(queryable)).toEqual([signature.link]);
    await write(queryable, third);
    await queryable.store.commit(writtenObjectsOf([third.link], 12));
    expect(await signaturesIn(queryable)).toEqual([signature.link]);
  });

  it("hold rows of the verified signatures they are among, and of no other signature that is honored", async () => {
    const published = await publish(wallet, { at: 1_000 });
    const [overNote, overCard] = [
      await signatures.sign(hello, wallet, published),
      await signatures.sign(card, wallet, published),
    ];
    const queryable = await queryableHolding([overNote, 1], [overCard, 1]);
    const amongNoteSignatures = signaturesHonoredAsOfArrivalAmong(verifiedSignaturesOf(noteSchema, heldBlobs));
    expect(await signaturesIn(queryable, amongNoteSignatures)).toEqual([overNote.link]);
    expect(await signaturesIn(queryable)).toEqual(sortedLinksOf([overNote, overCard]));
  });

  it("hold the same signatures of rows that hold what each signs besides as of the verified signatures alone", async () => {
    const { first, second, signature } = await chain();
    const byPhone = await signatures.sign(hello, phone, first);
    const queryable = await queryableHolding([first, 1], [second, 5], [signature, 9], [byPhone, 9]);
    const verifiedNoteSignatures = verifiedSignaturesOf(noteSchema, heldBlobs);
    const amongNotes = signaturesHonoredAsOfArrivalAmong(signedNotesAmong(verifiedNoteSignatures));
    expect(await signaturesIn(queryable, amongNotes)).toEqual([byPhone.link]);
    expect(await signaturesIn(queryable)).toEqual([byPhone.link]);
  });
});
