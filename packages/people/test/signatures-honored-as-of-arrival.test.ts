import { ed25519, eip191, type Signature, type SignedIdentityObject } from "@estoc/identity";
import { blobsOf, encodeObject, LinkValue } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import {
  arrivalFunctions,
  earliestArrivalsOf,
  FunctionTable,
  heldBlobs,
  linkedBlob,
  memberObjectOf,
  SqliteBackend,
  Store,
  type UniformCollection,
  writtenObjectsOf,
} from "@estoc/store";
import { nodeDatabases } from "@estoc/store/node";
import { describe, expect, it } from "vitest";
import {
  honoredSignaturesAmong,
  peopleFunctions,
  signaturesHonoredAsOfArrivalAmong,
  type VerifiedSignatureData,
  verifiedSignaturesOf,
  verifiedSignaturesOver,
} from "../src/index.ts";
import { publish, signatures, signedIdentities, signer, sortedLinksOf } from "./fixtures.ts";

const noteSchema = schema("Note", { text: string() });
const hello = encodeObject(noteSchema, { text: "hello" });
const cardSchema = schema("Card", { name: string() });
const card = encodeObject(cardSchema, { name: "hello" });

const earliestArrivals = earliestArrivalsOf(signedIdentities.schema);
const signaturesHonoredAsOfArrival = signaturesHonoredAsOfArrivalAmong(
  verifiedSignaturesOver(heldBlobs),
  earliestArrivals,
);

type Held = Signature | SignedIdentityObject;

const emptyStore = () =>
  new Store(new SqliteBackend(nodeDatabases()), new FunctionTable([...arrivalFunctions, ...peopleFunctions]));

async function write(store: Store, ...held: readonly Held[]): Promise<void> {
  await store.write({
    roots: held.map(({ link }) => link),
    blobs: [...blobsOf(hello), ...blobsOf(card), ...held.flatMap(({ blobs }) => blobs)],
  });
}

/** Each is written and recorded as written at the time it is given with, in the order given. */
async function storeHolding(...arrivals: readonly (readonly [Held, number])[]): Promise<Store> {
  const store = emptyStore();
  for (const [held, at] of arrivals) {
    await write(store, held);
    await store.record(writtenObjectsOf([held.link], at));
  }
  return store;
}

async function rowsIn(store: Store, collection: UniformCollection<VerifiedSignatureData>) {
  const rows: VerifiedSignatureData[] = [];
  for await (const { data } of collection.boundTo(await store.snapshot()).orderedBy("signature")) rows.push(data);
  return rows;
}

const signaturesIn = async (
  store: Store,
  collection: UniformCollection<VerifiedSignatureData> = signaturesHonoredAsOfArrival,
) => (await rowsIn(store, collection)).map(({ signature }) => signature.link);

