import { runInNewContext } from "node:vm";
import {
  AbsentLinkedBlob,
  type Blob,
  DataObject,
  type DataWithTargetsOf,
  emptyScope,
  encodeObject,
  LinkValue,
  TaggedObject,
} from "@estoc/object";
import { arrivals, ascending, heldBlobs, type Queryable, QueryableSnapshot } from "@estoc/query";
import { array, integer, link, schema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { TableQueryable } from "@estoc/table-queryable";
import { describe, expect, it, test } from "vitest";
import { functionsMade } from "../../query/test/functions.ts";
import { readHeldLinks, readRootLinks } from "../../query/test/links-read.ts";
import { readRows } from "../../query/test/read-rows.ts";
import { memoryDatabase } from "../../store/test/databases.ts";
import { ActionHost, actionOver, unboundActionOver, writtenObjectSchema, writtenObjectsOf } from "../src/index.ts";

const cardSchema = schema("Card", { name: string() });
const card = (name: string) => encodeObject(cardSchema, { name });
const writtenAt = (object: Blob, at: number) => encodeObject(writtenObjectSchema, { object, at });

const heldCards = heldBlobs.rowsOf(cardSchema);

async function cardNamesIn(snapshot: Pick<QueryableSnapshot, "rowsInOrderOf">): Promise<string[]> {
  const names: string[] = [];
  for (const { data } of await snapshot.rowsInOrderOf(heldCards.orderedBy(ascending("name")))) names.push(data.name);
  return names;
}

const newQueryable = () =>
  new TableQueryable(new Store(new BlobsBackend(memoryDatabase())), memoryDatabase(), functionsMade());
const hostOver = (queryable: Queryable) => new ActionHost(queryable, () => 0);

const tickingClock = (start: number) => {
  let at = start;
  return () => at++;
};

const OtherRealmPromise: PromiseConstructor = runInNewContext("Promise");

const linksOf = (objects: readonly Blob[]) => objects.map(({ link }) => link);

const addCard = actionOver(
  schema("Add Card", { name: string() }),
  schema("Added Card", { card: link() }),
  ({ data: { name } }, _, clock) => ({
    result: { card: card(name) },
    roots: writtenObjectsOf([card(name)], clock()),
  }),
);

const requestToAdd = (name: string) => encodeObject(addCard.requestSchema, { name });

const listCards = actionOver(
  schema("List Cards", {}),
  schema("Card List", { names: array(string()) }),
  async (_, reading) => ({ result: { names: await cardNamesIn(reading) }, roots: [] }),
);

describe("an action performed at the host of a store", () => {
  it("gives its result as an object of its result schema, which the store does not come to hold", async () => {
    const queryable = newQueryable();
    const { result } = await hostOver(queryable).perform(addCard, requestToAdd("ace"));
    expect(result.schema).toBe(addCard.resultSchema);
    expect(result.data).toEqual({ card: new LinkValue(card("ace").link) });
    expect(await queryable.store.get(result.link)).toBeUndefined();
    expect(await queryable.store.get(requestToAdd("ace").link)).toBeUndefined();
  });

  it("gives the roots it answered with, which are the roots that the store comes to hold", async () => {
    const queryable = newQueryable();
    const { roots } = await hostOver(queryable).perform(addCard, requestToAdd("ace"));
    expect(linksOf(roots)).toEqual([writtenAt(card("ace"), 0).link]);
    expect(await queryable.store.get(card("ace").link)).toMatchObject({ bytes: card("ace").bytes });
    expect(await readRootLinks(queryable)).toEqual([writtenAt(card("ace"), 0).link]);
  });

  it("gives its roots in the order it answered with, where it answered with them only once", async () => {
    const cards = [card("king"), card("ace"), writtenAt(card("ace"), 0)];
    const addTwo = actionOver(schema("Add Two Cards", {}), schema("Added Two Cards", {}), () => {
      const once = function* <T>(objects: readonly T[]) {
        yield* objects;
      };
      return { result: {}, roots: once(cards) };
    });
    const queryable = newQueryable();
    const { roots } = await hostOver(queryable).perform(addTwo, encodeObject(addTwo.requestSchema, {}));
    expect(linksOf(roots)).toEqual(linksOf(cards));
    expect(await cardNamesIn(await hostOver(queryable).reading())).toEqual(["ace", "king"]);
    expect(await readRootLinks(queryable)).toEqual(linksOf(cards).sort());
  });

  it("gives no roots when it only reads, and reads rows of what the store held when it began", async () => {
    const queryable = newQueryable();
    const host = hostOver(queryable);
    await host.perform(addCard, requestToAdd("king"));
    await host.perform(addCard, requestToAdd("ace"));
    const blobs = await readHeldLinks(queryable);
    const { result, roots } = await host.perform(listCards, encodeObject(listCards.requestSchema, {}));
    expect(result.data.names).toEqual(["ace", "king"]);
    expect(roots).toEqual([]);
    expect(await readHeldLinks(queryable)).toEqual(blobs);
  });

  it("gives the roots it answered with where they add nothing to what the store holds", async () => {
    const queryable = newQueryable();
    const host = hostOver(queryable);
    const first = await host.perform(addCard, requestToAdd("ace"));
    const blobs = await readHeldLinks(queryable);
    const second = await host.perform(addCard, requestToAdd("ace"));
    expect(linksOf(second.roots)).toEqual(linksOf(first.roots));
    expect(await readHeldLinks(queryable)).toEqual(blobs);
  });

  it("reads the clock of the host each time it asks", async () => {
    const stampTwice = actionOver(
      schema("Stamp Twice", {}),
      schema("Stamped Twice", { before: integer(), after: integer() }),
      async (_, __, clock) => {
        const before = clock();
        await Promise.resolve();
        return { result: { before, after: clock() }, roots: [] };
      },
    );
    const host = new ActionHost(newQueryable(), tickingClock(1000));
    const { result } = await host.perform(stampTwice, encodeObject(stampTwice.requestSchema, {}));
    expect(result.data).toEqual({ before: 1000, after: 1001 });
  });

  it("commits its roots at the time that the clock of the host gives once it has answered", async () => {
    const queryable = newQueryable();
    const { roots } = await new ActionHost(queryable, tickingClock(1000)).perform(addCard, requestToAdd("ace"));
    expect(linksOf(roots)).toEqual([writtenAt(card("ace"), 1000).link]);
    const snapshot = new QueryableSnapshot(queryable, await queryable.store.readHead());
    const times: number[] = [];
    for (const { data } of await readRows(snapshot, arrivals.rowsWhere("object", card("ace").link)))
      times.push(data.at);
    expect(times).toEqual([1001]);
  });

  it("commits nothing where it is performed at a reading and not at the host", async () => {
    const queryable = newQueryable();
    const { roots } = await addCard.perform(requestToAdd("ace"), await hostOver(queryable).reading(), () => 0);
    expect(linksOf(roots)).toEqual([writtenAt(card("ace"), 0).link]);
    expect(await readHeldLinks(queryable)).toEqual([]);
  });

  it("fails as a root it answered with does not read what it links to, which leaves the store as it was", async () => {
    const unread = new TaggedObject(card("unread"), emptyScope);
    const addUnread = actionOver(schema("Add Unread", {}), schema("Added Unread", {}), () => ({
      result: {},
      roots: [card("ace"), unread],
    }));
    const queryable = newQueryable();
    await expect(hostOver(queryable).perform(addUnread, encodeObject(addUnread.requestSchema, {}))).rejects.toThrow(
      new AbsentLinkedBlob(unread.link, cardSchema.link),
    );
    expect(await readHeldLinks(queryable)).toEqual([]);
  });

  it("fails as it throws, which leaves the store as it was", async () => {
    const failure = new Error("no card is added");
    const fail = actionOver(schema("Fail", {}), schema("Failed", {}), () => {
      throw failure;
    });
    const queryable = newQueryable();
    await expect(hostOver(queryable).perform(fail, encodeObject(fail.requestSchema, {}))).rejects.toBe(failure);
    expect(await readHeldLinks(queryable)).toEqual([]);
  });

  it("answers as the promise it returned is fulfilled, when the promise is of another realm", async () => {
    const addInOtherRealm = actionOver(addCard.requestSchema, addCard.resultSchema, ({ data: { name } }) =>
      OtherRealmPromise.resolve().then(() => ({ result: { card: card(name) }, roots: [card(name)] })),
    );
    const queryable = newQueryable();
    const { result, roots } = await hostOver(queryable).perform(addInOtherRealm, requestToAdd("ace"));
    expect(result.data).toEqual({ card: new LinkValue(card("ace").link) });
    expect(linksOf(roots)).toEqual([card("ace").link]);
    expect(await cardNamesIn(await hostOver(queryable).reading())).toEqual(["ace"]);
  });

  it("fails as the promise it returned is rejected, when the promise is of another realm", async () => {
    const failure = new Error("no card is added");
    const failInOtherRealm = actionOver(schema("Fail", {}), schema("Failed", {}), () =>
      OtherRealmPromise.reject(failure),
    );
    await expect(
      hostOver(newQueryable()).perform(failInOtherRealm, encodeObject(failInOtherRealm.requestSchema, {})),
    ).rejects.toBe(failure);
  });

  it("is given the environment it is bound to", async () => {
    const stampCard = unboundActionOver(
      addCard.requestSchema,
      addCard.resultSchema,
      ({ data: { name } }, _, __, { nameOf }: { readonly nameOf: (name: string) => string }) => ({
        result: { card: card(nameOf(name)) },
        roots: [card(nameOf(name))],
      }),
    );
    const { roots } = await hostOver(newQueryable()).perform(
      stampCard.boundTo({ nameOf: (name) => `${name} of spades` }),
      requestToAdd("ace"),
    );
    expect(linksOf(roots)).toEqual([card("ace of spades").link]);
  });

  test("the compiler rejects a List Cards request and unencoded data passed to addCard", () => {
    const host = hostOver(newQueryable());
    // @ts-expect-error: the request is one of `listCards`.
    () => host.perform(addCard, encodeObject(listCards.requestSchema, {}));
    // @ts-expect-error: a request is an object, which holds its data.
    () => host.perform(addCard, { name: "ace" });
  });
});

describe("an action that is performed once, at the host of a store", () => {
  function dealerOver(queryable: Queryable) {
    const runs: { readonly name: string; readonly rootLinks: readonly unknown[] }[] = [];
    const held = Promise.withResolvers<void>();
    const dealOnce = unboundActionOver(
      addCard.requestSchema,
      addCard.resultSchema,
      async ({ data: { name } }, _, __, { wait }: { readonly wait: Promise<void> }) => {
        runs.push({ name, rootLinks: await readRootLinks(queryable) });
        await wait;
        if (name === "joker") throw new Error("no joker is dealt");
        return { result: { card: card(name) }, roots: [card(name)] };
      },
    ).performedOnce();
    return {
      runs,
      deal: dealOnce.boundTo({ wait: Promise.resolve() }),
      dealOnceReleased: dealOnce.boundTo({ wait: held.promise }),
      release: held.resolve,
    };
  }

  it("is run once the store holds its request as a root, and has its roots committed after that", async () => {
    const queryable = newQueryable();
    const { runs, deal } = dealerOver(queryable);
    const request = requestToAdd("ace");

    await hostOver(queryable).perform(deal, request);
    expect(runs).toEqual([{ name: "ace", rootLinks: [request.link] }]);
    expect(await readRootLinks(queryable)).toEqual([request.link, card("ace").link].sort());
  });

  it("is refused a second time for a request, and is run for another", async () => {
    const queryable = newQueryable();
    const host = hostOver(queryable);
    const { runs, deal } = dealerOver(queryable);
    await host.perform(deal, requestToAdd("ace"));

    await expect(host.perform(deal, requestToAdd("ace"))).rejects.toThrow(
      `${requestToAdd("ace").link} was performed already`,
    );
    await host.perform(deal, requestToAdd("king"));
    expect(runs.map(({ name }) => name)).toEqual(["ace", "king"]);
  });

  it("is refused for a request that it is being performed for, before the store holds that request", async () => {
    const queryable = newQueryable();
    const host = hostOver(queryable);
    const { runs, dealOnceReleased, release } = dealerOver(queryable);

    const first = host.perform(dealOnceReleased, requestToAdd("ace"));
    await expect(host.perform(dealOnceReleased, requestToAdd("ace"))).rejects.toThrow("is performed already");
    release();
    await first;
    expect(runs.map(({ name }) => name)).toEqual(["ace"]);
  });

  it("is refused at a host that comes to the store after another was given the request", async () => {
    const queryable = newQueryable();
    const { runs, deal } = dealerOver(queryable);
    await hostOver(queryable).perform(deal, requestToAdd("ace"));

    await expect(hostOver(queryable).perform(deal, requestToAdd("ace"))).rejects.toThrow("was performed already");
    expect(runs).toHaveLength(1);
  });

  it("leaves its request as a root where it throws, and is refused for that request after", async () => {
    const queryable = newQueryable();
    const host = hostOver(queryable);
    const { runs, deal } = dealerOver(queryable);
    const request = requestToAdd("joker");

    await expect(host.perform(deal, request)).rejects.toThrow("no joker is dealt");
    expect(await readRootLinks(queryable)).toEqual([request.link]);
    await expect(host.perform(deal, request)).rejects.toThrow("was performed already");
    expect(runs).toHaveLength(1);
  });

  it("stays one where it is bound and where it is made to take a field, and an action is one only where it is made so", () => {
    expect(dealOfAnything.performedOnce().taking("top", cardSchema).isPerformedOnce).toBe(true);
    expect(dealAt.performedOnce().taking("rest", cardSchema).boundTo({ at: 0 }).isPerformedOnce).toBe(true);
    expect([dealOfAnything.isPerformedOnce, dealAt.boundTo({ at: 0 }).isPerformedOnce]).toEqual([false, false]);
  });
});

type Card = DataObject<typeof cardSchema>;

const dealOfAnything = actionOver(
  schema("Deal", { top: link<Card>(), rest: array(link<Card>()), to: link() }),
  schema("Dealt Hand", { size: integer() }),
  async (request) => {
    const { top, rest } = request.data;
    return {
      result: { size: 1 + rest.length },
      roots: writtenObjectsOf([await request.readLinkedObject(top.link)], 0),
    };
  },
);
const deal = dealOfAnything.taking("top", cardSchema).taking("rest", cardSchema);
const dealAt = unboundActionOver(
  deal.requestSchema,
  deal.resultSchema,
  async (request, _, __, { at }: { readonly at: number }) => {
    const { top, rest } = request.data;
    return {
      result: { size: 1 + rest.length },
      roots: writtenObjectsOf([await request.readLinkedObject(top.link)], at),
    };
  },
).taking("top", cardSchema);

const jokerSchema = schema("Joker", { name: string() });
const joker = encodeObject(jokerSchema, { name: "joker" });
const unheldCard = card("unheld");

// why: the compiler holds `top` and `rest` to cards, and a request comes from anyone, so one that links to
// anything is written to the same schema with its links typed to nothing.
const dealOfUntypedLinks = schema("Deal", { top: link(), rest: array(link()), to: link() });
const requestToDeal = (data: DataWithTargetsOf<typeof dealOfUntypedLinks>) =>
  new DataObject(encodeObject(dealOfUntypedLinks, data), deal.requestSchema);

async function queryableOfCards(): Promise<Queryable> {
  const queryable = newQueryable();
  const cards = [card("ace"), card("king"), card("queen")];
  await queryable.store.commit({ roots: [...cards, joker], at: 0 });
  return queryable;
}

describe("an action taking objects of one schema in a field of its request", () => {
  it("says the schema each such field takes, and none for the other fields", () => {
    expect(deal.targetSchemas).toEqual({ top: cardSchema, rest: cardSchema });
    expect(addCard.targetSchemas).toEqual({});
  });

  it("leaves the target schemas of the action it is made from as they were", () => {
    const dealOfTop = dealOfAnything.taking("top", cardSchema);
    dealOfTop.taking("rest", cardSchema);
    expect(dealOfTop.targetSchemas).toEqual({ top: cardSchema });
    expect(dealOfAnything.targetSchemas).toEqual({});
  });

  it("keeps its target schemas when bound to an environment", () => {
    expect(dealAt.targetSchemas).toEqual({ top: cardSchema });
    expect(dealAt.boundTo({ at: 1 }).targetSchemas).toEqual(dealAt.targetSchemas);
  });

  it("is run in the environment of each binding when it is bound to two", async () => {
    const host = hostOver(await queryableOfCards());
    const request = requestToDeal({ top: card("ace"), rest: [], to: card("ace") });
    const earlyDeal = dealAt.boundTo({ at: 1 });
    const lateDeal = dealAt.boundTo({ at: 2 });
    expect(linksOf((await host.perform(earlyDeal, request)).roots)).toEqual([writtenAt(card("ace"), 1).link]);
    expect(linksOf((await host.perform(lateDeal, request)).roots)).toEqual([writtenAt(card("ace"), 2).link]);
  });

  it("is run with a request that links in those fields to objects of the schema, and in another field to anything", async () => {
    const queryable = await queryableOfCards();
    const request = requestToDeal({
      top: card("ace"),
      rest: [card("king"), card("queen")],
      to: joker,
    });
    const { result, roots } = await hostOver(queryable).perform(deal, request);
    expect(result.data).toEqual({ size: 3 });
    expect(linksOf(roots)).toEqual([writtenAt(card("ace"), 0).link]);
  });

  it("is run with a request that links in such a field to what the store does not hold, which the store holds once its roots link to it", async () => {
    const queryable = await queryableOfCards();
    const request = requestToDeal({ top: unheldCard, rest: [unheldCard], to: joker });
    const { result, roots } = await hostOver(queryable).perform(deal, request);
    expect(result.data).toEqual({ size: 2 });
    expect(linksOf(roots)).toEqual([writtenAt(unheldCard, 0).link]);
    expect(await queryable.store.get(unheldCard.link)).toMatchObject({ bytes: unheldCard.bytes });
  });

  it("is not run with a request that links in such a field to an object of another schema", async () => {
    const queryable = await queryableOfCards();
    const rootLinksBefore = await readRootLinks(queryable);
    const request = requestToDeal({ top: joker, rest: [], to: joker });
    await expect(hostOver(queryable).perform(deal, request)).rejects.toThrow(
      `the object is written to ${jokerSchema.link}, not to ${cardSchema.link}`,
    );
    expect(await readRootLinks(queryable)).toEqual(rootLinksBefore);
  });

  it("is not run with a request one of whose links in such a field is to an object of another schema", async () => {
    const queryable = await queryableOfCards();
    const rootLinksBefore = await readRootLinks(queryable);
    const request = requestToDeal({
      top: card("ace"),
      rest: [card("king"), joker],
      to: joker,
    });
    await expect(hostOver(queryable).perform(deal, request)).rejects.toThrow(
      `the object is written to ${jokerSchema.link}, not to ${cardSchema.link}`,
    );
    expect(await readRootLinks(queryable)).toEqual(rootLinksBefore);
  });

  it("is not run with a request that does not read what it links to in such a field, though the store holds it", async () => {
    const queryable = await queryableOfCards();
    const rootLinksBefore = await readRootLinks(queryable);
    const written = requestToDeal({ top: card("ace"), rest: [], to: joker });
    const request = new DataObject(new TaggedObject(written, emptyScope), deal.requestSchema);
    await expect(hostOver(queryable).perform(deal, request)).rejects.toThrow(
      new AbsentLinkedBlob(request.link, card("ace").link),
    );
    expect(await readRootLinks(queryable)).toEqual(rootLinksBefore);
  });

  test("`taking` is given, for a field, no other schema than the one its links are typed to", () => {
    // @ts-expect-error: the links of `top` are typed to a Card.
    deal.taking("top", writtenObjectSchema);
    // @ts-expect-error: the link of `to` is typed to anything, so no one schema is said for it.
    deal.taking("to", cardSchema);
  });

  test("an action that needs an environment is bound to one, once, before it is performed", () => {
    const host = hostOver(newQueryable());
    const request = requestToDeal({ top: card("ace"), rest: [], to: card("ace") });
    // @ts-expect-error: `dealAt` is not bound to an environment.
    () => host.perform(dealAt, request);
    // @ts-expect-error: what `boundTo` gives has no `boundTo`.
    () => dealAt.boundTo({ at: 1 }).boundTo({ at: 2 });
    // @ts-expect-error: what `boundTo` gives is no action to be bound.
    (): typeof dealAt => dealAt.boundTo({ at: 1 });
  });

  test("`taking` is given no field that the request does not have", () => {
    // @ts-expect-error: the request of `listCards` has no field.
    listCards.taking("top", cardSchema);
    // @ts-expect-error: the request of `deal` has no `hand`.
    deal.taking("hand", cardSchema);
    // @ts-expect-error: one of the two is not a field of the request of `deal`.
    (field: "top" | "hand") => deal.taking(field, cardSchema);
  });
});
