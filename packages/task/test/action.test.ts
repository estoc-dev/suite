import { runInNewContext } from "node:vm";
import {
  type Blob,
  type DataObject,
  DecodedObject,
  encodeObject,
  type Link,
  Reference,
  type Scope,
  TaggedObject,
  type ValueMap,
} from "@estoc/object";
import { ascending, heldBlobs, type Queryable, QueryableSnapshot } from "@estoc/query";
import { array, integer, link, schema, string } from "@estoc/schema";
import { type Batch, BlobsBackend, joinedBatch, RefusedBatch, Store } from "@estoc/store";
import { TableQueryable } from "@estoc/table";
import { assert, describe, expect, it, test } from "vitest";
import { functionsMade } from "../../query/test/functions.ts";
import { heldLinksIn, recordedStatementsIn } from "../../query/test/links-read.ts";
import { memoryDatabase } from "../../store/test/databases.ts";
import {
  actionOver,
  perform,
  type Task,
  Tasks,
  unboundActionOver,
  writtenObjectSchema,
  writtenObjectsOf,
} from "../src/index.ts";

const noBlobs: Scope = { get: async () => undefined };

const cardSchema = schema("Card", { name: string() });
const card = (name: string) => encodeObject(cardSchema, { name });
const writtenAt = (object: Blob, at: number) =>
  encodeObject(writtenObjectSchema, { object: Reference.fromBlob(object), at });

const heldCards = heldBlobs.rowsOf(cardSchema);

async function cardNamesIn(snapshot: Pick<QueryableSnapshot, "rowsInOrderOf">): Promise<string[]> {
  const names: string[] = [];
  for (const { data } of await snapshot.rowsInOrderOf(heldCards.orderedBy(ascending("name")))) names.push(data.name);
  return names;
}

const newQueryable = () =>
  new TableQueryable(new Store(new BlobsBackend(memoryDatabase())), memoryDatabase(), functionsMade());
const tasksOver = (queryable: Queryable) => new Tasks(queryable, () => 0);

const OtherRealmPromise: PromiseConstructor = runInNewContext("Promise");

const noBatchAfterAnswer = "a task run after the action answered proposes no batch";

const taskProposing = (batch: Batch): Task<void> => ({ outcomeAt: async () => ({ output: undefined, batch }) });

const taskRecordingWrittenObject = (object: Link<unknown>, at: number): Task<void> => ({
  outcomeAt: async (reading) => ({
    output: undefined,
    batch: writtenObjectsOf([await reading.readObject(object)], at),
  }),
});

const addingBatch = (name: string): Batch => ({
  roots: [card(name)],
});

const addedCardNamed = (name: string) => ({ card: Reference.fromBlob(card(name)) });

const taskWritingCard = (name: string): Task<ReturnType<typeof addedCardNamed>> => ({
  outcomeAt: async ({ at }) => ({
    output: addedCardNamed(name),
    batch: joinedBatch(addingBatch(name), writtenObjectsOf([card(name)], at)),
  }),
});

const taskAddingCard = (name: string): Task<ReturnType<typeof addedCardNamed>> => ({
  outcomeAt: async () => ({ output: addedCardNamed(name), batch: addingBatch(name) }),
});

const addCard = actionOver(
  schema("Add Card", { name: string() }),
  schema("Added Card", { card: link() }),
  ({ name }, tasks) => tasks.run(taskWritingCard(name)),
);

const requestToAdd = (name: string) => encodeObject(addCard.requestSchema, { name });

const listCards = actionOver(
  schema("List Cards", {}),
  schema("Card List", { names: array(string()) }),
  async (_, tasks) => ({
    names: await cardNamesIn(await tasks.reading()),
  }),
);

