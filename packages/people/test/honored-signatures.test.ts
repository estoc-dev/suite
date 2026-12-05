import { ed25519, eip191, type Signature, type SignedIdentityObject } from "@estoc/identity";
import { blobsOf, encodeObject, LinkValue } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { heldBlobs, linkedBlob, memberObjectOf, type Store, type UniformCollection } from "@estoc/store";
import { describe, expect, it } from "vitest";
import {
  honoredSignaturesAmong,
  peopleIn,
  type VerifiedSignatureData,
  verifiedSignaturesOf,
  verifiedSignaturesOver,
} from "../src/index.ts";
import { publish, readingOf, signatures, signer, sortedLinksOf, storeHavingSeen } from "./fixtures.ts";

const noteSchema = schema("Note", { text: string() });
const hello = encodeObject(noteSchema, { text: "hello" });
const cardSchema = schema("Card", { name: string() });
const card = encodeObject(cardSchema, { name: "hello" });

const honoredSignatures = honoredSignaturesAmong(verifiedSignaturesOver(heldBlobs));

async function storeHolding(...held: readonly (Signature | SignedIdentityObject)[]): Promise<Store> {
  const store = await storeHavingSeen();
  await write(store, ...held);
  return store;
}

async function write(store: Store, ...held: readonly (Signature | SignedIdentityObject)[]): Promise<void> {
  await store.commit({
    roots: held.map(({ link }) => link),
    blobs: [...blobsOf(hello), ...blobsOf(card), ...held.flatMap(({ blobs }) => blobs)],
  });
}

async function rowsIn(store: Store, collection: UniformCollection<VerifiedSignatureData> = honoredSignatures) {
  const rows: VerifiedSignatureData[] = [];
  for await (const { data } of collection.boundTo(await store.snapshot()).orderedBy("signature")) rows.push(data);
  return rows;
}

const signaturesIn = async (store: Store, collection?: UniformCollection<VerifiedSignatureData>) =>
  (await rowsIn(store, collection)).map(({ signature }) => signature.link);

describe("the honored signatures among verified ones", () => {
  const [wallet, laptop, phone] = [signer(eip191), signer(ed25519, 2), signer(ed25519, 3)];

  it("hold the row of a signature by a key that the current identity version lists, as the verified signatures give it", async () => {
    const first = await publish(wallet, { agents: [laptop.key], at: 1_000 });
    const second = await publish(wallet, { prior: first, agents: [phone.key, laptop.key], at: 2_000 });
    const signature = await signatures.sign(hello, laptop, first);
    expect(await rowsIn(await storeHolding(second, signature))).toEqual([
      {
        identifier: new LinkValue(first.identity.identifier),
        signedIdentity: new LinkValue(first.link),
        signature: new LinkValue(signature.link),
        object: new LinkValue(hello.link),
      },
    ]);
  });

  it("hold none of a signature by a key that the current identity version no longer lists", async () => {
    const first = await publish(wallet, { agents: [laptop.key, phone.key], at: 1_000 });
    const second = await publish(wallet, { prior: first, agents: [phone.key], at: 2_000 });
    const [byLaptop, byPhone] = [
      await signatures.sign(hello, laptop, first),
      await signatures.sign(hello, phone, first),
    ];
    expect(await signaturesIn(await storeHolding(second, byLaptop, byPhone))).toEqual([byPhone.link]);
  });

  it("hold none of a signature that carries an identity version before a crisis", async () => {
    const first = await publish(wallet, { agents: [laptop.key], at: 1_000 });
    const crisis = await publish(wallet, { prior: first, agents: [laptop.key], isCrisis: true, at: 2_000 });
    const [before, after] = [await signatures.sign(hello, laptop, first), await signatures.sign(hello, laptop, crisis)];
    expect(await signaturesIn(await storeHolding(crisis, before, after))).toEqual([after.link]);
  });

  it("lose the row of a signature when an identity version that takes its key out comes to the store", async () => {
    const first = await publish(wallet, { agents: [laptop.key, phone.key], at: 1_000 });
    const second = await publish(wallet, { prior: first, agents: [phone.key], at: 2_000 });
    const [byLaptop, byPhone] = [
      await signatures.sign(hello, laptop, first),
      await signatures.sign(hello, phone, first),
    ];
    const store = await storeHolding(byLaptop, byPhone);
    expect(await signaturesIn(store)).toEqual(sortedLinksOf([byLaptop, byPhone]));
    await write(store, second);
    expect(await signaturesIn(store)).toEqual([byPhone.link]);
    expect(honoredSignatures.isMonotone).toBe(false);
  });

  it("hold rows of the verified signatures they are among, and of no other signature that is honored", async () => {
    const published = await publish(wallet, { at: 1_000 });
    const [overNote, overCard] = [
      await signatures.sign(hello, wallet, published),
      await signatures.sign(card, wallet, published),
    ];
    const store = await storeHolding(overNote, overCard);
    const honoredNoteSignatures = honoredSignaturesAmong(verifiedSignaturesOf(noteSchema, heldBlobs));
    expect(await signaturesIn(store, honoredNoteSignatures)).toEqual([overNote.link]);
    expect(await signaturesIn(store)).toEqual(sortedLinksOf([overNote, overCard]));
  });

  it("hold the same signatures of rows joined to what each signs as of the rows before they are joined", async () => {
    const first = await publish(wallet, { agents: [laptop.key, phone.key], at: 1_000 });
    const second = await publish(wallet, { prior: first, agents: [phone.key], at: 2_000 });
    const [byLaptop, byPhone] = [
      await signatures.sign(hello, laptop, first),
      await signatures.sign(hello, phone, first),
    ];
    const store = await storeHolding(second, byLaptop, byPhone);
    const verifiedNoteSignatures = verifiedSignaturesOf(noteSchema, heldBlobs);
    const notes = linkedBlob.rowsTaking(noteSchema, { text: memberObjectOf(noteSchema).field("text") });
    const honoredAmongJoined = honoredSignaturesAmong(verifiedNoteSignatures.rowsJoinedAt("object", notes));
    const honoredThenJoined = honoredSignaturesAmong(verifiedNoteSignatures).rowsJoinedAt("object", notes);
    expect(await signaturesIn(store, honoredAmongJoined)).toEqual([byPhone.link]);
    expect(await signaturesIn(store, honoredThenJoined)).toEqual([byPhone.link]);
  });

  it("hold the signatures that the people of the same store honor, of each identifier", async () => {
    const stranger = signer(ed25519, 9);
    const first = await publish(wallet, { agents: [laptop.key, phone.key], at: 1_000 });
    const crisis = await publish(wallet, { prior: first, agents: [laptop.key], isCrisis: true, at: 2_000 });
    const branch = await publish(wallet, { prior: first, agents: [phone.key], at: 3_000 });
    const strangerIdentity = await publish(stranger, { at: 1_000 });
    const held = [
      await signatures.sign(hello, laptop, first),
      await signatures.sign(hello, laptop, crisis),
      await signatures.sign(hello, wallet, crisis),
      await signatures.sign(hello, phone, branch),
      await signatures.sign(hello, stranger, strangerIdentity),
    ];
    const store = await storeHolding(...held);
    const people = peopleIn(await readingOf(store));
    const honored: Signature[] = [];
    for (const signature of held) if (await people.honors(signature)) honored.push(signature);
    expect(honored).toHaveLength(3);
    expect(await signaturesIn(store)).toEqual(sortedLinksOf(honored));
  });
});
