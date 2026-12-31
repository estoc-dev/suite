import type { RecordedDispatchData } from "@estoc/mailbox";
import { computeLink, type Link, LinkValue } from "@estoc/object";
import { describe, expect, it } from "vitest";
import { sendingOf } from "../src/sending.ts";

const linkNamed = <T>(name: string): LinkValue<T> =>
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: the sending is told from the links alone, and what they name is not read.
  new LinkValue(computeLink(new TextEncoder().encode(name)) as Link<T>);

const [bundle, otherBundle] = [linkNamed<never>("hi Bob"), linkNamed<never>("lunch at noon?")];

type Outcome = "pending" | "delivered" | "later" | "gone" | "refused";

const dispatchAt = (at: number, outcome: Outcome, of = bundle): RecordedDispatchData => ({
  dispatch: linkNamed(`a Dispatch of ${at}`),
  bundle: of,
  mailbox: linkNamed("the mailbox of Bob"),
  at,
  ...(outcome === "delivered" && { outbound: linkNamed(`an Outbound of ${at}`) }),
  ...(outcome !== "delivered" && outcome !== "pending" && { undeliveredKind: outcome }),
});

describe("the sending of a bundle, by the Dispatches that a store records", () => {
  it("is nothing where no Dispatch names the bundle", () => {
    expect(sendingOf(bundle.link, [dispatchAt(1, "delivered", otherBundle)])).toBeUndefined();
  });

  it("is pending where a Dispatch of the bundle has neither an Outbound nor a kind that it was turned back as", () => {
    expect(sendingOf(bundle.link, [dispatchAt(1, "later"), dispatchAt(2, "pending")])).toBe("pending");
  });

  it("is delivered where a Dispatch of the bundle has an Outbound, whatever became of the others", () => {
    const dispatches = [dispatchAt(1, "delivered"), dispatchAt(2, "refused"), dispatchAt(3, "pending")];
    expect(sendingOf(bundle.link, dispatches)).toBe("delivered");
  });

  it("is undelivered of the kind that the latest Dispatch of the bundle was turned back as, where each was turned back", () => {
    const dispatches = [dispatchAt(3, "gone"), dispatchAt(1, "later"), dispatchAt(2, "refused")];
    expect(sendingOf(bundle.link, dispatches)).toEqual({ undeliveredKind: "gone" });
  });
});