describe("an action performed in the tasks of a store", () => {
  it("gives its result as an object of its result schema, which the store does not come to hold", async () => {
    const queryable = newQueryable();
    const { result } = await perform(tasksOver(queryable), addCard, requestToAdd("ace"));
    expect(result.schema).toBe(addCard.resultSchema);
    expect(result.data).toEqual({ card: Reference.fromBlob(card("ace")) });
    expect(await queryable.store.get(result.link)).toBeUndefined();
    expect(await queryable.store.get(requestToAdd("ace").link)).toBeUndefined();
  });

  it("gives the roots and then the statements of the batch its task proposed", async () => {
    const queryable = newQueryable();
    const { commits } = await perform(tasksOver(queryable), addCard, requestToAdd("ace"));
    expect(commits).toEqual([card("ace").link, writtenAt(card("ace"), 0).link]);
    expect(await queryable.store.get(card("ace").link)).toMatchObject({ bytes: card("ace").bytes });
    expect(await recordedStatementsIn(queryable)).toEqual([writtenAt(card("ace"), 0).link]);
  });

  it("gives the links of the roots and the statements that the batch of its task gave as objects", async () => {
    const queryable = newQueryable();
    const [ace, written] = [
      card("ace"),
      encodeObject(writtenObjectSchema, { object: Reference.fromBlob(card("ace")), at: 0 }),
    ];
    const addObjects = actionOver(schema("Add Objects", {}), schema("Added Objects", {}), async (_, tasks) => {
      await tasks.run(taskProposing({ roots: [ace], statements: [written] }));
      return {};
    });
    const { commits } = await perform(tasksOver(queryable), addObjects, encodeObject(addObjects.requestSchema, {}));
    expect(commits).toEqual([ace.link, written.link]);
    expect(await recordedStatementsIn(queryable)).toEqual([written.link]);
  });

  it("gives no commits when it only reads, and reads rows of a reading of those it is performed in", async () => {
    const queryable = newQueryable();
    await perform(tasksOver(queryable), addCard, requestToAdd("king"));
    await perform(tasksOver(queryable), addCard, requestToAdd("ace"));
    const blobs = await heldLinksIn(queryable);
    const { result, commits } = await perform(
      tasksOver(queryable),
      listCards,
      encodeObject(listCards.requestSchema, {}),
    );
    expect(result.data.names).toEqual(["ace", "king"]);
    expect(commits).toEqual([]);
    expect(await heldLinksIn(queryable)).toEqual(blobs);
  });

  it("gives the commits of a batch that adds nothing to what the store holds", async () => {
    const queryable = newQueryable();
    const first = await perform(tasksOver(queryable), addCard, requestToAdd("ace"));
    const blobs = await heldLinksIn(queryable);
    const second = await perform(tasksOver(queryable), addCard, requestToAdd("ace"));
    expect(second.commits).toEqual(first.commits);
    expect(await heldLinksIn(queryable)).toEqual(blobs);
  });

  it("gives no commit of a batch the store refused", async () => {
    const addAfterRefusal = actionOver(addCard.requestSchema, addCard.resultSchema, async ({ name }, tasks) => {
      const cardReadingNothing = new TaggedObject(new DecodedObject(card("absent").bytes), noBlobs);
      await expect(tasks.run(taskProposing({ roots: [cardReadingNothing] }))).rejects.toThrow(RefusedBatch);
      await expect(tasks.run(taskProposing({ statements: [cardReadingNothing] }))).rejects.toThrow(RefusedBatch);
      return tasks.run(taskAddingCard(name));
    });
    const { commits } = await perform(tasksOver(newQueryable()), addAfterRefusal, requestToAdd("ace"));
    expect(commits).toEqual([card("ace").link]);
  });

  it("gives no commit of a task that proposed no batch", async () => {
    const readCard = actionOver(addCard.requestSchema, addCard.resultSchema, ({ name }, tasks) =>
      tasks.run({ outcomeAt: async () => ({ output: addedCardNamed(name) }) }),
    );
    const queryable = newQueryable();
    const { commits } = await perform(tasksOver(queryable), readCard, requestToAdd("ace"));
    expect(commits).toEqual([]);
    expect(await heldLinksIn(queryable)).toEqual([]);
  });

  it("gives the roots and statements of a batch that gives them only once", async () => {
    const addTwo = actionOver(schema("Add Two Cards", {}), schema("Added Two Cards", {}), async (_, tasks) => {
      const cards = [card("ace"), card("king")];
      const once = function* <T>(links: readonly T[]) {
        yield* links;
      };
      const { statements } = writtenObjectsOf([card("ace")], 0);
      await tasks.run(
        taskProposing({
          roots: once(cards),
          statements: once(statements),
        }),
      );
      return {};
    });
    const queryable = newQueryable();
    const { commits } = await perform(tasksOver(queryable), addTwo, encodeObject(addTwo.requestSchema, {}));
    expect(commits).toEqual([card("ace").link, card("king").link, writtenAt(card("ace"), 0).link]);
    expect(await cardNamesIn(new QueryableSnapshot(queryable, await queryable.store.snapshot()))).toEqual([
      "ace",
      "king",
    ]);
    expect(await recordedStatementsIn(queryable)).toEqual([writtenAt(card("ace"), 0).link]);
  });

  it("gives every root of a batch with more roots than a call takes arguments", { timeout: 60_000 }, async () => {
    const roots = new Array<TaggedObject>(150_000).fill(card("ace"));
    const addMany = actionOver(schema("Add Many Cards", {}), schema("Added Many Cards", {}), async (_, tasks) => {
      await tasks.run(taskProposing({ roots }));
      return {};
    });
    const { commits } = await perform(tasksOver(newQueryable()), addMany, encodeObject(addMany.requestSchema, {}));
    expect(commits).toEqual(roots.map(({ link }) => link));
  });

  it("gives no commit of a task whose output is a promise that is rejected, of which the store holds nothing", async () => {
    const addAfterFailure = actionOver(addCard.requestSchema, addCard.resultSchema, async ({ name }, tasks) => {
      const failure = new Error("the card is not read");
      const run = tasks.run({
        outcomeAt: async () => ({ output: Promise.reject(failure), batch: addingBatch("king") }),
      });
      await expect(run).rejects.toBe(failure);
      return tasks.run(taskAddingCard(name));
    });
    const queryable = newQueryable();
    const { commits } = await perform(tasksOver(queryable), addAfterFailure, requestToAdd("ace"));
    expect(commits).toEqual([card("ace").link]);
    expect(await cardNamesIn(new QueryableSnapshot(queryable, await queryable.store.snapshot()))).toEqual(["ace"]);
  });

  it("gives the commits of tasks under way at once, in either order", async () => {
    const addBoth = actionOver(schema("Add Both Cards", {}), schema("Added Both Cards", {}), async (_, tasks) => {
      await Promise.all([
        tasks.run(taskProposing(writtenObjectsOf([card("ace")], 0))),
        tasks.run(taskAddingCard("king")),
      ]);
      return {};
    });
    const { commits } = await perform(tasksOver(newQueryable()), addBoth, encodeObject(addBoth.requestSchema, {}));
    expect(commits).toHaveLength(2);
    expect(commits).toEqual(expect.arrayContaining([card("king").link, writtenAt(card("ace"), 0).link]));
  });

  it("gives the commits of a task it ran and did not wait for", async () => {
    const tasksUnderWay: Promise<unknown>[] = [];
    const addWithoutWaiting = actionOver(addCard.requestSchema, addCard.resultSchema, async ({ name }, tasks) => {
      tasksUnderWay.push(tasks.run(taskAddingCard(name)));
      return { card: Reference.fromBlob(card(name)) };
    });
    const queryable = newQueryable();
    const { commits } = await perform(tasksOver(queryable), addWithoutWaiting, requestToAdd("ace"));
    expect(commits).toEqual([card("ace").link]);
    expect(await cardNamesIn(new QueryableSnapshot(queryable, await queryable.store.snapshot()))).toEqual(["ace"]);
    await Promise.all(tasksUnderWay);
  });

  it("gives the commits of the task under way when it answered, and refuses the batch of one run when that went through", async () => {
    const followUps: Promise<unknown>[] = [];
    const addThenRecord = actionOver(addCard.requestSchema, addCard.resultSchema, async ({ name }, tasks) => {
      followUps.push(
        tasks
          .run(taskAddingCard(name))
          .then(() => tasks.run(taskProposing(writtenObjectsOf([card(name)], 0))))
          .catch((error: unknown) => error),
      );
      return { card: Reference.fromBlob(card(name)) };
    });
    const queryable = newQueryable();
    const { commits } = await perform(tasksOver(queryable), addThenRecord, requestToAdd("ace"));
    expect(commits).toEqual([card("ace").link]);
    expect(await Promise.all(followUps)).toEqual([new Error(noBatchAfterAnswer)]);
    expect(await cardNamesIn(new QueryableSnapshot(queryable, await queryable.store.snapshot()))).toEqual(["ace"]);
    expect(await recordedStatementsIn(queryable)).toEqual([]);
  });

  it("gives the commits of a task run after it answered and before `perform` took the answer", async () => {
    const tasksUnderWay: Promise<unknown>[] = [];
    const addOnceAnswered = actionOver(schema("Add Once Answered", {}), schema("Answered", {}), async (_, tasks) => {
      queueMicrotask(() => tasksUnderWay.push(tasks.run(taskAddingCard("ace"))));
      return {};
    });
    const queryable = newQueryable();
    const { commits } = await perform(
      tasksOver(queryable),
      addOnceAnswered,
      encodeObject(addOnceAnswered.requestSchema, {}),
    );
    expect(commits).toEqual([card("ace").link]);
    await Promise.all(tasksUnderWay);
    expect(await cardNamesIn(new QueryableSnapshot(queryable, await queryable.store.snapshot()))).toEqual(["ace"]);
  });

  it("answers as the promise it returned is fulfilled, when the promise is of another realm", async () => {
    const addInOtherRealm = actionOver(addCard.requestSchema, addCard.resultSchema, ({ name }, tasks) =>
      OtherRealmPromise.resolve().then(() => tasks.run(taskAddingCard(name))),
    );
    const queryable = newQueryable();
    const { result, commits } = await perform(tasksOver(queryable), addInOtherRealm, requestToAdd("ace"));
    expect(result.data).toEqual({ card: Reference.fromBlob(card("ace")) });
    expect(commits).toEqual([card("ace").link]);
    expect(await cardNamesIn(new QueryableSnapshot(queryable, await queryable.store.snapshot()))).toEqual(["ace"]);
  });

  it("fails as the promise it returned is rejected, when the promise is of another realm", async () => {
    const failure = new Error("no card is added");
    const failInOtherRealm = actionOver(schema("Fail", {}), schema("Failed", {}), () =>
      OtherRealmPromise.reject(failure),
    );
    await expect(
      perform(tasksOver(newQueryable()), failInOtherRealm, encodeObject(failInOtherRealm.requestSchema, {})),
    ).rejects.toBe(failure);
  });

  it("refuses the batch of a task run after its promise was fulfilled, and still gives readings and runs tasks", async () => {
    const tasksGiven: Tasks[] = [];
    const keepTasks = actionOver(schema("Keep Tasks", {}), schema("Kept Tasks", {}), async (_, tasks) => {
      tasksGiven.push(tasks);
      return {};
    });
    const queryable = newQueryable();
    const { commits } = await perform(tasksOver(queryable), keepTasks, encodeObject(keepTasks.requestSchema, {}));
    const [givenTasks] = tasksGiven;
    assert.exists(givenTasks);
    await expect(givenTasks.run(taskProposing({ statements: [] }))).rejects.toThrow(noBatchAfterAnswer);
    await expect(givenTasks.run(taskAddingCard("ace"))).rejects.toThrow(noBatchAfterAnswer);
    expect(await givenTasks.run({ outcomeAt: async () => ({ output: "ace" }) })).toBe("ace");
    expect(await cardNamesIn(await givenTasks.reading())).toEqual([]);
    expect(commits).toEqual([]);
    expect(await heldLinksIn(queryable)).toEqual([]);
  });

  it("fails a run begun after it answered as the output of the task is rejected, where the task proposes a batch too", async () => {
    const tasksGiven: Tasks[] = [];
    const keepTasks = actionOver(schema("Keep Tasks", {}), schema("Kept Tasks", {}), async (_, tasks) => {
      tasksGiven.push(tasks);
      return {};
    });
    const queryable = newQueryable();
    await perform(tasksOver(queryable), keepTasks, encodeObject(keepTasks.requestSchema, {}));
    const [givenTasks] = tasksGiven;
    assert.exists(givenTasks);
    const failure = new Error("the card is not read");
    const run = givenTasks.run({
      outcomeAt: async () => ({ output: Promise.reject(failure), batch: addingBatch("ace") }),
    });
    await expect(run).rejects.toBe(failure);
    expect(await heldLinksIn(queryable)).toEqual([]);
  });

  it("gives the commits of the actions it performs itself, among its own", async () => {
    const addPair = actionOver(
      schema("Add Pair", { first: string(), second: string() }),
      schema("Added Pair", { cards: array(link()) }),
      async ({ first, second }, tasks) => {
        const firstOutcome = await perform(tasks, addCard, requestToAdd(first));
        const firstCard = firstOutcome.result.data.card;
        await tasks.run(taskRecordingWrittenObject(firstCard.link, 1));
        const secondOutcome = await perform(tasks, addCard, requestToAdd(second));
        return { cards: [firstCard, secondOutcome.result.data.card] };
      },
    );
    const { commits } = await perform(
      tasksOver(newQueryable()),
      addPair,
      encodeObject(addPair.requestSchema, { first: "ace", second: "king" }),
    );
    expect(commits).toEqual([
      card("ace").link,
      writtenAt(card("ace"), 0).link,
      writtenAt(card("ace"), 1).link,
      card("king").link,
      writtenAt(card("king"), 0).link,
    ]);
  });

  it("is given the environment it is bound to", async () => {
    const stampCard = unboundActionOver(
      addCard.requestSchema,
      addCard.resultSchema,
      ({ name }, tasks, { nameOf }: { readonly nameOf: (name: string) => string }) =>
        tasks.run(taskAddingCard(nameOf(name))),
    );
    const tasks = tasksOver(newQueryable());
    const { commits } = await perform(
      tasks,
      stampCard.boundTo({ nameOf: (name) => `${name} of spades` }),
      requestToAdd("ace"),
    );
    expect(commits).toEqual([card("ace of spades").link]);
  });

  it("fails as it throws, and leaves in the store what it committed before", async () => {
    const failure = new Error("the second card is not added");
    const addThenFail = actionOver(addCard.requestSchema, addCard.resultSchema, async ({ name }, tasks) => {
      await perform(tasks, addCard, requestToAdd(name));
      throw failure;
    });
    const queryable = newQueryable();
    await expect(perform(tasksOver(queryable), addThenFail, requestToAdd("ace"))).rejects.toBe(failure);
    expect(await cardNamesIn(new QueryableSnapshot(queryable, await queryable.store.snapshot()))).toEqual(["ace"]);
  });

  it("fails once the task under way when it threw has ended, with what that task proposed in the store", async () => {
    const failure = new Error("the card is not waited for");
    let release = () => {};
    const releaseSignal = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tasksUnderWay: Promise<unknown>[] = [];
    const addAndFail = actionOver(addCard.requestSchema, addCard.resultSchema, async ({ name }, tasks) => {
      tasksUnderWay.push(
        tasks.run({
          async outcomeAt(reading) {
            await releaseSignal;
            return taskAddingCard(name).outcomeAt(reading);
          },
        }),
      );
      throw failure;
    });
    const queryable = newQueryable();
    let hasFailed = false;
    const pendingFailure = perform(tasksOver(queryable), addAndFail, requestToAdd("ace")).catch((error: unknown) => {
      hasFailed = true;
      return error;
    });
    await new Promise((resolve) => setTimeout(resolve));
    expect(hasFailed).toBe(false);
    release();
    expect(await pendingFailure).toBe(failure);
    expect(await cardNamesIn(new QueryableSnapshot(queryable, await queryable.store.snapshot()))).toEqual(["ace"]);
    await Promise.all(tasksUnderWay);
  });

  it("refuses the batch of a task run after it threw", async () => {
    const tasksGiven: Tasks[] = [];
    const failure = new Error("no card is added");
    const keepTasksAndFail = actionOver(schema("Keep Tasks And Fail", {}), schema("Kept Tasks", {}), (_, tasks) => {
      tasksGiven.push(tasks);
      throw failure;
    });
    const queryable = newQueryable();
    await expect(
      perform(tasksOver(queryable), keepTasksAndFail, encodeObject(keepTasksAndFail.requestSchema, {})),
    ).rejects.toBe(failure);
    const [givenTasks] = tasksGiven;
    assert.exists(givenTasks);
    await expect(givenTasks.run(taskAddingCard("ace"))).rejects.toThrow(noBatchAfterAnswer);
    expect(await heldLinksIn(queryable)).toEqual([]);
  });

  it("is refused by the compiler a request of another action, and the data of a request that is not encoded", () => {
    const tasks = tasksOver(newQueryable());
    // @ts-expect-error: the request is one of `listCards`.
    () => perform(tasks, addCard, encodeObject(listCards.requestSchema, {}));
    // @ts-expect-error: a request is an object, which holds its data.
    () => perform(tasks, addCard, { name: "ace" });
  });
});

