import { decodeBundle, encodeBundle } from "@estoc/bundle";
import { ed25519, identityKit, type SignedIdentity, SoftwareSigner } from "@estoc/identity";
import {
  AbsentLinkedBlob,
  type Blob,
  Closure,
  DecodedObject,
  encodeObject,
  Reference,
  schemaRoot,
} from "@estoc/object";
import { ascending, FunctionTable, QueryableSnapshot } from "@estoc/query";
import { schema, string } from "@estoc/schema";
import { BlobsBackend } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import { earliestArrivals } from "@estoc/task";
import { describe, expect, it } from "vitest";
import { readRows } from "../../query/test/read-rows.ts";
import { newRecordStore, wrappedStoreOf } from "../../record/test/stores.ts";
import {
  actorSigningWith,
  checkHonors,
  identityVersions,
  peopleFunctions,
  peopleIn,
  ReceiveIdentityVersionTask,
} from "../src/index.ts";
import { publish, readingOf, sortedLinksOf, tasksAt, versionsHeldIn } from "./fixtures.ts";

const { signatures, signedIdentities } = identityKit;
const note = schema("Note", { text: string() });

describe("the index of the people of a store", () => {
  it("gives no row of a signed identity that its root did not sign", async () => {
    const alice = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(1));
    const first = await publish(alice, { at: 1_000 });
    const second = await publish(alice, { prior: first, at: 2_000 });
    const forged = encodeObject(signedIdentities.schema, {
      identity: Reference.fromBlob(second.identity.object),
      signature: new Uint8Array(64),
    });
    const queryable = new TableQueryable(
      newRecordStore(new BlobsBackend(nodeMemoryDatabase())),
      nodeMemoryDatabase(),
      new FunctionTable(peopleFunctions),
    );
    await wrappedStoreOf(queryable.store).commit({ roots: [second.object, forged] });

    const snapshot = new QueryableSnapshot(queryable, await queryable.store.snapshot());
    const signedIdentitiesOfRows = [];
    for (const { data } of await snapshot.rowsInOrderOf(
      identityVersions.orderedBy(ascending("identifier"), ascending("at"), ascending("signedIdentity")),
    ))
      signedIdentitiesOfRows.push(data.signedIdentity.link);
    expect(signedIdentitiesOfRows).toEqual([first.link, second.link]);
    const people = peopleIn(await readingOf(queryable));
    expect((await people.currentIdentityVersionOf(first.identity.identifier)).link).toBe(second.link);
  });
});

describe("a person of a store, found by their identifier", () => {
  const root = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(1));

  it("has as current the latest identity version the store holds", async () => {
    const published = await publish(root, { at: 1_000 });
    const later = await publish(root, { prior: published, at: 2_000 });
    const queryable = new TableQueryable(
      newRecordStore(new BlobsBackend(nodeMemoryDatabase())),
      nodeMemoryDatabase(),
      new FunctionTable(peopleFunctions),
    );
    await wrappedStoreOf(queryable.store).commit({ roots: [later.object] });

    const people = peopleIn(await readingOf(queryable));
    const person = await people.personIdentifiedBy(published.identity.identifier);
    expect(person?.identifier).toBe(published.identity.identifier);
    expect(await versionsHeldIn(queryable, published)).toEqual(sortedLinksOf([published, later]));
    expect((await person?.current())?.link).toBe(later.link);
  });

  it("is not found when the store holds none of their identity versions", async () => {
    const other = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(9));
    const published = await publish(root, { at: 1_000 });
    const ofOther = await publish(other, { at: 2_000 });
    const queryable = new TableQueryable(
      newRecordStore(new BlobsBackend(nodeMemoryDatabase())),
      nodeMemoryDatabase(),
      new FunctionTable(peopleFunctions),
    );
    await wrappedStoreOf(queryable.store).commit({ roots: [ofOther.object] });

    const people = peopleIn(await readingOf(queryable));
    expect(await people.personIdentifiedBy(published.identity.identifier)).toBeUndefined();
  });
});

