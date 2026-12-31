import { ed25519, identityKit, SoftwareSigner } from "@estoc/identity";
import { encodeObject, LinkValue } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { writtenObjectsOf } from "@estoc/task";
import { describe, expect, it } from "vitest";
import { recordedIdentities } from "../src/recorded-identities.ts";
import { dataIn, memoryQueryable } from "./fixtures.ts";

const { identities, signatures } = identityKit;
const signer = (fill: number) => SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(fill));
const ownIdentity = identities.encode(signer(1).publicKey);
const note = encodeObject(schema("Note", { text: string() }), { text: "hello" });

describe("the recorded identities", () => {
  it("hold the link and the key of an Identity that a Written Object among the roots links to, and none of one that came in with a signature", async () => {
    const queryable = memoryQueryable();
    const receivedSignature = await signatures.sign(note, signer(2));
    await queryable.store.commit({
      roots: [receivedSignature.object, ...writtenObjectsOf([ownIdentity.object], 1)],
      at: 0,
    });
    expect(await dataIn(queryable, recordedIdentities)).toEqual([
      { identity: new LinkValue(ownIdentity.link), key: new LinkValue(ownIdentity.key.link) },
    ]);
  });

  it("hold none of what was written that is not an Identity", async () => {
    const queryable = memoryQueryable();
    await queryable.store.commit({ roots: writtenObjectsOf([ownIdentity.key.object, note], 1), at: 0 });
    expect(await dataIn(queryable, recordedIdentities)).toEqual([]);
  });
});
