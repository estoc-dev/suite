import {
  ed25519,
  eip191,
  type Signature,
  type SignedIdentity,
  type signatureSchema,
  type signedIdentitySchema,
} from "@estoc/identity";
import { type DataObject, encodeObject, Reference } from "@estoc/object";
import { ascending, heldBlobs, type Queryable, QueryableSnapshot, type RowQuery } from "@estoc/query";
import { link, schema, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import { wrappedStoreOf } from "../../record/test/stores.ts";
import {
  honoredSignaturesAmong,
  peopleIn,
  type SchemaWithVerifiedSignature,
  type VerifiedSignatureData,
  type verifiedSignatureSchema,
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
  signedIdentity: link<DataObject<typeof signedIdentitySchema>>(),
  signature: link<DataObject<typeof signatureSchema>>(),
  object: link(),
  key: link(),
  text: string(),
});

const signedNotesAmong = (verifiedSignatures: RowQuery<typeof verifiedSignatureSchema>) =>
  verifiedSignatures
    .rowsJoinedAt("object", heldBlobs.rowsOf(noteSchema))
    .rowsTaking(signedNoteSchema, (taking) => [
      taking.fieldAt("identifier", "left", "identifier"),
      taking.fieldAt("signedIdentity", "left", "signedIdentity"),
      taking.fieldAt("signature", "left", "signature"),
      taking.fieldAt("object", "left", "object"),
      taking.fieldAt("key", "left", "key"),
      taking.fieldAt("text", "right", "text"),
    ]);

async function queryableHolding(...held: readonly (Signature | SignedIdentity)[]): Promise<Queryable> {
  const queryable = await queryableHavingSeen();
  await write(queryable, ...held);
  return queryable;
}

async function write(queryable: Queryable, ...held: readonly (Signature | SignedIdentity)[]): Promise<void> {
  await wrappedStoreOf(queryable.store).commit({ roots: held.map(({ object }) => object) });
}

async function rowsOfSource(source: QueryableSnapshot, rows: RowQuery<SchemaWithVerifiedSignature>) {
  const read: VerifiedSignatureData[] = [];
  for (const { data } of await source.rowsInOrderOf(rows.orderedBy(ascending("signature")))) read.push(data);
  return read;
}

const rowsIn = async (queryable: Queryable, rows: RowQuery<SchemaWithVerifiedSignature> = honoredSignatures) =>
  rowsOfSource(new QueryableSnapshot(queryable, await queryable.store.snapshot()), rows);

const signaturesIn = async (queryable: Queryable, rows?: RowQuery<SchemaWithVerifiedSignature>) =>
  (await rowsIn(queryable, rows)).map(({ signature }) => signature.link);

describe("the honored signatures among verified ones", () => {
  const [wallet, laptop, phone] = [signer(eip191), signer(ed25519, 2), signer(ed25519, 3)];

  it("hold the row of a signature by a key that the current identity version lists, as the verified signatures give it", async () => {
    const first = await publish(wallet, { agents: [laptop.publicKey], at: 1_000 });
    const second = await publish(wallet, { prior: first, agents: [phone.publicKey, laptop.publicKey], at: 2_000 });
    const signature = await signatures.sign(hello, laptop, first);
    expect(await rowsIn(await queryableHolding(second, signature))).toEqual([
      {
        identifier: Reference.fromBlob(first.identity.root.object),
        signedIdentity: Reference.fromBlob(first.object),
        signature: Reference.fromBlob(signature.object),
        object: Reference.fromBlob(hello),
        key: Reference.fromBlob(signature.key.object),
      },
    ]);
  });

  it("hold none of a signature by a key that the current identity version no longer lists", async () => {
    const first = await publish(wallet, { agents: [laptop.publicKey, phone.publicKey], at: 1_000 });
    const second = await publish(wallet, { prior: first, agents: [phone.publicKey], at: 2_000 });
    const [byLaptop, byPhone] = [
      await signatures.sign(hello, laptop, first),
      await signatures.sign(hello, phone, first),
    ];
    expect(await signaturesIn(await queryableHolding(second, byLaptop, byPhone))).toEqual([byPhone.link]);
  });

  it("hold, of two identity versions at one `at`, the signatures by a key of the one whose signed identity has the greater link", async () => {
    const first = await publish(wallet, { agents: [laptop.publicKey, phone.publicKey], at: 1_000 });
    const withLaptop = {
      agent: laptop,
      version: await publish(wallet, { prior: first, agents: [laptop.publicKey], at: 2_000 }),
    };
    const withPhone = {
      agent: phone,
      version: await publish(wallet, { prior: first, agents: [phone.publicKey], at: 2_000 }),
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

  it("lose the row of a signature when an identity version that takes its key out comes to the store", async () => {
    const first = await publish(wallet, { agents: [laptop.publicKey, phone.publicKey], at: 1_000 });
    const second = await publish(wallet, { prior: first, agents: [phone.publicKey], at: 2_000 });
    const [byLaptop, byPhone] = [
      await signatures.sign(hello, laptop, first),
      await signatures.sign(hello, phone, first),
    ];
    const queryable = await queryableHolding(byLaptop, byPhone);
    expect(await signaturesIn(queryable)).toEqual(sortedLinksOf([byLaptop, byPhone]));
    await write(queryable, second);
    expect(await signaturesIn(queryable)).toEqual([byPhone.link]);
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
    const first = await publish(wallet, { agents: [laptop.publicKey, phone.publicKey], at: 1_000 });
    const second = await publish(wallet, { prior: first, agents: [phone.publicKey], at: 2_000 });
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
    const first = await publish(wallet, { agents: [laptop.publicKey, phone.publicKey], at: 1_000 });
    const second = await publish(wallet, { prior: first, agents: [laptop.publicKey], at: 2_000 });
    const branch = await publish(wallet, { prior: first, agents: [phone.publicKey], at: 3_000 });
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
