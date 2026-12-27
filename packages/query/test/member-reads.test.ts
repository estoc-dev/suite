import { type Closed, Collection, readClosedCollection } from "@estoc/collection";
import {
  type Blob,
  blobAt,
  Closure,
  checkObject,
  type DataObject,
  type DataOf,
  decodeBlob,
  ExtendedScope,
  encodeObject,
  type Link,
  objectFitting,
  Reference,
  type Scope,
  schemaRoot,
  TaggedObject,
} from "@estoc/object";
import { array, integer, link, optional, schema, string } from "@estoc/schema";
import { assert, describe, expect, it } from "vitest";
import {
  ascending,
  blobType,
  committedRootSchema,
  committedRoots,
  descending,
  FunctionTable,
  inputOf,
  MemberReads,
  type MemberType,
  NamedFunction,
  ObjectType,
  objectType,
  orderedRowSchema,
  type Query,
  type RowQuery,
  RowType,
  readQuery,
  rowsInIndexOrder,
  rowType,
} from "../src/index.ts";
import { readRows } from "./read-rows.ts";

const noBlobs: Scope = { get: async () => undefined };

const utf8 = (text: string) => decodeBlob(new TextEncoder().encode(text));

const pointer = schema("Pointer", { to: link() });
const pointerTo = (linked: Blob) => encodeObject(pointer, { to: Reference.fromBlob(linked) });

const card = schema("Card", {
  at: integer(),
  name: string(),
  to: link(),
  rank: optional(integer()),
  others: array(link()),
});

type Card = DataObject<typeof card>;

const plain = utf8("plain");
const near = pointerTo(plain);
const far = pointerTo(near);

const cardOf = (data: Partial<DataOf<typeof card>>): Card =>
  encodeObject(card, { at: 0, name: "", to: Reference.fromBlob(plain), others: [], ...data });

const apart = cardOf({ at: 2, name: "apart" });

/** why: the members come in no order, so the links are sorted, and a test compares them with links it sorts. */
const linksOf = (blobs: Iterable<{ readonly link: Link<unknown> }>) => Array.from(blobs, ({ link }) => link).toSorted();

async function blobsReachedFrom(members: readonly Blob[]): Promise<Blob[]> {
  const reached = new Map<Link<unknown>, Blob>();
  for (const member of members) {
    const blobs = member instanceof TaggedObject ? (await Closure.readFrom(member)).blobs.values() : [member];
    for (const blob of blobs) reached.set(blob.link, blob);
  }
  return [...reached.values()];
}

const closureLinksOfEach = async (members: readonly Blob[]) =>
  (await Promise.all(members.map(async (member) => [member.link, linksOf(await blobsReachedFrom([member]))] as const)))
    .toSorted(([one], [other]) => (one < other ? -1 : 1))
    .map(([link, closure]) => ({ link, closure }));

const readInput = (members: Iterable<Blob>) => readClosedCollection(new Collection(members));

const readRoots = async <M extends Blob>(collection: Closed<Collection<M>>): Promise<M[]> => [
  ...(await collection.readRoots()).members.values(),
];

const readBlobs = async (collection: Closed<Collection<Blob>>): Promise<Blob[]> => [
  ...(await collection.readBlobs()).members.values(),
];

const readMembers = async <C extends Query>(input: readonly Blob[], query: C, functions?: FunctionTable) =>
  readRoots(new MemberReads(await readInput(input), functions).bind(query));

const anyBlobs = inputOf(blobType);
const pointers = anyBlobs.rowsOf(pointer);
const cards = anyBlobs.rowsOf(card);
const selectingFar = pointers.rowsWhere("to", near.link);
const selectingNear = pointers.rowsWhere("to", plain.link);

const linked = schema("Linked", { to: link() });
const linkedTo = (blob: Blob) => encodeObject(linked, { to: Reference.fromBlob<unknown>(blob) });
const reach = schema("Reach", { to: link(), reached: link() });

