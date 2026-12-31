import { ed25519, eip191 } from "@estoc/identity";
import { encodeObject } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import { peopleHavingSeen, publish, signatures, signer } from "./fixtures.ts";

const note = schema("Note", { text: string() });
const hello = encodeObject(note, { text: "hello" });

describe("a signature", () => {
  const wallet = signer(eip191);

  it("is honored when the reader holds a later identity version than the one it carries", async () => {
    const first = await publish(wallet, { at: 1_000 });
    const later = await publish(wallet, { prior: first, at: 2_000 });
    const signature = await signatures.sign(hello, wallet, first);
    expect(await (await peopleHavingSeen(later)).honors(signature)).toBe(true);
  });

  it("is honored when the reader holds an identity version of its root on another branch, and not the one it carries", async () => {
    const first = await publish(wallet, { at: 1_000 });
    const carried = await publish(wallet, { prior: first, at: 2_000 });
    const branch = await publish(wallet, { prior: first, at: 3_000 });
    const signature = await signatures.sign(hello, wallet, carried);
    expect(await (await peopleHavingSeen(branch)).honors(signature)).toBe(true);
  });

  it("is not honored when the reader holds no identity version of its root", async () => {
    const signature = await signatures.sign(hello, wallet, await publish(wallet, { at: 1_000 }));
    expect(await (await peopleHavingSeen()).honors(signature)).toBe(false);
    const ofAnother = await publish(signer(ed25519, 9), { at: 1_000 });
    expect(await (await peopleHavingSeen(ofAnother)).honors(signature)).toBe(false);
  });
});