type Card = DataObject<typeof cardSchema>;

const dealOfAnything = actionOver(
  schema("Deal", { top: link<Card>(), rest: array(link<Card>()), to: link() }),
  schema("Dealt Hand", { size: integer() }),
  async ({ top, rest }, tasks) => {
    await tasks.run(taskRecordingWrittenObject(top.link, 0));
    return { size: 1 + rest.length };
  },
);
const deal = dealOfAnything.taking("top", cardSchema).taking("rest", cardSchema);
const dealAt = unboundActionOver(
  deal.requestSchema,
  deal.resultSchema,
  async ({ top, rest }, tasks, { at }: { readonly at: number }) => {
    await tasks.run(taskRecordingWrittenObject(top.link, at));
    return { size: 1 + rest.length };
  },
).taking("top", cardSchema);

const jokerSchema = schema("Joker", { name: string() });
const joker = encodeObject(jokerSchema, { name: "joker" });
const unheldCard = card("unheld");

const requestToDeal = (data: ValueMap) => encodeObject(deal.requestSchema, deal.requestSchema.validate(data));

async function queryableOfCards(): Promise<Queryable> {
  const queryable = newQueryable();
  const cards = [card("ace"), card("king"), card("queen")];
  await queryable.store.commit({
    roots: [...cards, joker],
  });
  return queryable;
}