const linkedOfLinkRow = new NamedFunction(crypto.randomUUID(), "linked of a link row", linked, function* (object) {
  const linkRow = objectFitting(object, inputOf(blobType).linkRows().rowSchema);
  if (linkRow !== undefined) yield { to: linkRow.data.link };
});

const functions = new FunctionTable([linkedOfLinkRow]);

describe("the members given as the input of a query", () => {
  const input = [far, near, apart];

  it("are what a query that keeps its input gives, and reach in their closure what they link to", async () => {
    expect(linksOf(await readMembers(input, anyBlobs))).toEqual(linksOf(input));
    const closure = await readMembers(input, anyBlobs.closure());
    expect(linksOf(closure)).toEqual(linksOf(await blobsReachedFrom(input)));
    expect(linksOf(closure)).toEqual(linksOf([far, near, plain, apart, pointer, card, schemaRoot]));
    expect(await new MemberReads(await readInput(input)).bind(anyBlobs.closure()).readRootCount()).toBe(7);
  });

  it("are kept one by one where a query selects among them, and one kept still reads what it links to", async () => {
    const [kept, ...others] = await readRows(new MemberReads(await readInput(input)), selectingFar);
    assert.exists(kept);
    expect(others).toEqual([]);
    expect(kept.link).toBe(far.link);
    expect((await kept.data.to.read()).link).toBe(near.link);
    expect(linksOf(await blobsReachedFrom([kept]))).toEqual(linksOf([far, near, plain, pointer, schemaRoot]));
  });

  it("are given, where a query selects among them, with the blobs that they reach, which the closure of the query gives as members", async () => {
    const reads = new MemberReads(await readInput(input));
    const kept = reads.bind(selectingFar);
    expect(linksOf(await readRoots(kept))).toEqual([far.link]);
    expect((await readRoots(kept)).map(({ data }) => data.to.link)).toEqual([near.link]);
    expect(linksOf(await readBlobs(kept))).toEqual(linksOf([far, near, plain, pointer, schemaRoot]));
    const closure = reads.bind(selectingFar.closure());
    expect(linksOf(await readRoots(closure))).toEqual(linksOf(await readBlobs(kept)));
    expect(linksOf(await readBlobs(closure))).toEqual(linksOf(await readBlobs(kept)));
  });

  it("are given with all that they reach where their closure is taken, and the closure of that is the same", async () => {
    const closure = selectingFar.closure();
    expect(linksOf(await readMembers(input, closure))).toEqual(linksOf([far, near, plain, pointer, schemaRoot]));
    expect(linksOf(await readMembers(input, closure.closure()))).toEqual(
      linksOf([far, near, plain, pointer, schemaRoot]),
    );
  });

  it("are joined with and selected among the members alone, and not what the members reach, unless the closure is taken", async () => {
    expect(await readMembers(input, selectingNear.replacingInputWith(selectingFar))).toEqual([]);
    const nearOfClosure = await readMembers(input, selectingNear.replacingInputWith(selectingFar.closure()));
    expect(linksOf(nearOfClosure)).toEqual([near.link]);
    expect(linksOf(await blobsReachedFrom(nearOfClosure))).toEqual(linksOf([near, plain, pointer, schemaRoot]));
    expect(await readMembers(input, selectingFar.rowsJoinedAt("to", selectingFar))).toEqual([]);
    expect(await readMembers(input, selectingFar.rowsJoinedAt("to", selectingFar.closure()))).toHaveLength(1);
  });

  it("settle what one query gives, as it gives of each input what that input holds", async () => {
    const closure = await readMembers(input, selectingFar.closure());
    expect(await readMembers(input, selectingNear)).toHaveLength(1);
    expect(await readMembers([far], selectingNear)).toHaveLength(0);
    expect(await readMembers(closure, selectingNear)).toHaveLength(1);
  });
});

