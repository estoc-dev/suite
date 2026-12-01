import { ed25519, identityKit, SoftwareSigner } from "@estoc/identity";
import { encodeObject, type Link, LinkValue } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import {
  arrivalFunctions,
  arrivalsIn,
  earliestArrivalsOf,
  FunctionTable,
  failureSchema,
  Intake,
  SqliteBackend,
  Store,
  view,
} from "@estoc/store";
import { nodeDatabases } from "@estoc/store/node";
import { describe, expect, it } from "vitest";
import { checkHonors, identityVersions, peopleFunctions, peopleView, receiveIdentityVersion } from "../src/index.ts";
import { actorCarrying } from "./fixtures.ts";

const { signatures, signedIdentities, publish } = identityKit;
const note = schema("Note", { text: string() });

describe("the index of the people of a store", () => {
  it("gives no row of a signed identity that its root did not sign, and lists it among the failures", async () => {
    const alice = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(1));
    const first = await publish(alice, { at: 1_000 });
    const second = await publish(alice, { prior: first, at: 2_000 });
    const forged = encodeObject(signedIdentities.schema, {
      identity: new LinkValue(second.identity.link),
      signature: new Uint8Array(64),
    });
    const store = new Store(new SqliteBackend(nodeDatabases()), new FunctionTable(peopleFunctions));
    await store.write({ roots: [second.link, forged.link], blobs: [...second.blobs, forged.bytes] });

    const rows = identityVersions.boundTo(await store.snapshot());
    const signedIdentitiesOfRows = [];
    for await (const { data } of rows.orderedBy("identifier", "at", "signedIdentity"))
      signedIdentitiesOfRows.push(data.signedIdentity.link);
    expect(signedIdentitiesOfRows).toEqual([first.link, second.link]);
    const failedInputs = [];
    for await (const { data } of rows.results.rowsOf(failureSchema)) failedInputs.push(data.input.link);
    expect(failedInputs).toEqual([forged.link]);
    const people = await view(store, peopleView);
    expect((await people.currentIdentityVersionOf(first.identity.identifier)).link).toBe(second.link);
  });
});

describe("a person of a store, found by their identifier", () => {
  const root = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(1));

  it("has as current the latest identity version the store holds", async () => {
    const published = await publish(root, { at: 1_000 });
    const later = await publish(root, { prior: published, at: 2_000 });
    const store = new Store(new SqliteBackend(nodeDatabases()), new FunctionTable(peopleFunctions));
    await store.write({ roots: [later.link], blobs: [...later.blobs] });

    const people = await view(store, peopleView);
    const person = await people.personIdentifiedBy(published.identity.identifier);
    expect(person?.identifier).toBe(published.identity.identifier);
    expect((await person?.identityVersions())?.map(({ link }) => link)).toEqual([published.link, later.link]);
    expect((await person?.current())?.link).toBe(later.link);
  });

  it("has as current the crisis among the identity versions the store holds", async () => {
    const published = await publish(root, { at: 1_000 });
    const crisis = await publish(root, { prior: published, isCrisis: true, at: 2_000 });
    const store = new Store(new SqliteBackend(nodeDatabases()), new FunctionTable(peopleFunctions));
    await store.write({ roots: [crisis.link], blobs: [...crisis.blobs] });

    const people = await view(store, peopleView);
    expect((await (await people.personIdentifiedBy(published.identity.identifier))?.current())?.link).toBe(crisis.link);
  });

  it("is not found when the store holds none of their identity versions", async () => {
    const other = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(9));
    const published = await publish(root, { at: 1_000 });
    const ofOther = await publish(other, { at: 2_000 });
    const store = new Store(new SqliteBackend(nodeDatabases()), new FunctionTable(peopleFunctions));
    await store.write({ roots: [ofOther.link], blobs: [...ofOther.blobs] });

    const people = await view(store, peopleView);
    expect(await people.personIdentifiedBy(published.identity.identifier)).toBeUndefined();
  });
});