const linkTo = (object: Blob) => Reference.fromBlob(object);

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
    const tasks = tasksOver(await queryableOfCards());
    const request = requestToDeal({ top: linkTo(card("ace")), rest: [], to: linkTo(card("ace")) });
    const earlyDeal = dealAt.boundTo({ at: 1 });
    const lateDeal = dealAt.boundTo({ at: 2 });
    expect((await perform(tasks, earlyDeal, request)).commits).toEqual([writtenAt(card("ace"), 1).link]);
    expect((await perform(tasks, lateDeal, request)).commits).toEqual([writtenAt(card("ace"), 2).link]);
  });

  it("is run with a request that links in those fields to objects of the schema, and in another field to anything", async () => {
    const queryable = await queryableOfCards();
    const request = requestToDeal({
      top: linkTo(card("ace")),
      rest: [linkTo(card("king")), linkTo(card("queen"))],
      to: Reference.fromBlob(unheldCard),
    });
    const { result, commits } = await perform(tasksOver(queryable), deal, request);
    expect(result.data).toEqual({ size: 3 });
    expect(commits).toEqual([writtenAt(card("ace"), 0).link]);
  });

  it("is not run with a request that links in such a field to an object of another schema", async () => {
    const queryable = await queryableOfCards();
    const request = requestToDeal({ top: linkTo(joker), rest: [], to: linkTo(joker) });
    await expect(perform(tasksOver(queryable), deal, request)).rejects.toThrow(
      `the object is written to ${jokerSchema.link}, not to ${cardSchema.link}`,
    );
    expect(await recordedStatementsIn(queryable)).toEqual([]);
  });

  it("is not run with a request one of whose links in such a field is to an object of another schema", async () => {
    const queryable = await queryableOfCards();
    const request = requestToDeal({
      top: linkTo(card("ace")),
      rest: [linkTo(card("king")), linkTo(joker)],
      to: linkTo(joker),
    });
    await expect(perform(tasksOver(queryable), deal, request)).rejects.toThrow(
      `the object is written to ${jokerSchema.link}, not to ${cardSchema.link}`,
    );
    expect(await recordedStatementsIn(queryable)).toEqual([]);
  });

  it("is not run with a request that links in such a field to what the store does not hold", async () => {
    const queryable = await queryableOfCards();
    const request = requestToDeal({ top: Reference.fromBlob(unheldCard), rest: [], to: linkTo(joker) });
    await expect(perform(tasksOver(queryable), deal, request)).rejects.toThrow(
      `no blob is given for ${unheldCard.link}`,
    );
    expect(await recordedStatementsIn(queryable)).toEqual([]);
  });

  test("`taking` is given, for a field, no other schema than the one its links are typed to", () => {
    // @ts-expect-error: the links of `top` are typed to a Card.
    deal.taking("top", writtenObjectSchema);
    // @ts-expect-error: the link of `to` is typed to anything, so no one schema is said for it.
    deal.taking("to", cardSchema);
  });

  test("an action that needs an environment is bound to one, once, before it is performed", () => {
    const tasks = tasksOver(newQueryable());
    const request = requestToDeal({ top: linkTo(card("ace")), rest: [], to: linkTo(card("ace")) });
    // @ts-expect-error: `dealAt` is not bound to an environment.
    () => perform(tasks, dealAt, request);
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