describe("a member read of a scope that holds more than its closure", () => {
  it("gives a query what the member read of its closure alone gives, and adds a member only where it is given as one", async () => {
    const held = await blobsReachedFrom([far, near, apart]);
    const farOfMore = new TaggedObject(far, new ExtendedScope(noBlobs, held));
    const farOfClosure = (await Closure.readFrom(far)).root;
    expect(await blobAt(farOfMore.scope, apart.link)).toBeDefined();
    expect(await blobAt(farOfClosure.scope, apart.link)).toBeUndefined();
    for (const query of [
      anyBlobs,
      anyBlobs.closure(),
      selectingNear.replacingInputWith(anyBlobs.closure()),
      pointers.rowsJoinedAt("to", anyBlobs.closure()),
      pointers.rowsJoinedAtClosureOf("to"),
    ]) {
      const [ofMore, ofClosure] = [await readMembers([farOfMore], query), await readMembers([farOfClosure], query)];
      expect(await closureLinksOfEach(ofMore)).toEqual(await closureLinksOfEach(ofClosure));
    }
    expect(await readMembers([farOfMore], anyBlobs)).toHaveLength(1);
    expect(await readMembers([farOfMore, apart], anyBlobs)).toHaveLength(2);
  });
});

describe("the closure of members", () => {
  it("holds a member that is no object, and nothing where there is no member", async () => {
    expect(linksOf(await readMembers([plain], anyBlobs.closure()))).toEqual([plain.link]);
    expect(await readMembers([], anyBlobs.closure())).toEqual([]);
  });
});

async function expectSameReadInTwoSteps(input: readonly Blob[], first: Query, next: Query): Promise<Blob[]> {
  const given = new MemberReads(await readInput(input), functions).bind(first);
  const inTwoSteps = await readRoots(new MemberReads(given, functions).bind(next));
  const inOneStep = await readMembers(input, next.replacingInputWith(first), functions);
  expect(await closureLinksOfEach(inTwoSteps)).toEqual(await closureLinksOfEach(inOneStep));
  return inTwoSteps;
}

