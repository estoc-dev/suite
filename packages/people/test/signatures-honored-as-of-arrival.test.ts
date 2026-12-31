import { eip191, type signatureSchema, type signedIdentitySchema } from "@estoc/identity";
import { type DataObject, encodeObject, LinkValue, TaggedObject } from "@estoc/object";
import {
  ascending,
  FunctionTable,
  heldBlobs,
  type Queryable,
  QueryableSnapshot,
  type QueryInput,
  type RowQuery,
} from "@estoc/query";
import { link, schema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import { describe, expect, it } from "vitest";
import { inputTellingNoArrival } from "../../query/test/inputs.ts";
import { readRows } from "../../query/test/read-rows.ts";
import {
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

const signaturesHonoredAsOfArrival = signaturesHonoredAsOfArrivalAmong(verifiedSignaturesOver(heldBlobs));

const envelopeSchema = schema("Envelope", { enclosed: link() });

type HeldObject = TaggedObject | { readonly object: TaggedObject };

const objectOf = (held: HeldObject): TaggedObject => (held instanceof TaggedObject ? held : held.object);

const emptyQueryable = () =>
  new TableQueryable(
    new Store(new BlobsBackend(nodeMemoryDatabase())),
    nodeMemoryDatabase(),
    new FunctionTable(peopleFunctions),
  );

async function write(queryable: Queryable, at: number, ...held: readonly HeldObject[]): Promise<void> {
  await queryable.store.commit({ roots: held.map(objectOf), at });
}

async function queryableHolding(...batches: readonly (readonly [HeldObject, number])[]): Promise<Queryable> {
  const queryable = emptyQueryable();
  for (const [held, at] of batches) await write(queryable, at, held);
  return queryable;
}

async function rowsIn(queryable: Queryable, rows: RowQuery<SchemaWithVerifiedSignature>) {
  const read: VerifiedSignatureData[] = [];
  for (const { data } of await new QueryableSnapshot(queryable, await queryable.store.readHead()).rowsInOrderOf(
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
  const wallet = signer(eip191);

  it("hold the row of a signature once, as the verified signatures give it, however many identity versions of its root came before and after it", async () => {
    const first = await publish(wallet, { at: 1_000 });
    const second = await publish(wallet, { prior: first, at: 2_000 });
    const third = await publish(wallet, { prior: second, at: 3_000 });
    const signature = await signatures.sign(hello, wallet, first);
    const queryable = await queryableHolding([first, 1], [second, 3], [signature, 5], [third, 9]);
    expect(await rowsIn(queryable, signaturesHonoredAsOfArrival)).toEqual([
      {
        identifier: new LinkValue(first.identity.root.link),
        signedIdentity: new LinkValue(first.link),
        signature: new LinkValue(signature.link),
        object: new LinkValue(hello.link),
      },
    ]);
  });

  it("hold a signature that brought the identity version it carries, in its own closure or in that of what encloses it", async () => {
    const signature = await signatures.sign(hello, wallet, await publish(wallet, { at: 1_000 }));
    const enclosing = encodeObject(envelopeSchema, { enclosed: signature.object });
    expect(await signaturesIn(await queryableHolding([signature, 1]))).toEqual([signature.link]);
    expect(await signaturesIn(await queryableHolding([enclosing, 1]))).toEqual([signature.link]);
  });

  it("hold a signature that came after its identity version, though the clock gave its batch an earlier time", async () => {
    const published = await publish(wallet, { at: 1_000 });
    const signature = await signatures.sign(hello, wallet, published);
    expect(await signaturesIn(await queryableHolding([published, 9], [signature, 5]))).toEqual([signature.link]);
  });

  it("hold none of an input that tells no arrival", async () => {
    const signature = await signatures.sign(hello, wallet, await publish(wallet, { at: 1_000 }));
    const snapshot = await (await queryableHolding([signature, 1])).store.readHead();
    const signaturesReadByAnotherStore = async (input: QueryInput) =>
      (await readRows(emptyQueryable().readsOf(input), signaturesHonoredAsOfArrival)).map(({ link }) => link);
    expect(await signaturesReadByAnotherStore(snapshot)).toHaveLength(1);
    expect(await signaturesReadByAnotherStore(inputTellingNoArrival(snapshot))).toEqual([]);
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
    const signature = await signatures.sign(hello, wallet, await publish(wallet, { at: 1_000 }));
    const queryable = await queryableHolding([signature, 1]);
    const verifiedNoteSignatures = verifiedSignaturesOf(noteSchema, heldBlobs);
    const amongNotes = signaturesHonoredAsOfArrivalAmong(signedNotesAmong(verifiedNoteSignatures));
    expect(await signaturesIn(queryable, amongNotes)).toEqual([signature.link]);
    expect(await signaturesIn(queryable)).toEqual([signature.link]);
  });
});