describe("a signature by an agent, checked against the people of a store", () => {
  const root = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(1));
  const agent = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(2));

  it("is honored when the current identity version the store holds lists the agent", async () => {
    const listing = await publish(root, { agents: [agent.publicKey], at: 1_000 });
    const byAgent = await signatures.sign(encodeObject(note, { text: "hello" }), agent, listing);
    const queryable = new TableQueryable(
      newRecordStore(new BlobsBackend(nodeMemoryDatabase())),
      nodeMemoryDatabase(),
      new FunctionTable(peopleFunctions),
    );
    await wrappedStoreOf(queryable.store).commit({ roots: [listing.object] });

    await expect(checkHonors(peopleIn(await readingOf(queryable)), byAgent)).resolves.toBeUndefined();
  });

  it("is refused, with its key and the identifier named, when the current identity version the store holds does not list the agent", async () => {
    const listing = await publish(root, { agents: [agent.publicKey], at: 1_000 });
    const byAgent = await signatures.sign(encodeObject(note, { text: "hello" }), agent, listing);
    const withoutAgent = await publish(root, { prior: listing, at: 2_000 });
    const queryable = new TableQueryable(
      newRecordStore(new BlobsBackend(nodeMemoryDatabase())),
      nodeMemoryDatabase(),
      new FunctionTable(peopleFunctions),
    );
    await wrappedStoreOf(queryable.store).commit({ roots: [withoutAgent.object] });

    await expect(checkHonors(peopleIn(await readingOf(queryable)), byAgent)).rejects.toThrow(
      `the signature by ${byAgent.key.link} is not honored by the identity versions of ${listing.identity.identifier}`,
    );
  });
});

describe("an actor signing with a signer", () => {
  const root = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(1));
  const agent = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(2));
  const hello = encodeObject(note, { text: "hello" });

  it("is identified by the identifier it is made with", async () => {
    const { identifier } = (await publish(root, { at: 1_000 })).identity;
    expect(actorSigningWith(root, identifier).identifier).toBe(identifier);
  });

  it("signs by the identity version that is current in the reading it signs in", async () => {
    const listing = await publish(root, { agents: [agent.publicKey], at: 1_000 });
    const queryable = new TableQueryable(
      newRecordStore(new BlobsBackend(nodeMemoryDatabase())),
      nodeMemoryDatabase(),
      new FunctionTable(peopleFunctions),
    );
    await wrappedStoreOf(queryable.store).commit({ roots: [listing.object] });
    const actor = actorSigningWith(agent, listing.identity.identifier);
    const earlier = await readingOf(queryable);
    expect((await actor.sign(hello, earlier)).signedIdentity.link).toBe(listing.link);

    const later = await publish(root, { prior: listing, agents: [agent.publicKey], at: 2_000 });
    await wrappedStoreOf(queryable.store).commit({ roots: [later.object] });
    expect((await actor.sign(hello, earlier)).signedIdentity.link).toBe(listing.link);
    const reading = await readingOf(queryable);
    const signature = await actor.sign(hello, reading);
    expect(signature.signedIdentity.link).toBe(later.link);
    expect(await peopleIn(reading).honors(signature)).toBe(true);
  });

  it("signs nothing in a reading whose current identity version does not list its key", async () => {
    const listing = await publish(root, { agents: [agent.publicKey], at: 1_000 });
    const queryable = new TableQueryable(
      newRecordStore(new BlobsBackend(nodeMemoryDatabase())),
      nodeMemoryDatabase(),
      new FunctionTable(peopleFunctions),
    );
    await wrappedStoreOf(queryable.store).commit({ roots: [listing.object] });
    const actor = actorSigningWith(agent, listing.identity.identifier);
    const withoutAgent = await publish(root, { prior: listing, at: 2_000 });
    await wrappedStoreOf(queryable.store).commit({ roots: [withoutAgent.object] });

    await expect(actor.sign(hello, await readingOf(queryable))).rejects.toThrow(
      `the signer's key does not sign for ${withoutAgent.identity.link}`,
    );
  });
});