describe("the members a query gives, passed as they are to a second query", () => {
  const input = [far, near, apart];

  it("give the same members and closures as the second query with the first in place of its input", async () => {
    const nearOfClosure = await expectSameReadInTwoSteps(input, selectingFar.closure(), selectingNear);
    expect(linksOf(nearOfClosure)).toEqual([near.link]);
  });

  it("give rows of each group within those of a grouping that the second query tells apart, though with the first in place of its input both group the same rows", async () => {
    type RootRows = typeof committedRoots;
    const rootRows = [far, near].map((root) =>
      encodeObject(committedRootSchema, { root: Reference.fromBlob(root), revision: 1 }),
    );
    const pairsOfEach = (one: RootRows, other: RootRows) =>
      one
        .groupedBy("root")
        .rowsOfEachGroup((ofOne) =>
          other
            .groupedBy("root")
            .rowsOfEachGroup((ofOther) =>
              ofOne.rowsJoinedWhere(ofOther, (sides) => [sides.same("revision", "revision")]),
            ),
        );
    const pairs = pairsOfEach(committedRoots, inputOf(rowType(committedRootSchema)));
    for (const first of [committedRoots, committedRoots.rowsWithin("revision", 1, 2)])
      expect(await expectSameReadInTwoSteps(rootRows, first, pairs)).toHaveLength(4);
    const ofOneGrouping = pairsOfEach(committedRoots, committedRoots);
    expect(await expectSameReadInTwoSteps(rootRows, committedRoots, ofOneGrouping)).toHaveLength(2);
  });

  it("hold, where they are rows that link to each member, the schema of the rows and the members linked to", async () => {
    const linkRows = anyBlobs.linkRows();
    const given = new MemberReads(await readInput(input)).bind(linkRows);
    const rows = await readRoots(given);
    expect(rows).toHaveLength(3);
    expect(linksOf(await readBlobs(given))).toEqual(
      linksOf([...rows, linkRows.rowSchema, far, near, plain, apart, pointer, card, schemaRoot]),
    );
    for (const held of [linkRows.rowSchema, far]) expect((await blobAt(given, held.link))?.link).toBe(held.link);
  });

  it("are read back, where they are rows that link to each member, as those members", async () => {
    const linkRows = anyBlobs.linkRows();
    const readBack = inputOf(linkRows.memberType).blobsLinkedAt("link");
    expect(linksOf(await expectSameReadInTwoSteps(input, linkRows, readBack))).toEqual(linksOf(input));
  });

  it("still read, where they are rows taken of others, the blobs that they link to", async () => {
    const taken = pointers.rowsTaking(linked, (taking) => [taking.field("to", "to")]);
    const blobsLinked = inputOf(taken.memberType).blobsLinkedAt("to");
    const read = await expectSameReadInTwoSteps(input, taken, blobsLinked);
    expect(linksOf(read)).toEqual(linksOf([near, plain]));
    expect(linksOf(read)).toEqual(linksOf(await readMembers(input, taken.blobsLinkedAt("to"))));
  });

  it("are given, where they are rows that link to each member, to a function with the closure of each row", async () => {
    const linkRows = anyBlobs.linkRows();
    const rowsOfFunction = inputOf(linkRows.memberType).rowsOfFunction(linkedOfLinkRow);
    const read = await expectSameReadInTwoSteps(input, linkRows, rowsOfFunction);
    expect(linksOf(read)).toEqual(linksOf(input.map(linkedTo)));
    expect(linksOf(read)).toEqual(
      linksOf(await readMembers(input, linkRows.rowsOfFunction(linkedOfLinkRow), functions)),
    );
  });

  it("give, where they are joined rows, a field of the row on the left to rows taken of them", async () => {
    const joined = pointers.rowsJoinedAtClosureOf("to");
    const takingReach = (rows: typeof joined) =>
      rows.rowsTaking(reach, (taking) => [taking.fieldAt("to", "left", "to"), taking.field("reached", "right")]);
    const read = await expectSameReadInTwoSteps(input, joined, takingReach(inputOf(joined.memberType)));
    const reachOf = (to: Blob, reached: Blob) =>
      encodeObject(reach, { to: Reference.fromBlob(to), reached: Reference.fromBlob(reached) });
    expect(linksOf(read)).toEqual(linksOf([near, plain, pointer, schemaRoot].map((reached) => reachOf(near, reached))));
    expect(linksOf(read)).toEqual(linksOf(await readMembers(input, takingReach(joined))));
  });

  it("give, where they are rows put in order, the rows that each is of", async () => {
    const ordered = pointers.orderedBy(ascending("to"));
    const firstOf = (rows: typeof ordered) =>
      rows.rowsWithin("index", 0, 1).collectionLinkedAt("row", pointers.memberType);
    const read = await expectSameReadInTwoSteps(input, ordered, firstOf(inputOf(ordered.memberType)));
    const [first] = [far, near].toSorted((one, other) => (one.data.to.link < other.data.to.link ? -1 : 1));
    assert.exists(first);
    expect(linksOf(read)).toEqual([first.link]);
    expect(linksOf(read)).toEqual(linksOf(await readMembers(input, firstOf(ordered))));
  });
});

describe("the members a query gives of another in place of its input within what is given of each group", () => {
  const input = [far, near, apart];

  it("are those it gives of the same members read there, as the rows of the group are read of no input", async () => {
    const joinedInGroup = pointers
      .groupedBy("to")
      .rowsOfEachGroup((group) => group.linkRows().rowsJoinedAt("link", group));
    const replacedInGroup = pointers
      .groupedBy("to")
      .rowsOfEachGroup((group) =>
        inputOf(group.linkRows().memberType).rowsJoinedAt("link", group).replacingInputWith(group.linkRows()),
      );
    const joined = await readMembers(input, joinedInGroup);
    expect(joined).toHaveLength(2);
    expect(linksOf(await readMembers(input, replacedInGroup))).toEqual(linksOf(joined));
  });

  it("are those of the group they are read of, where the query gives rows of each group of the grouping of that group", async () => {
    const cardsHeld = [cardOf({ at: 1, name: "first" }), cardOf({ at: 2, name: "second" })];
    type Cards = RowQuery<typeof card>;
    const pairsOfEachGroup = (
      pairsOf: (group: Cards, others: (given: (other: Cards) => Query) => Query, all: Cards) => Query,
    ) =>
      cards.groupedBy("to").rowsOfEachGroup((all) => {
        const byAt = all.groupedBy("at");
        return byAt.rowsOfEachGroup((group) => pairsOf(group, (given) => byAt.rowsOfEachGroup(given), all));
      });
    const replacedInGroup = pairsOfEachGroup((group, ofEachOther) =>
      ofEachOther((other) =>
        inputOf(group.memberType).rowsJoinedWhere(other, (sides) => [sides.same("to", "to")]),
      ).replacingInputWith(group),
    );
    const joinedToAll = pairsOfEachGroup((group, _, all) =>
      group.rowsJoinedWhere(all, (sides) => [sides.same("to", "to")]),
    );
    const joined = await readMembers(cardsHeld, joinedToAll);
    expect(joined).toHaveLength(4);
    expect(linksOf(await readMembers(cardsHeld, replacedInGroup))).toEqual(linksOf(joined));
  });
});