describe("the signatures honored as of when each came, among verified ones", () => {
  const [wallet, laptop, phone] = [signer(eip191), signer(ed25519, 2), signer(ed25519, 3)];
  const chain = async () => {
    const first = await publish(wallet, { agents: [laptop.key, phone.key], at: 1_000 });
    const second = await publish(wallet, { prior: first, agents: [phone.key], at: 2_000 });
    return { first, second, signature: await signatures.sign(hello, laptop, first) };
  };

  it("hold the row of a signature that came before an identity version that takes its key out, as the verified signatures give it", async () => {
    const { first, second, signature } = await chain();
    const store = await storeHolding([first, 1], [signature, 5], [second, 9]);
    expect(await rowsIn(store, signaturesHonoredAsOfArrival)).toEqual([
      {
        identifier: new LinkValue(first.identity.identifier),
        signature: new LinkValue(signature.link),
        object: new LinkValue(hello.link),
      },
    ]);
    expect(await signaturesIn(store, honoredSignaturesAmong(verifiedSignaturesOver(heldBlobs)))).toEqual([]);
  });

  it("hold none of a signature that came after, though the identity version it carries lists its key", async () => {
    const { first, second, signature } = await chain();
    expect(await signaturesIn(await storeHolding([first, 1], [second, 5], [signature, 9]))).toEqual([]);
  });

  it("hold none of a signature that came at the same time as that identity version", async () => {
    const { first, second, signature } = await chain();
    expect(await signaturesIn(await storeHolding([first, 1], [second, 5], [signature, 5]))).toEqual([]);
  });

  it("hold none of a signature when nothing says when that identity version came", async () => {
    const { first, second, signature } = await chain();
    const store = await storeHolding([first, 1], [signature, 5]);
    await write(store, second);
    expect(await signaturesIn(store)).toEqual([]);
  });

  it("hold none of a signature that a crisis that came after it cuts", async () => {
    const { first, signature } = await chain();
    const crisis = await publish(wallet, { prior: first, agents: [laptop.key], isCrisis: true, at: 2_000 });
    const byCrisis = await signatures.sign(hello, laptop, crisis);
    const store = await storeHolding([first, 1], [signature, 5], [crisis, 9], [byCrisis, 9]);
    expect(await signaturesIn(store)).toEqual([byCrisis.link]);
  });

  it("hold a signature as one that comes in now when nothing says when it came", async () => {
    const { first, second, signature } = await chain();
    const byPhone = await signatures.sign(hello, phone, first);
    const store = await storeHolding([first, 1], [second, 9]);
    await write(store, signature, byPhone);
    expect(await signaturesIn(store)).toEqual([byPhone.link]);
  });

  it("lose the row of a signature when a crisis comes to the store, and of none when an identity version that takes its key out does", async () => {
    const { first, second, signature } = await chain();
    const store = await storeHolding([first, 1], [signature, 5]);
    expect(await signaturesIn(store)).toEqual([signature.link]);
    await write(store, second);
    await store.record(writtenObjectsOf([second.link], 9));
    expect(await signaturesIn(store)).toEqual([signature.link]);
    const crisis = await publish(wallet, { prior: second, isCrisis: true, at: 3_000 });
    await write(store, crisis);
    await store.record(writtenObjectsOf([crisis.link], 12));
    expect(await signaturesIn(store)).toEqual([]);
    expect(signaturesHonoredAsOfArrival.isMonotone).toBe(false);
  });

  it("hold rows of the verified signatures they are among, and of no other signature that is honored", async () => {
    const published = await publish(wallet, { at: 1_000 });
    const [overNote, overCard] = [
      await signatures.sign(hello, wallet, published),
      await signatures.sign(card, wallet, published),
    ];
    const store = await storeHolding([overNote, 1], [overCard, 1]);
    const amongNoteSignatures = signaturesHonoredAsOfArrivalAmong(
      verifiedSignaturesOf(noteSchema, heldBlobs),
      earliestArrivals,
    );
    expect(await signaturesIn(store, amongNoteSignatures)).toEqual([overNote.link]);
    expect(await signaturesIn(store)).toEqual(sortedLinksOf([overNote, overCard]));
  });

  it("hold the same signatures of rows joined to what each signs as of the rows before they are joined", async () => {
    const { first, second, signature } = await chain();
    const byPhone = await signatures.sign(hello, phone, first);
    const store = await storeHolding([first, 1], [second, 5], [signature, 9], [byPhone, 9]);
    const verifiedNoteSignatures = verifiedSignaturesOf(noteSchema, heldBlobs);
    const notes = linkedBlob.rowsTaking(noteSchema, { text: memberObjectOf(noteSchema).field("text") });
    const amongJoined = signaturesHonoredAsOfArrivalAmong(
      verifiedNoteSignatures.rowsJoinedAt("object", notes),
      earliestArrivals,
    );
    expect(await signaturesIn(store, amongJoined)).toEqual([byPhone.link]);
    expect(await signaturesIn(store)).toEqual([byPhone.link]);
  });
});