describe("an identity version received from elsewhere", () => {
  const root = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(1));
  const agent = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(2));
  const emptyQueryable = () =>
    new TableQueryable(
      newRecordStore(new BlobsBackend(nodeMemoryDatabase())),
      nodeMemoryDatabase(),
      new FunctionTable(peopleFunctions),
    );
  const isSchema = (blob: Blob) =>
    blob.link === schemaRoot.link || (blob instanceof DecodedObject && blob.type === schemaRoot.link);
  const bundleOf = async ({ object }: SignedIdentity, isLeftOut: (blob: Blob) => boolean = () => false) => {
    const blobs = [...(await Closure.readFrom(object)).blobs.values()];
    return decodeBundle(
      encodeBundle(
        object.link,
        blobs.filter((blob) => !isLeftOut(blob)),
      ),
    );
  };

  it("is held with those it follows, and is current to the people of a reading after", async () => {
    const first = await publish(root, { at: 1_000 });
    const listing = await publish(root, { prior: first, agents: [agent.publicKey], at: 2_000 });
    const queryable = emptyQueryable();
    await tasksAt(queryable, 5).run(new ReceiveIdentityVersionTask(await bundleOf(listing)));

    const person = await peopleIn(await readingOf(queryable)).personIdentifiedBy(first.identity.identifier);
    expect(await versionsHeldIn(queryable, first)).toEqual(sortedLinksOf([first, listing]));
    expect((await person?.current())?.link).toBe(listing.link);
  });

  it("is received where it comes without the blobs that the store holds", async () => {
    const first = await publish(root, { at: 1_000 });
    const later = await publish(root, { prior: first, at: 2_000 });
    const queryable = emptyQueryable();
    await tasksAt(queryable, 5).run(new ReceiveIdentityVersionTask(await bundleOf(first)));
    await tasksAt(queryable, 6).run(new ReceiveIdentityVersionTask(await bundleOf(later, isSchema)));

    const person = await peopleIn(await readingOf(queryable)).personIdentifiedBy(first.identity.identifier);
    expect((await person?.current())?.link).toBe(later.link);
  });

  it("is not kept where it links to a blob that neither it nor the store holds", async () => {
    const later = await publish(root, { prior: await publish(root, { at: 1_000 }), at: 2_000 });
    const queryable = emptyQueryable();
    const received = await bundleOf(later, isSchema);
    await expect(tasksAt(queryable, 5).run(new ReceiveIdentityVersionTask(received))).rejects.toThrow(AbsentLinkedBlob);
    expect(await queryable.store.get(later.link)).toBeUndefined();
    expect(await versionsHeldIn(queryable, later)).toEqual([]);
  });

  it("is not kept where its root did not sign it", async () => {
    const first = await publish(root, { at: 1_000 });
    const forged = encodeObject(signedIdentities.schema, {
      identity: Reference.fromBlob(first.identity.object),
      signature: new Uint8Array(64),
    });
    const queryable = emptyQueryable();
    const blobs = [...(await Closure.readFrom(forged)).blobs.values()];
    await expect(
      tasksAt(queryable, 5).run(new ReceiveIdentityVersionTask(decodeBundle(encodeBundle(forged.link, blobs)))),
    ).rejects.toThrow(`the root of ${first.identity.link} did not sign ${forged.link}`);
    expect(await queryable.store.get(forged.link)).toBeUndefined();
  });

  it("has the signatures that carry it honored once it is received, and not before", async () => {
    const listing = await publish(root, { agents: [agent.publicKey], at: 1_000 });
    const byAgent = await signatures.sign(encodeObject(note, { text: "hello" }), agent, listing);
    const queryable = emptyQueryable();
    expect(await peopleIn(await readingOf(queryable)).honors(byAgent)).toBe(false);
    await tasksAt(queryable, 5).run(new ReceiveIdentityVersionTask(await bundleOf(listing)));
    expect(await peopleIn(await readingOf(queryable)).honors(byAgent)).toBe(true);
  });

  it("came when it was received, and those it follows with it", async () => {
    const first = await publish(root, { at: 1_000 });
    const later = await publish(root, { prior: first, at: 2_000 });
    const queryable = emptyQueryable();
    await tasksAt(queryable, 5).run(new ReceiveIdentityVersionTask(await bundleOf(later)));

    const snapshot = new QueryableSnapshot(queryable, await queryable.store.snapshot());
    for (const { link } of [later, first]) {
      const times: number[] = [];
      for (const { data } of await readRows(snapshot, earliestArrivals.rowsWhere("object", link))) times.push(data.at);
      expect(times).toEqual([5]);
    }
  });
});
