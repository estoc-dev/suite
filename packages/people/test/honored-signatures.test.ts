import {
  ascending,
  type CollectionQueryable,
  collectionOf,
  heldBlobs,
  type Source,
  type UniformCollection,
} from "@estoc/collection";
import {
  ed25519,
  eip191,
  type Signature,
  type SignatureData,
  type SignedIdentityData,
  type SignedIdentityObject,
} from "@estoc/identity";
import { blobsOf, type EncodedObject, encodeObject, type Link, LinkValue } from "@estoc/object";
import { link, schema, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import {
  honoredSignaturesAmong,
  peopleIn,
  type VerifiedSignatureData,
  verifiedSignaturesOf,
  verifiedSignaturesOver,
} from "../src/index.ts";
import { publish, queryableHavingSeen, readingOf, signatures, signer, sortedLinksOf } from "./fixtures.ts";

const noteSchema = schema("Note", { text: string() });
const hello = encodeObject(noteSchema, { text: "hello" });
const cardSchema = schema("Card", { name: string() });
const card = encodeObject(cardSchema, { name: "hello" });

const honoredSignatures = honoredSignaturesAmong(verifiedSignaturesOver(heldBlobs));

const signedNoteSchema = schema("Signed Note", {
  identifier: link(),
  signedIdentity: link<EncodedObject<SignedIdentityData>>(),
  signature: link<EncodedObject<SignatureData>>(),
  object: link(),
  key: link(),
  text: string(),
});

const signedNotesAmong = (verifiedSignatures: UniformCollection<VerifiedSignatureData>) =>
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

async function queryableHolding(...held: readonly (Signature | SignedIdentityObject)[]): Promise<CollectionQueryable> {
  const queryable = await queryableHavingSeen();
  await write(queryable, ...held);
  return queryable;
}

async function write(
  queryable: CollectionQueryable,
  ...held: readonly (Signature | SignedIdentityObject)[]
): Promise<void> {
  await queryable.store.commit({
    roots: held.map(({ link }) => link),
    blobs: [...blobsOf(hello), ...blobsOf(card), ...held.flatMap(({ blobs }) => blobs)],
  });
}

async function rowsOfSource(source: Source, collection: UniformCollection<VerifiedSignatureData>) {
  const rows: VerifiedSignatureData[] = [];
  for (const { data } of await source.rowsInOrderOf(collection.orderedBy(ascending("signature")))) rows.push(data);
  return rows;
}

const rowsIn = async (
  queryable: CollectionQueryable,
  collection: UniformCollection<VerifiedSignatureData> = honoredSignatures,
) => rowsOfSource(queryable.sourceAt(await queryable.store.snapshot()), collection);

const signaturesIn = async (queryable: CollectionQueryable, collection?: UniformCollection<VerifiedSignatureData>) =>
  (await rowsIn(queryable, collection)).map(({ signature }) => signature.link);

async function writeCollection(
  queryable: CollectionQueryable,
  ...members: readonly { readonly link: Link<unknown> }[]
): Promise<Link<unknown>> {
  const listed = collectionOf(members.map(({ link }) => link));
  await queryable.store.commit({ roots: [listed.link], blobs: blobsOf(listed) });
  return listed.link;
}

const signaturesInCollection = async (queryable: CollectionQueryable, collection: Link<unknown>) =>
  (await rowsOfSource(await queryable.sourceOfCollection(collection), honoredSignatures)).map(
    ({ signature }) => signature.link,
  );

describe("the honored signatures among verified ones", () => {
  const [wallet, laptop, phone] = [signer(eip191), signer(ed25519, 2), signer(ed25519, 3)];

  it("hold the row of a signature by a key that the current identity version lists, as the verified signatures give it", async () => {
    const first = await publish(wallet, { agents: [laptop.key], at: 1_000 });
    const second = await publish(wallet, { prior: first, agents: [phone.key, laptop.key], at: 2_000 });
    const signature = await signatures.sign(hello, laptop, first);
    expect(await rowsIn(await queryableHolding(second, signature))).toEqual([
      {
        identifier: new LinkValue(first.identity.identifier),
        signedIdentity: new LinkValue(first.link),
        signature: new LinkValue(signature.link),
        object: new LinkValue(hello.link),
        key: new LinkValue(signature.key.link),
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
    expect(await signaturesIn(await queryableHolding(second, byLaptop, byPhone))).toEqual([byPhone.link]);
  });

  it("hold, of two identity versions at one `at`, the signatures by a key of the one whose signed identity has the greater link", async () => {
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
    const queryable = await queryableHolding(greater.version, lesser.version, byLesser, byGreater);
    expect(await signaturesIn(queryable)).toEqual([byGreater.link]);
    const people = peopleIn(await readingOf(queryable));
    expect([await people.honors(byLesser), await people.honors(byGreater)]).toEqual([false, true]);
  });

  it("hold, of a collection that lists a signature and the identity version it carries and no identity, the row of the signature", async () => {
    const published = await publish(wallet, { agents: [laptop.key], at: 1_000 });
    const signature = await signatures.sign(hello, laptop, published);
    const queryable = await queryableHolding(signature);
    const collection = await writeCollection(queryable, signature, published);
    expect(await signaturesInCollection(queryable, collection)).toEqual([signature.link]);
  });

  it("hold, of a collection that lists a signature and a later identity version that lists its key, the row of the signature, though the collection does not list the one it carries", async () => {
    const first = await publish(wallet, { agents: [laptop.key], at: 1_000 });
    const second = await publish(wallet, { prior: first, agents: [laptop.key, phone.key], at: 2_000 });
    const signature = await signatures.sign(hello, laptop, first);
    const queryable = await queryableHolding(second, signature);
    const collection = await writeCollection(queryable, signature, second);
    expect(await signaturesInCollection(queryable, collection)).toEqual([signature.link]);
  });

  it("lose the row of a signature when an identity version that takes its key out comes to the store", async () => {
    const first = await publish(wallet, { agents: [laptop.key, phone.key], at: 1_000 });
    const second = await publish(wallet, { prior: first, agents: [phone.key], at: 2_000 });
    const [byLaptop, byPhone] = [
      await signatures.sign(hello, laptop, first),
      await signatures.sign(hello, phone, first),
    ];
    const queryable = await queryableHolding(byLaptop, byPhone);
    expect(await signaturesIn(queryable)).toEqual(sortedLinksOf([byLaptop, byPhone]));
    await write(queryable, second);
    expect(await signaturesIn(queryable)).toEqual([byPhone.link]);
    expect(honoredSignatures.isMonotone).toBe(false);
  });

  it("hold rows of the verified signatures they are among, and of no other signature that is honored", async () => {
    const published = await publish(wallet, { at: 1_000 });
    const [overNote, overCard] = [
      await signatures.sign(hello, wallet, published),
      await signatures.sign(card, wallet, published),
    ];
    const queryable = await queryableHolding(overNote, overCard);
    const honoredNoteSignatures = honoredSignaturesAmong(verifiedSignaturesOf(noteSchema, heldBlobs));
    expect(await signaturesIn(queryable, honoredNoteSignatures)).toEqual([overNote.link]);
    expect(await signaturesIn(queryable)).toEqual(sortedLinksOf([overNote, overCard]));
  });

  it("hold the same signatures of rows that hold what each signs besides as of the verified signatures alone", async () => {
    const first = await publish(wallet, { agents: [laptop.key, phone.key], at: 1_000 });
    const second = await publish(wallet, { prior: first, agents: [phone.key], at: 2_000 });
    const [byLaptop, byPhone] = [
      await signatures.sign(hello, laptop, first),
      await signatures.sign(hello, phone, first),
    ];
    const queryable = await queryableHolding(second, byLaptop, byPhone);
    const verifiedNoteSignatures = verifiedSignaturesOf(noteSchema, heldBlobs);
    const honoredAmongNotes = honoredSignaturesAmong(signedNotesAmong(verifiedNoteSignatures));
    const notesOfHonored = signedNotesAmong(honoredSignaturesAmong(verifiedNoteSignatures));
    expect(await signaturesIn(queryable, honoredAmongNotes)).toEqual([byPhone.link]);
    expect(await signaturesIn(queryable, notesOfHonored)).toEqual([byPhone.link]);
  });

  it("hold the signatures that the people of the same store honor, of each identifier", async () => {
    const stranger = signer(ed25519, 9);
    const first = await publish(wallet, { agents: [laptop.key, phone.key], at: 1_000 });
    const second = await publish(wallet, { prior: first, agents: [laptop.key], at: 2_000 });
    const branch = await publish(wallet, { prior: first, agents: [phone.key], at: 3_000 });
    const strangerIdentity = await publish(stranger, { at: 1_000 });
    const held = [
      await signatures.sign(hello, laptop, first),
      await signatures.sign(hello, laptop, second),
      await signatures.sign(hello, wallet, second),
      await signatures.sign(hello, phone, branch),
      await signatures.sign(hello, stranger, strangerIdentity),
    ];
    const queryable = await queryableHolding(...held);
    const people = peopleIn(await readingOf(queryable));
    const honored: Signature[] = [];
    for (const signature of held) if (await people.honors(signature)) honored.push(signature);
    expect(honored).toHaveLength(3);
    expect(await signaturesIn(queryable)).toEqual(sortedLinksOf(honored));
  });
});