describe("a query read back of its object", () => {
  const input = [far, near, apart];

  it("gives the members that the query gives, also where it reads the rows that rows link to as rows", async () => {
    const ordered = pointers.orderedBy(ascending("to"));
    const kept = inputOf(ordered.memberType)
      .collectionLinkedAt("row", pointers.memberType)
      .rowsWhere("to", plain.link)
      .replacingInputWith(ordered);
    const readBack = await readQuery(kept.node.object);
    expect(readBack.node.object.link).toBe(kept.node.object.link);
    expect(linksOf(await readMembers(input, kept))).toEqual([near.link]);
    expect(linksOf(await readMembers(input, readBack))).toEqual([near.link]);
  });
});

function referencesIn(value: unknown): Reference<unknown>[] {
  if (value instanceof Reference) return [value];
  return Array.isArray(value) ? value.flatMap(referencesIn) : [];
}

async function expectMemberOfType(member: Blob, memberType: MemberType): Promise<void> {
  if (memberType instanceof ObjectType) expect(checkObject(member)).toBeInstanceOf(TaggedObject);
  if (!(memberType instanceof RowType)) return;
  const row = objectFitting(member, memberType.rowSchema);
  assert.exists(row);
  for (const [field, typeLinked] of memberType.linkedTypes)
    for (const reference of referencesIn(row.data[field])) await expectMemberOfType(await reference.read(), typeLinked);
}

describe("the members read of a query", () => {
  const input = [far, near, apart, plain, cardOf({ at: 5, others: [Reference.fromBlob(near)] })];
  const joined = pointers.rowsJoinedAt("to", pointers);
  const queries: readonly Query[] = [
    anyBlobs,
    anyBlobs.objects(),
    anyBlobs.objects().objectRows(),
    pointers,
    anyBlobs.closure(),
    anyBlobs.linkRows(),
    joined,
    joined.linkRows(),
    joined.linkRows().blobsLinkedAt("link"),
    joined.groupedBy("left").rowsOfEachGroup((group) => group),
    joined.orderedBy(ascending("left")).rowsWithin("index", 0, 1),
    joined.rowsTaking(reach, (taking) => [taking.fieldAt("to", "left", "to"), taking.field("reached", "right")]),
    joined
      .rowsTaking(linked, (taking) => [taking.link("to")])
      .union(pointers.rowsTaking(linked, (taking) => [taking.link("to")])),
    pointers.rowsJoinedAtLinksOf("to"),
    pointers.rowsLeftJoinedWhere(pointers, (sides) => [sides.same("to", "to")]),
    cards.rowsUnnestedAt("others"),
    cards.objectRows(),
    inputOf(joined.memberType).collectionLinkedAt("left", pointers.memberType).replacingInputWith(joined),
  ];

  it("are each of the type that the query tells, and so is what each links to, link after link", async () => {
    for (const query of queries) {
      const members = await readMembers(input, query);
      expect(members.length).toBeGreaterThan(0);
      for (const member of members) await expectMemberOfType(member, query.memberType);
    }
  });

  it("are, read back through the rows that link to each, the same members with the same closures", async () => {
    for (const query of queries) {
      const readBack = await readMembers(input, query.linkRows().blobsLinkedAt("link"));
      expect(await closureLinksOfEach(readBack)).toEqual(await closureLinksOfEach(await readMembers(input, query)));
    }
  });
});

