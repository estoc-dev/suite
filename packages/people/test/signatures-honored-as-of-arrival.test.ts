import { ed25519, eip191, type signatureSchema, type signedIdentitySchema } from "@estoc/identity";
import { type DataObject, encodeObject, Reference, TaggedObject } from "@estoc/object";
import { ascending, FunctionTable, heldBlobs, type Queryable, QueryableSnapshot, type RowQuery } from "@estoc/query";
import { link, schema, string } from "@estoc/schema";
import { BlobsBackend } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import { writtenObjectsOf } from "@estoc/task";
import { describe, expect, it } from "vitest";
import { newRecordStore, wrappedStoreOf } from "../../record/test/stores.ts";
import {
  honoredSignaturesAmong,
  peopleFunctions,
  type SchemaWithVerifiedSignature,
  signaturesHonoredAsOfArrivalAmong,
  type VerifiedSignatureData,
  type verifiedSignatureSchema,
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

const signaturesHonoredAsOfArrival = signaturesHonoredAsOfArrivalAmong(verifiedSignaturesOver(heldBlobs));

const envelopeSchema = schema("Envelope", { enclosed: link() });

type HeldObject = TaggedObject | { readonly object: TaggedObject };

const objectOf = (held: HeldObject): TaggedObject => (held instanceof TaggedObject ? held : held.object);

const emptyQueryable = () =>
  new TableQueryable(
    newRecordStore(new BlobsBackend(nodeMemoryDatabase())),
    nodeMemoryDatabase(),
    new FunctionTable(peopleFunctions),
  );

async function write(queryable: Queryable, ...held: readonly HeldObject[]): Promise<void> {
  await wrappedStoreOf(queryable.store).commit({ roots: held.map(objectOf) });
}

async function queryableHolding(...arrivals: readonly (readonly [HeldObject, number])[]): Promise<Queryable> {
  const queryable = emptyQueryable();
  for (const [held, at] of arrivals) {
    await write(queryable, held);
    await queryable.store.commit({ roots: writtenObjectsOf([objectOf(held)], at) });
  }
  return queryable;
}

async function rowsIn(queryable: Queryable, rows: RowQuery<SchemaWithVerifiedSignature>) {
  const read: VerifiedSignatureData[] = [];
  for (const { data } of await new QueryableSnapshot(queryable, await queryable.store.snapshot()).rowsInOrderOf(
    rows.orderedBy(ascending("signature")),
  ))
    read.push(data);
  return read;
}

const signaturesIn = async (
  queryable: Queryable,
  rows: RowQuery<SchemaWithVerifiedSignature> = signaturesHonoredAsOfArrival,
) => (await rowsIn(queryable, rows)).map(({ signature }) => signature.link);

describe("the signatures honored as of when each came, among verified ones", () => {
  const [wallet, laptop, phone] = [signer(eip191), signer(ed25519, 2), signer(ed25519, 3)];
  const chain = async () => {
    const first = await publish(wallet, { agents: [laptop.publicKey, phone.publicKey], at: 1_000 });
    const second = await publish(wallet, { prior: first, agents: [phone.publicKey], at: 2_000 });
    return { first, second, signature: await signatures.sign(hello, laptop, first) };
  };

  it("hold the row of a signature that came before an identity version that takes its key out, as the verified signatures give it", async () => {
    const { first, second, signature } = await chain();
    const queryable = await queryableHolding([first, 1], [signature, 5], [second, 9]);
    expect(await rowsIn(queryable, signaturesHonoredAsOfArrival)).toEqual([
      {
        identifier: Reference.fromBlob(first.identity.root.object),
        signedIdentity: Reference.fromBlob(first.object),
        signature: Reference.fromBlob(signature.object),
        object: Reference.fromBlob(hello),
        key: Reference.fromBlob(signature.key.object),
      },
    ]);
    expect(await signaturesIn(queryable, honoredSignaturesAmong(verifiedSignaturesOver(heldBlobs)))).toEqual([]);
  });

  it("hold a signature that came in the closure of what was written before that identity version", async () => {
    const { first, second, signature } = await chain();
    const enclosing = encodeObject(envelopeSchema, { enclosed: Reference.fromBlob(signature.object) });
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
  });

  it("hold, of two signatures by one key, the one that came before an identity version that takes the key out, and not the one that came after", async () => {
    const { first, second, signature } = await chain();
    const later = await signatures.sign(card, laptop, first);
    const queryable = await queryableHolding([first, 1], [signature, 5], [second, 9], [later, 12]);
    expect(await signaturesIn(queryable)).toEqual([signature.link]);
  });

  it("hold, of two identity versions at one `at` that came before, the signatures by a key of the one whose signed identity has the greater link", async () => {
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
    await queryable.store.commit({ roots: writtenObjectsOf([third.object], 12) });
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
