import type { RecordedDispatchData } from "@estoc/mailbox";
import { computeLink, type Link, LinkValue } from "@estoc/object";
import { describe, expect, it } from "vitest";
import { findSending } from "../src/sending.ts";

const linkNamed = <T>(name: string): LinkValue<T> =>
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: the sending is told from the links alone, and what they name is not read.
  new LinkValue(computeLink(new TextEncoder().encode(name)) as Link<T>);

const [bundle, otherBundle] = [linkNamed<never>("hi Bob"), linkNamed<never>("lunch at noon?")];

type Outcome = "pending" | "unended" | "delivered" | "later" | "gone" | "refused";

const dispatchNamed = (
  name: string,
  outcome: Outcome,
  after?: string,
  targetBundle = bundle,
): RecordedDispatchData => ({
  dispatch: linkNamed(name),
  bundle: targetBundle,
  mailbox: linkNamed("the mailbox of Bob"),
  ...(after !== undefined && { after: linkNamed(after) }),
  ...(outcome !== "pending" && { request: linkNamed(`the request to deliver ${name}`) }),
  ...(outcome === "delivered" && { outbound: linkNamed(`the Outbound of ${name}`) }),
  ...(outcome !== "delivered" && outcome !== "pending" && outcome !== "unended" && { undeliveredKind: outcome }),
});

const unsent = (name: string, undeliveredKind?: string) => ({ dispatch: linkNamed(name), undeliveredKind });

describe("the sending of a bundle, by the Dispatches that a store records", () => {
  it("is nothing where no Dispatch names the bundle", () => {
    expect(findSending(bundle.link, [dispatchNamed("first", "delivered", undefined, otherBundle)])).toBeUndefined();
  });

  it("is pending where a Dispatch of the bundle that no other follows was not given to be delivered", () => {
    const dispatches = [dispatchNamed("first", "later"), dispatchNamed("second", "pending", "first")];
    expect(findSending(bundle.link, dispatches)).toBe("pending");
  });

  it("is delivered where a Dispatch of the bundle has an Outbound, whatever became of the others", () => {
    const dispatches = [
      dispatchNamed("first", "delivered"),
      dispatchNamed("second", "refused", "first"),
      dispatchNamed("third", "pending", "second"),
    ];
    expect(findSending(bundle.link, dispatches)).toBe("delivered");
  });

  it("is the Dispatch of the bundle that no other follows and the kind that it was turned back as, in whatever order the Dispatches are given", () => {
    const dispatches = [
      dispatchNamed("third", "gone", "second"),
      dispatchNamed("first", "later"),
      dispatchNamed("second", "refused", "first"),
    ];
    expect(findSending(bundle.link, dispatches)).toEqual(unsent("third", "gone"));
    expect(findSending(bundle.link, dispatches.toReversed())).toEqual(unsent("third", "gone"));
  });

  it("is the Dispatch of the bundle that no other follows with no kind, where that one was given to be delivered and the store records no end of it", () => {
    const dispatches = [dispatchNamed("first", "later"), dispatchNamed("second", "unended", "first")];
    expect(findSending(bundle.link, dispatches)).toEqual(unsent("second"));
  });

  it("is the same one of two Dispatches that each follow one, in whatever order the Dispatches are given", () => {
    const dispatches = [
      dispatchNamed("first", "later"),
      dispatchNamed("second", "gone", "first"),
      dispatchNamed("other second", "refused", "first"),
    ];
    const sending = findSending(bundle.link, dispatches);
    expect([unsent("second", "gone"), unsent("other second", "refused")]).toContainEqual(sending);
    expect(findSending(bundle.link, dispatches.toReversed())).toEqual(sending);
  });
});
