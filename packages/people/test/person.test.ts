import { ed25519, eip191, type SignedIdentityObject } from "@estoc/identity";
import { encodeObject } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import type { People, Person } from "../src/index.ts";
import { actorCarrying, key, peopleHavingSeen, publish, signer } from "./fixtures.ts";

const linksOf = (versions: readonly SignedIdentityObject[]) => versions.map(({ link }) => link);

const note = schema("Note", { text: string() });
const hello = encodeObject(note, { text: "hello" });

async function personIn(people: People, { identity }: SignedIdentityObject): Promise<Person> {
  const person = await people.personIdentifiedBy(identity.identifier);
  if (person === undefined) throw new Error(`the reader holds no identity version of ${identity.identifier}`);
  return person;
}

describe("a person", () => {
  const wallet = signer(eip191);

  it("is named by the identifier they are found by", async () => {
    const published = await publish(wallet, { at: 1_000 });
    expect((await personIn(peopleHavingSeen(published), published)).identifier).toBe(published.identity.identifier);
  });

  it("has the identity versions of their root the reader holds, in order, each once", async () => {
    const first = await publish(wallet, { at: 1_000 });
    const second = await publish(wallet, { prior: first, agents: [key(ed25519, 2)], at: 2_000 });
    const third = await publish(wallet, { prior: second, agents: [key(ed25519, 3)], at: 3_000 });
    const branch = await publish(wallet, { prior: first, agents: [key(ed25519, 4)], at: 2_500 });
    const other = await publish(signer(ed25519, 9), { agents: [key(ed25519, 2)], at: 1_500 });
    const person = await personIn(peopleHavingSeen(branch, third, other), first);
    expect(linksOf(await person.identityVersions())).toEqual(linksOf([first, second, branch, third]));
  });

  it("has as current the latest identity version the reader holds", async () => {
    const published = await publish(wallet, { at: 1_000 });
    const later = await publish(wallet, { prior: published, agents: [key(ed25519, 2)], at: 2_000 });
    expect((await (await personIn(peopleHavingSeen(later), published)).current()).link).toBe(later.link);
    expect((await (await personIn(peopleHavingSeen(published), later)).current()).link).toBe(published.link);
  });

  it("is not found when the reader holds no identity version of their root", async () => {
    const published = await publish(wallet, { at: 1_000 });
    const people = peopleHavingSeen(await publish(signer(ed25519, 9), { agents: [key(ed25519, 2)], at: 2_000 }));
    expect(await people.personIdentifiedBy(published.identity.identifier)).toBeUndefined();
  });

  it("has as identity versions the latest crisis and those that follow it, once the reader holds one that follows it", async () => {
    const first = await publish(wallet, { at: 1_000 });
    const second = await publish(wallet, { prior: first, agents: [key(ed25519, 2)], at: 2_000 });
    const crisis = await publish(wallet, { prior: second, isCrisis: true, at: 3_000 });
    const after = await publish(wallet, { prior: crisis, agents: [key(ed25519, 3)], at: 4_000 });
    const person = await personIn(peopleHavingSeen(after), second);
    expect(linksOf(await person.identityVersions())).toEqual(linksOf([crisis, after]));
    expect((await person.current()).link).toBe(after.link);
  });

  it("has as current the latest crisis over a later identity version on a branch it cuts", async () => {
    const first = await publish(wallet, { at: 1_000 });
    const crisis = await publish(wallet, { prior: first, isCrisis: true, at: 2_000 });
    const branch = await publish(wallet, { prior: first, agents: [key(ed25519, 2)], at: 3_000 });
    const person = await personIn(peopleHavingSeen(crisis, branch), branch);
    expect(linksOf(await person.identityVersions())).toEqual([crisis.link]);
    expect((await person.current()).link).toBe(crisis.link);
  });

  it("signed a signature made for any of their identities, and no other", async () => {
    const laptop = signer(ed25519, 2);
    const published = await publish(wallet, { at: 1_000 });
    const identityVersion = await publish(wallet, { prior: published, agents: [laptop.key], at: 2_000 });
    const person = await personIn(peopleHavingSeen(published), published);
    expect(person.hasSigned(await actorCarrying(wallet, published).sign(hello))).toBe(true);
    expect(person.hasSigned(await actorCarrying(laptop, identityVersion).sign(hello))).toBe(true);
    expect(person.hasSigned(await actorCarrying(laptop, await publish(laptop, { at: 1_000 })).sign(hello))).toBe(false);
  });
});
