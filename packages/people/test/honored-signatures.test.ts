import {
  ed25519,
  eip191,
  type Signature,
  type SignedIdentity,
  type signatureSchema,
  type signedIdentitySchema,
} from "@estoc/identity";
import { type DataObject, encodeObject, LinkValue } from "@estoc/object";
import { ascending, heldBlobs, type Queryable, QueryableSnapshot, type RowQuery } from "@estoc/query";
import { link, schema, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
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
      taking.fieldAt("text", "right", "text"),
    ]);

async function queryableHolding(...held: readonly (Signature | SignedIdentity)[]): Promise<Queryable> {
  const queryable = await queryableHavingSeen();
  await write(queryable, ...held);
  return queryable;
}

async function write(queryable: Queryable, ...held: readonly (Signature | SignedIdentity)[]): Promise<void> {
  await queryable.store.commit({ roots: held.map(({ object }) => object), at: 0 });
}

async function rowsOfSource(source: QueryableSnapshot, rows: RowQuery<SchemaWithVerifiedSignature>) {
  const read: VerifiedSignatureData[] = [];
  for (const { data } of await source.rowsInOrderOf(rows.orderedBy(ascending("signature")))) read.push(data);
  return read;
}

const rowsIn = async (queryable: Queryable, rows: RowQuery<SchemaWithVerifiedSignature> = honoredSignatures) =>
  rowsOfSource(new QueryableSnapshot(queryable, await queryable.store.readHead()), rows);

const signaturesIn = async (queryable: Queryable, rows?: RowQuery<SchemaWithVerifiedSignature>) =>
  (await rowsIn(queryable, rows)).map(({ signature }) => signature.link);

describe("the honored signatures among verified ones", () => {
  const wallet = signer(eip191);

  it("hold the row of a signature once, as the verified signatures give it, however many identity versions of its root are held", async () => {
    const first = await publish(wallet, { at: 1_000 });
    const second = await publish(wallet, { prior: first, at: 2_000 });
    const signature = await signatures.sign(hello, wallet, first);
    expect(await rowsIn(await queryableHolding(second, signature))).toEqual([
      {
        identifier: new LinkValue(first.identity.root.link),
        signedIdentity: new LinkValue(first.link),
        signature: new LinkValue(signature.link),
        object: new LinkValue(hello.link),
      },
    ]);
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
    const signature = await signatures.sign(hello, wallet, await publish(wallet, { at: 1_000 }));
    const queryable = await queryableHolding(signature);
    const verifiedNoteSignatures = verifiedSignaturesOf(noteSchema, heldBlobs);
    const honoredAmongNotes = honoredSignaturesAmong(signedNotesAmong(verifiedNoteSignatures));
    const notesOfHonored = signedNotesAmong(honoredSignaturesAmong(verifiedNoteSignatures));
    expect(await signaturesIn(queryable, honoredAmongNotes)).toEqual([signature.link]);
    expect(await signaturesIn(queryable, notesOfHonored)).toEqual([signature.link]);
  });

  it("hold the signatures that the people of the same store honor, of each identifier", async () => {
    const stranger = signer(ed25519, 9);
    const first = await publish(wallet, { at: 1_000 });
    const second = await publish(wallet, { prior: first, at: 2_000 });
    const held = [
      await signatures.sign(hello, wallet, first),
      await signatures.sign(hello, wallet, second),
      await signatures.sign(hello, stranger, await publish(stranger, { at: 1_000 })),
    ];
    const queryable = await queryableHolding(...held);
    const people = peopleIn(await readingOf(queryable));
    for (const signature of held) expect(await people.honors(signature)).toBe(true);
    expect(await signaturesIn(queryable)).toEqual(sortedLinksOf(held));
  });
});
