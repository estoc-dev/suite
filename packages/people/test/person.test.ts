import { ed25519, eip191, type SignedIdentityObject } from "@estoc/identity";
import { encodeObject } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import type { People, Person } from "../src/index.ts";
import { key, peopleHavingSeen, publish, signatures, signer } from "./fixtures.ts";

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
    expect((await personIn(await peopleHavingSeen(published), published)).identifier).toBe(
      published.identity.identifier,
    );
  });

  it("has as current the latest identity version the reader holds", async () => {
    const published = await publish(wallet, { at: 1_000 });
    const later = await publish(wallet, { prior: published, agents: [key(ed25519, 2)], at: 2_000 });
    expect((await (await personIn(await peopleHavingSeen(later), published)).current()).link).toBe(later.link);
    expect((await (await personIn(await peopleHavingSeen(published), later)).current()).link).toBe(published.link);
  });

  it("is not found when the reader holds no identity version of their root", async () => {
    const published = await publish(wallet, { at: 1_000 });
    const people = await peopleHavingSeen(await publish(signer(ed25519, 9), { agents: [key(ed25519, 2)], at: 2_000 }));
    expect(await people.personIdentifiedBy(published.identity.identifier)).toBeUndefined();
  });

  it("has as current a later identity version on another branch over those that follow an earlier one", async () => {
    const first = await publish(wallet, { at: 1_000 });
    const second = await publish(wallet, { prior: first, at: 2_000 });
    const branch = await publish(wallet, { prior: first, agents: [key(ed25519, 2)], at: 3_000 });
    const person = await personIn(await peopleHavingSeen(second, branch), second);
    expect((await person.current()).link).toBe(branch.link);
  });

  it("signed a signature made for any of their identities, and no other", async () => {
    const laptop = signer(ed25519, 2);
    const published = await publish(wallet, { at: 1_000 });
    const identityVersion = await publish(wallet, { prior: published, agents: [laptop.publicKey], at: 2_000 });
    const person = await personIn(await peopleHavingSeen(published), published);
    expect(person.hasSigned(await signatures.sign(hello, wallet, published))).toBe(true);
    expect(person.hasSigned(await signatures.sign(hello, laptop, identityVersion))).toBe(true);
    expect(person.hasSigned(await signatures.sign(hello, laptop, await publish(laptop, { at: 1_000 })))).toBe(false);
  });
});