describe("a signature by an agent, checked against the people of a store", () => {
  const root = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(1));
  const agent = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(2));

  it("is honored when the current identity version the store holds lists the agent", async () => {
    const listing = await publish(root, { agents: [agent.key], at: 1_000 });
    const byAgent = await actorCarrying(agent, listing).sign(encodeObject(note, { text: "hello" }));
    const store = new Store(new SqliteBackend(nodeDatabases()), new FunctionTable(peopleFunctions));
    await store.write({ roots: [listing.link], blobs: [...listing.blobs] });

    await expect(checkHonors(await view(store, peopleView), byAgent)).resolves.toBeUndefined();
  });

  it("is refused, with its key and the identifier named, when the current identity version the store holds does not list the agent", async () => {
    const listing = await publish(root, { agents: [agent.key], at: 1_000 });
    const byAgent = await actorCarrying(agent, listing).sign(encodeObject(note, { text: "hello" }));
    const withoutAgent = await publish(root, { prior: listing, at: 2_000 });
    const store = new Store(new SqliteBackend(nodeDatabases()), new FunctionTable(peopleFunctions));
    await store.write({ roots: [withoutAgent.link], blobs: [...withoutAgent.blobs] });

    await expect(checkHonors(await view(store, peopleView), byAgent)).rejects.toThrow(
      `the signature by ${byAgent.key.link} is not honored by the identity versions of ${listing.identity.identifier}`,
    );
  });
});

describe("an actor that asks the people of a store", () => {
  const root = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(1));
  const agent = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(2));
  const hello = encodeObject(note, { text: "hello" });

  const actorAsking = (store: Store, identifier: Link<unknown>) =>
    signatures.actor(agent, identifier, async () =>
      (await view(store, peopleView)).currentIdentityVersionOf(identifier),
    );

  it("signs by an identity version the store takes in after the actor is made", async () => {
    const listing = await publish(root, { agents: [agent.key], at: 1_000 });
    const store = new Store(new SqliteBackend(nodeDatabases()), new FunctionTable(peopleFunctions));
    await store.write({ roots: [listing.link], blobs: [...listing.blobs] });
    const actor = actorAsking(store, listing.identity.identifier);
    expect((await actor.sign(hello)).signedIdentity.link).toBe(listing.link);

    const later = await publish(root, { prior: listing, agents: [agent.key], at: 2_000 });
    await store.write({ roots: [later.link], blobs: [...later.blobs] });
    const signature = await actor.sign(hello);
    expect(signature.signedIdentity.link).toBe(later.link);
    expect(await (await view(store, peopleView)).honors(signature)).toBe(true);
  });

  it("signs nothing once the store takes in an identity version that does not list its key", async () => {
    const listing = await publish(root, { agents: [agent.key], at: 1_000 });
    const store = new Store(new SqliteBackend(nodeDatabases()), new FunctionTable(peopleFunctions));
    await store.write({ roots: [listing.link], blobs: [...listing.blobs] });
    const actor = actorAsking(store, listing.identity.identifier);
    const withoutAgent = await publish(root, { prior: listing, at: 2_000 });
    await store.write({ roots: [withoutAgent.link], blobs: [...withoutAgent.blobs] });

    await expect(actor.sign(hello)).rejects.toThrow(`the signer's key does not sign for ${withoutAgent.identity.link}`);
  });
});

describe("an identity version received from elsewhere", () => {
  const root = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(1));
  const agent = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(2));
  const emptyStore = () =>
    new Store(new SqliteBackend(nodeDatabases()), new FunctionTable([...arrivalFunctions, ...peopleFunctions]));

  it("is held with those it follows, and is current to the people viewed after", async () => {
    const first = await publish(root, { at: 1_000 });
    const listing = await publish(root, { prior: first, agents: [agent.key], at: 2_000 });
    const store = emptyStore();
    await receiveIdentityVersion(listing, new Intake(store, () => 5));

    const person = await (await view(store, peopleView)).personIdentifiedBy(first.identity.identifier);
    expect((await person?.identityVersions())?.map(({ link }) => link)).toEqual([first.link, listing.link]);
    expect((await person?.current())?.link).toBe(listing.link);
  });

  it("has the signatures that carry it honored once it is received, and not before", async () => {
    const listing = await publish(root, { agents: [agent.key], at: 1_000 });
    const byAgent = await actorCarrying(agent, listing).sign(encodeObject(note, { text: "hello" }));
    const store = emptyStore();
    expect(await (await view(store, peopleView)).honors(byAgent)).toBe(false);
    await receiveIdentityVersion(listing, new Intake(store, () => 5));
    expect(await (await view(store, peopleView)).honors(byAgent)).toBe(true);
  });

  it("came when it was received, and those it follows with it", async () => {
    const first = await publish(root, { at: 1_000 });
    const later = await publish(root, { prior: first, at: 2_000 });
    const store = emptyStore();
    await receiveIdentityVersion(later, new Intake(store, () => 5));

    const arrivals = arrivalsIn(earliestArrivalsOf(signedIdentities.schema).boundTo(await store.snapshot()));
    expect(await arrivals.atOf(later.link)).toBe(5);
    expect(await arrivals.atOf(first.link)).toBe(5);
  });
});
