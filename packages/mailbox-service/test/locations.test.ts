import type { CollectionQueryable } from "@estoc/collection";
import { ed25519 } from "@estoc/identity";
import { encodeObject, type Link, LinkValue, linkOf, ObjectValue, objectFormat } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import { locations, serviceSchema } from "../src/index.ts";
import { actorOf, dataOf, memoryQueryable, publish, signatures, signer, unverifiedSignatureOver } from "./fixtures.ts";

const noteSchema = schema("Note", { text: string() });
const note = encodeObject(noteSchema, { text: "signed" });
const service = encodeObject(serviceSchema, { origin: "https://mail.example", at: 5_000, offers: [] });
const misfit = objectFormat.encode(new ObjectValue(serviceSchema.link, { at: "soon" }));
const signedBlobs = [note.bytes, service.bytes, misfit, ...noteSchema.blobs, ...serviceSchema.blobs];

async function queryableHolding(
  roots: readonly Link<unknown>[],
  blobs: readonly Uint8Array[],
): Promise<CollectionQueryable> {
  const queryable = memoryQueryable();
  await queryable.store.commit({ roots, blobs: [...blobs, ...signedBlobs, ...signatures.schema.blobs] });
  return queryable;
}

const locationsIn = async (queryable: CollectionQueryable) =>
  dataOf(locations.boundTo(queryable.collectionOf(await queryable.store.snapshot())));

describe("the locations", () => {
  it("hold the identifier that signed a Service, its at and the Signature, and none of a Signature over anything else", async () => {
    const actor = await actorOf(signer(ed25519, 41));
    const [serviceSignature, noteSignature] = [await actor.sign(service), await actor.sign(note)];
    const queryable = await queryableHolding(
      [serviceSignature.link, noteSignature.link],
      [...serviceSignature.blobs, ...noteSignature.blobs],
    );
    expect(await locationsIn(queryable)).toEqual([
      { identifier: new LinkValue(actor.identifier), at: 5_000, service: new LinkValue(serviceSignature.link) },
    ]);
  });

  it("hold none of a Service signed that does not fit its schema", async () => {
    const misfitSignature = await (await actorOf(signer(ed25519, 42))).sign({ link: linkOf(misfit) });
    const queryable = await queryableHolding([misfitSignature.link], misfitSignature.blobs);
    expect(await locationsIn(queryable)).toEqual([]);
  });

  it("hold none of a Signature over a Service that does not verify", async () => {
    const unverifiedSignature = await unverifiedSignatureOver(service.link, signer(ed25519, 43));
    const queryable = await queryableHolding([unverifiedSignature.link], unverifiedSignature.blobs);
    expect(await locationsIn(queryable)).toEqual([]);
  });

  it("hold none of a Service once an identity version that takes the key that signed it out comes to the store", async () => {
    const [root, agent] = [signer(ed25519, 44), signer(ed25519, 45)];
    const first = await publish(root, { agents: [agent.key], at: 0 });
    const second = await publish(root, { prior: first, at: 1 });
    const serviceSignature = await signatures.sign(service, agent, first);
    const queryable = await queryableHolding([serviceSignature.link], serviceSignature.blobs);
    expect(await locationsIn(queryable)).toHaveLength(1);
    await queryable.store.commit({ roots: [second.link], blobs: second.blobs });
    expect(await locationsIn(queryable)).toEqual([]);
  });
});