describe("the rows read of members", () => {
  const written = [
    cardOf({ at: 300, name: "b", rank: 2, to: Reference.fromBlob(near) }),
    cardOf({ at: 5, name: "Zoë", rank: 2 }),
    cardOf({ at: 5, name: "a" }),
    cardOf({ at: -7, name: "ab", rank: 0, others: [Reference.fromBlob(plain), Reference.fromBlob(near)] }),
  ];
  const input = [...written, near, plain];
  const namesOf = (rows: readonly Card[]) => rows.map(({ data }) => data.name);
  const namesRead = async (rows: RowQuery<typeof card>) =>
    namesOf(await readRows(new MemberReads(await readInput(input)), rows)).toSorted();
  const namesInOrder = async (ordered: ReturnType<typeof cards.orderedBy>) => {
    const reads = new MemberReads(await readInput(input));
    const rows = rowsInIndexOrder(await readRows(reads, ordered));
    expect(rows.map(({ data }) => data.index)).toEqual(rows.map((_, index) => index));
    return namesOf(
      await Promise.all(rows.map(async ({ data }) => objectFitting(await data.row.read(), card) ?? apart)),
    );
  };

  it("are the objects of a schema among the members, and the objects among them", async () => {
    expect(await namesRead(cards)).toEqual(["Zoë", "a", "ab", "b"]);
    const objects = await readMembers(input, anyBlobs.objects());
    expect(linksOf(objects)).toEqual(linksOf([...written, near]));
    expect(new Set(objects.map(({ type }) => type))).toEqual(new Set([card.link, pointer.link]));
    expect(linksOf(await readMembers(input, cards.rowsOf(pointer)))).toEqual([]);
  });

  it("are kept where a field holds a value, is within a range, is at most another, or is left out", async () => {
    expect(await namesRead(cards.rowsWhere("at", 5))).toEqual(["Zoë", "a"]);
    expect(await namesRead(cards.rowsWhere("to", near.link))).toEqual(["b"]);
    expect(await namesRead(cards.rowsWithin("at", -7, 5))).toEqual(["ab"]);
    expect(await namesRead(cards.rowsWithin("at", 5, 301))).toEqual(["Zoë", "a", "b"]);
    expect(await namesRead(cards.rowsAtMost("rank", "at"))).toEqual(["Zoë", "b"]);
    expect(await namesRead(cards.rowsLacking("rank"))).toEqual(["a"]);
    expect(
      await namesRead(cards.rowsWhere("at", 5).union(cards.rowsLacking("rank"), cards.rowsWhere("at", 300))),
    ).toEqual(["Zoë", "a", "b"]);
  });

  it("are put in order by the values held, one left out first, and rows that hold the same by their other fields", async () => {
    expect(await namesInOrder(cards.orderedBy(ascending("at")))).toEqual(["ab", "Zoë", "a", "b"]);
    expect(await namesInOrder(cards.orderedBy(descending("at"), descending("name")))).toEqual(["b", "a", "Zoë", "ab"]);
    expect(await namesInOrder(cards.orderedBy(ascending("name")))).toEqual(["Zoë", "a", "ab", "b"]);
    expect(await namesInOrder(cards.orderedBy(ascending("rank"), descending("at")))).toEqual(["a", "ab", "b", "Zoë"]);
    expect(await namesInOrder(cards.orderedBy(descending("rank")))).toEqual(["Zoë", "b", "ab", "a"]);
    expect(await namesInOrder(cards.orderedBy(descending("others")))).toEqual(["ab", "Zoë", "a", "b"]);
  });

  it("are put in order by the items of an array one after another, one that another begins with first", async () => {
    const list = schema("List", { items: array(integer()) });
    const lists = [[10], [2, 1], [2], []].map((items) => encodeObject(list, { items }));
    const ordered = rowsInIndexOrder(
      await readRows(new MemberReads(await readInput(lists)), anyBlobs.rowsOf(list).orderedBy(ascending("items"))),
    );
    const itemsInOrder: (readonly number[] | undefined)[] = [];
    for (const { data } of ordered) itemsInOrder.push(objectFitting(await data.row.read(), list)?.data.items);
    expect(itemsInOrder).toEqual([[], [2], [2, 1], [10]]);
  });

  it("are joined where fields hold the same, and each row on the left is given alone where none on the right does", async () => {
    const reads = new MemberReads(await readInput(input));
    const namesJoined = async (
      rows: RowQuery<ReturnType<typeof cards.rowsLeftJoinedWhere<typeof card>>["rowSchema"]>,
    ) => {
      const names: string[] = [];
      for (const { data } of await readRows(reads, rows)) {
        const [left, right] = [await data.left.read(), await data.right?.read()];
        const nameOf = (blob: Blob | undefined) =>
          blob === undefined ? "" : (objectFitting(blob, card)?.data.name ?? "");
        names.push(`${nameOf(left)}=${nameOf(right)}`);
      }
      return names.toSorted();
    };
    const ranked = cards.rowsWhere("rank", 2);
    expect(await reads.bind(ranked.rowsJoinedWhere(cards, (sides) => [sides.same("at", "at")])).readRootCount()).toBe(
      3,
    );
    expect(await namesJoined(cards.rowsLeftJoinedWhere(ranked, (sides) => [sides.same("rank", "rank")]))).toEqual([
      "Zoë=Zoë",
      "Zoë=b",
      "a=",
      "ab=",
      "b=Zoë",
      "b=b",
    ]);
  });

  it("are joined at the links of what a link leads to, and unnested of the items of an array", async () => {
    const reads = new MemberReads(await readInput(input));
    const atLinks = await readRows(reads, cards.rowsWhere("name", "b").rowsJoinedAtLinksOf("to"));
    expect(linksOf(atLinks.map(({ data }) => data.right))).toEqual(linksOf([pointer, plain]));
    const unnested = rowsInIndexOrder(await readRows(reads, cards.rowsUnnestedAt("others")));
    expect(unnested.map(({ data }) => [data.index, data.item.link])).toEqual([
      [0, plain.link],
      [1, near.link],
    ]);
    expect(linksOf(await readRoots(reads.bind(cards.rowsUnnestedAt("others").blobsLinkedAt("row"))))).toEqual(
      linksOf(written.slice(3)),
    );
  });

  it("are given of each group, also of each group within a group, and of no group outside what is given of each", async () => {
    const latestOf = (group: RowQuery<typeof card>) =>
      group.orderedBy(descending("name")).rowsWithin("index", 0, 1).collectionLinkedAt("row", group.memberType);
    expect(await namesRead(cards.groupedBy("to").rowsOfEachGroup(latestOf))).toEqual(["ab", "b"]);
    const withinEachDestination = cards
      .groupedBy("to")
      .rowsOfEachGroup((group) => group.groupedBy("at").rowsOfEachGroup(latestOf));
    expect(await namesRead(withinEachDestination)).toEqual(["a", "ab", "b"]);
    const groups: RowQuery<typeof card>[] = [];
    cards.groupedBy("at").rowsOfEachGroup((group) => {
      groups.push(group);
      return group;
    });
    const [group] = groups;
    assert.exists(group);
    const refusal = "the rows of a group of Card are read outside what is given of each group";
    await expect(namesRead(group)).rejects.toThrow(refusal);
    const ofOtherGrouping = cards
      .rowsWhere("at", 5)
      .groupedBy("at")
      .rowsOfEachGroup((inner) => inner.union(group));
    const ofSameGrouping = cards.groupedBy("at").rowsOfEachGroup((inner) => inner.union(group));
    for (const members of [input, []]) {
      await expect(readMembers(members, ofOtherGrouping)).rejects.toThrow(refusal);
      await expect(readMembers(members, ofSameGrouping)).resolves.toHaveLength(members.length === 0 ? 0 : 4);
    }
  });

  it("are given by a function of each object and its closure, and none of an object that the function throws on", async () => {
    const namesOfCard = new NamedFunction(crypto.randomUUID(), "names", linked, function* (object) {
      const read = objectFitting(object, card);
      if (read === undefined) return;
      yield { to: read.data.to };
      if (read.data.rank === 0) throw new Error("a card of no rank is given no row");
    });
    const rows = await readMembers(input, anyBlobs.rowsOfFunction(namesOfCard), new FunctionTable([namesOfCard]));
    expect(linksOf(rows)).toEqual(linksOf([plain, near].map(linkedTo)));
    await expect(readMembers(input, anyBlobs.rowsOfFunction(namesOfCard))).rejects.toThrow(
      "the table of functions holds none",
    );
  });

  it("are not read where the table of functions holds no function of the name that gives rows of the schema, though no object is given to that function", async () => {
    const linkedOfCard = new NamedFunction(crypto.randomUUID(), "linked of a card", linked, function* (object) {
      const read = objectFitting(object, card);
      if (read !== undefined) yield { to: read.data.to };
    });
    const ofOtherRows = new NamedFunction(linkedOfCard.name, "pointers", pointer, () => []);
    const ofNoGroup = cards
      .rowsWhere("at", 1)
      .groupedBy("at")
      .rowsOfEachGroup((group) => group.rowsOfFunction(linkedOfCard));
    const taken = cards.rowsWhere("at", 300).rowsTaking(linked, (taking) => [taking.field("to", "to")]);
    const eitherRows = taken.union(ofNoGroup);
    const refusal = `rows of Linked are given by the function named ${linkedOfCard.name}, and the table of functions holds none`;
    for (const functions of [undefined, new FunctionTable([ofOtherRows])]) {
      for (const members of [input, []]) {
        await expect(readMembers(members, ofNoGroup, functions)).rejects.toThrow(refusal);
        await expect(readMembers(members, eitherRows, functions)).rejects.toThrow(refusal);
      }
      const readBack = await readQuery(eitherRows.node.object);
      await expect(readMembers(input, readBack, functions)).rejects.toThrow(refusal);
    }
    const rows = await readMembers(input, eitherRows, new FunctionTable([linkedOfCard]));
    expect(linksOf(rows)).toEqual([linkedTo(near).link]);
  });

  it("are given by a function with the closure it was given, whatever its references read, so they are members that another query reads", async () => {
    const linkedToItself = new NamedFunction(crypto.randomUUID(), "linked to itself", linked, function* (object) {
      yield { to: new Reference<unknown>(object.link, noBlobs) };
    });
    const given = pointers.rowsOfFunction(linkedToItself);
    const rows = await readMembers(input, given, new FunctionTable([linkedToItself]));
    expect(linksOf(rows)).toEqual([linkedTo(near).link]);
    expect(linksOf(await readMembers(rows, anyBlobs.closure()))).toEqual(
      linksOf([linkedTo(near), linked, near, plain, pointer, schemaRoot]),
    );
  });

  it("are not read of a member that is not of the type its input is read as", async () => {
    await expect(readMembers([plain], inputOf(objectType))).rejects.toThrow(`${plain.link} is not an object`);
    await expect(readMembers([near], inputOf(cards.memberType))).rejects.toThrow(
      `the object is written to ${pointer.link}, not to ${card.link}`,
    );
    const ordered = inputOf(cards.orderedBy().memberType);
    const orderedPointer = encodeObject(orderedRowSchema<typeof pointer>(), {
      index: 0,
      row: Reference.fromBlob(near),
    });
    await expect(readMembers([orderedPointer], ordered.blobsLinkedAt("row"))).rejects.toThrow(
      `the object is written to ${pointer.link}, not to ${card.link}`,
    );
  });
});
