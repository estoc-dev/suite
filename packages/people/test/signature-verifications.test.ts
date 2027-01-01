import { ed25519, eip191, identitySchema, type signatureSchema } from "@estoc/identity";
import { type DataObject, encodeObject, type Link } from "@estoc/object";
import { heldBlobs, type Queryable, QueryableSnapshot } from "@estoc/query";
import { bytes, schema, string } from "@estoc/schema";
import { BlobsBackend } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { describe, expect, it } from "vitest";
import { readRows } from "../../query/test/read-rows.ts";
import { receiveObject, recordAt } from "../../task/test/hosts.ts";
import { signatureVerificationSchema, verifiedSignaturesOver } from "../src/index.ts";
import { recordedSignatureVerifications, unansweredSignatures } from "../src/signature-verifications.ts";
import {
  hostOver,
  queryableHolding,
  queryableHoldingUnanswered,
  retargetSignature,
  signatures,
  signer,
} from "./fixtures.ts";

const noteSchema = schema("Note", { text: string() });
const note = encodeObject(noteSchema, { text: "signed" });
const otherNote = encodeObject(noteSchema, { text: "not signed" });
const signature = await signatures.sign(note, signer(ed25519));
const brokenSignature = retargetSignature(signature, otherNote);

const unreadKey = encodeObject(schema("a scheme of later", { publicKey: bytes() }), { publicKey: new Uint8Array(32) });
const signatureInUnreadKey = encodeObject(signatures.schema, {
  identity: encodeObject(identitySchema, { key: unreadKey }),
  object: note,
  signature: new Uint8Array(64),
});

const verificationOf = (signature: DataObject<typeof signatureSchema>, isVerified: boolean) =>
  encodeObject(signatureVerificationSchema, { signature, isVerified });

const readHeadName = async ({ store }: Queryable) => (await store.readHead()).readName();

interface SignatureReading {
  readonly verified: Link<unknown>[];
  readonly answers: (readonly [signature: Link<unknown>, isVerified: boolean])[];
  readonly unanswered: Link<unknown>[];
}

async function readSignatures(queryable: Queryable, head = queryable.store.readHead()): Promise<SignatureReading> {
  const snapshot = new QueryableSnapshot(queryable, await head);
  const verified = await readRows(snapshot, verifiedSignaturesOver(heldBlobs));
  const answers = await readRows(snapshot, recordedSignatureVerifications);
  const unanswered = await readRows(snapshot, unansweredSignatures);
  return {
    verified: verified.map(({ data }) => data.signature.link),
    answers: answers.map(({ data }) => [data.signature.link, data.isVerified]),
    unanswered: unanswered.map(({ link }) => link),
  };
}

describe("a store that receives an object at a host of the services", () => {
  it.each([
    ["ed25519", ed25519],
    ["eip191", eip191],
  ])("gives the row of a Signature by a key in %s from the first head that holds the Signature", async (_, scheme) => {
    const { object } = await signatures.sign(note, signer(scheme));
    const queryable = await queryableHoldingUnanswered([]);
    const nextHead = queryable.store.readHeadOtherThan(await readHeadName(queryable), new AbortController().signal);
    await receiveObject(hostOver(queryable), object);
    expect(await readSignatures(queryable, nextHead)).toEqual({
      verified: [object.link],
      answers: [[object.link, true]],
      unanswered: [],
    });
  });

  it("records of a Signature that does not verify that it does not, and gives no row of it", async () => {
    const queryable = await queryableHoldingUnanswered([]);
    await receiveObject(hostOver(queryable), brokenSignature);
    expect(await readSignatures(queryable)).toEqual({
      verified: [],
      answers: [[brokenSignature.link, false]],
      unanswered: [],
    });
  });

  it("records the same answer to a Signature that comes in again", async () => {
    const queryable = await queryableHoldingUnanswered([]);
    await receiveObject(hostOver(queryable), signature.object);
    const headName = await readHeadName(queryable);
    await receiveObject(hostOver(queryable), signature.object);
    expect(await readHeadName(queryable)).toBe(headName);
  });

  it.each([
    ["verifies, of one that does not", brokenSignature, true, { verified: [], isVerified: false }],
    [
      "does not verify, of one that does",
      signature.object,
      false,
      { verified: [signature.object.link], isVerified: true },
    ],
  ])(
    "takes no account of a Signature Verification that came in and says that a Signature %s",
    async (_, claimed, isClaimedVerified, { verified, isVerified }) => {
      const queryable = await queryableHoldingUnanswered([]);
      await receiveObject(hostOver(queryable), verificationOf(claimed, isClaimedVerified));
      expect(await readSignatures(queryable)).toEqual({
        verified,
        answers: [[claimed.link, isVerified]],
        unanswered: [],
      });
    },
  );

  it("records no answer to a Signature whose key it does not read, and the answers to the others that came with it", async () => {
    const queryable = await queryableHoldingUnanswered([]);
    await recordAt(hostOver(queryable), async () => ({
      output: undefined,
      roots: [signatureInUnreadKey, signature.object],
    }));
    expect(await readSignatures(queryable)).toEqual({
      verified: [signature.object.link],
      answers: [[signature.object.link, true]],
      unanswered: [signatureInUnreadKey.link],
    });
  });
});

describe("a store that holds Signatures with no answer", () => {
  it("gives no row of them until a host of the services answers what is held", async () => {
    const queryable = await queryableHoldingUnanswered([signature.object, brokenSignature]);
    expect(await readSignatures(queryable)).toMatchObject({ verified: [], answers: [] });
    await hostOver(queryable).answerHeldRequests();
    const { verified, answers, unanswered } = await readSignatures(queryable);
    expect(verified).toEqual([signature.object.link]);
    expect(new Map(answers)).toEqual(
      new Map([
        [signature.object.link, true],
        [brokenSignature.link, false],
      ]),
    );
    expect(unanswered).toEqual([]);
  });

  it("fails the host that answers where it fails to read a key, and records the answer once it reads the key", async () => {
    const readError = new Error("the disk is gone");
    let isFailing = false;
    const keyLink = signature.identity.key.link;
    const backend = new (class extends BlobsBackend {
      override async get(link: Link<unknown>) {
        if (isFailing && link === keyLink) throw readError;
        return super.get(link);
      }
    })(nodeMemoryDatabase());
    const queryable = await queryableHoldingUnanswered([signature.object], backend);
    const headName = await readHeadName(queryable);
    // why: the first reading fills the tables from what the Signatures lead to, and it is the reading for the answer that
    // is to fail.
    expect((await readSignatures(queryable)).unanswered).toEqual([signature.object.link]);

    isFailing = true;
    await expect(hostOver(queryable).answerHeldRequests()).rejects.toBe(readError);
    expect(await readHeadName(queryable)).toBe(headName);

    isFailing = false;
    await hostOver(queryable).answerHeldRequests();
    expect(await readSignatures(queryable)).toEqual({
      verified: [signature.object.link],
      answers: [[signature.object.link, true]],
      unanswered: [],
    });
  });

  it("is left as it is where each Signature it holds has an answer or has a key that is not read", async () => {
    const queryable = await queryableHolding([signature.object, brokenSignature, signatureInUnreadKey]);
    const headName = await readHeadName(queryable);
    await hostOver(queryable).answerHeldRequests();
    expect(await readHeadName(queryable)).toBe(headName);
  });
});
