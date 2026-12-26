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
  type Blobs,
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
  type Rows,
  RowType,
  readCollection,
  rowsInIndexOrder,
  rowType,
} from "../src/index.ts";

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

const rootsOf = async (collection: Closed<Collection<Blob>>): Promise<Blob[]> => [
  ...(await collection.readRoots()).members.values(),
];

const blobsOf = async (collection: Closed<Collection<Blob>>): Promise<Blob[]> => [
  ...(await collection.readBlobs()).members.values(),
];

const membersRead = async (input: readonly Blob[], collection: Blobs, functions?: FunctionTable) =>
  rootsOf(await new MemberReads(await readInput(input), functions).membersOf(collection));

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
    expect(linksOf(await membersRead(input, anyBlobs))).toEqual(linksOf(input));
    const closure = await membersRead(input, anyBlobs.closure());
    expect(linksOf(closure)).toEqual(linksOf(await blobsReachedFrom(input)));
    expect(linksOf(closure)).toEqual(linksOf([far, near, plain, apart, pointer, card, schemaRoot]));
    expect(await new MemberReads(await readInput(input)).rowCountOf(anyBlobs.closure())).toBe(7);
  });

  it("are kept one by one where a query selects among them, and one kept still reads what it links to", async () => {
    const [kept, ...others] = await new MemberReads(await readInput(input)).rowsOf(selectingFar);
    assert.exists(kept);
    expect(others).toEqual([]);
    expect(kept.link).toBe(far.link);
    expect((await kept.data.to.read()).link).toBe(near.link);
    expect(linksOf(await blobsReachedFrom([kept]))).toEqual(linksOf([far, near, plain, pointer, schemaRoot]));
  });

  it("are given, where a query selects among them, with the blobs that they reach, which the closure of the query gives as members", async () => {
    const reads = new MemberReads(await readInput(input));
    const kept = await reads.membersOf(selectingFar);
    expect(linksOf(await rootsOf(kept))).toEqual([far.link]);
    expect(linksOf(await blobsOf(kept))).toEqual(linksOf([far, near, plain, pointer, schemaRoot]));
    const closure = await reads.membersOf(selectingFar.closure());
    expect(linksOf(await rootsOf(closure))).toEqual(linksOf(await blobsOf(kept)));
    expect(linksOf(await blobsOf(closure))).toEqual(linksOf(await blobsOf(kept)));
  });

  it("are given with all that they reach where their closure is taken, and the closure of that is the same", async () => {
    const closure = selectingFar.closure();
    expect(linksOf(await membersRead(input, closure))).toEqual(linksOf([far, near, plain, pointer, schemaRoot]));
    expect(linksOf(await membersRead(input, closure.closure()))).toEqual(
      linksOf([far, near, plain, pointer, schemaRoot]),
    );
  });

  it("are joined with and selected among the members alone, and not what the members reach, unless the closure is taken", async () => {
    expect(await membersRead(input, selectingNear.boundTo(selectingFar))).toEqual([]);
    const nearOfClosure = await membersRead(input, selectingNear.boundTo(selectingFar.closure()));
    expect(linksOf(nearOfClosure)).toEqual([near.link]);
    expect(linksOf(await blobsReachedFrom(nearOfClosure))).toEqual(linksOf([near, plain, pointer, schemaRoot]));
    expect(await membersRead(input, selectingFar.rowsJoinedAt("to", selectingFar))).toEqual([]);
    expect(await membersRead(input, selectingFar.rowsJoinedAt("to", selectingFar.closure()))).toHaveLength(1);
  });

  it("settle what one query gives, as it gives of each input what that input holds", async () => {
    const closure = await membersRead(input, selectingFar.closure());
    expect(await membersRead(input, selectingNear)).toHaveLength(1);
    expect(await membersRead([far], selectingNear)).toHaveLength(0);
    expect(await membersRead(closure, selectingNear)).toHaveLength(1);
  });
});

describe("a member read of a scope that holds more than its closure", () => {
  it("gives a query what the member read of its closure alone gives, and adds a member only where it is given as one", async () => {
    const held = await blobsReachedFrom([far, near, apart]);
    const farOfMore = new TaggedObject(far, new ExtendedScope(noBlobs, held));
    const farOfClosure = (await Closure.readFrom(far)).root;
    expect(await blobAt(farOfMore.scope, apart.link)).toBeDefined();
    expect(await blobAt(farOfClosure.scope, apart.link)).toBeUndefined();
    for (const collection of [
      anyBlobs,
      anyBlobs.closure(),
      selectingNear.boundTo(anyBlobs.closure()),
      pointers.rowsJoinedAt("to", anyBlobs.closure()),
      pointers.rowsJoinedAtClosureOf("to"),
    ]) {
      const [ofMore, ofClosure] = [
        await membersRead([farOfMore], collection),
        await membersRead([farOfClosure], collection),
      ];
      expect(await closureLinksOfEach(ofMore)).toEqual(await closureLinksOfEach(ofClosure));
    }
    expect(await membersRead([farOfMore], anyBlobs)).toHaveLength(1);
    expect(await membersRead([farOfMore, apart], anyBlobs)).toHaveLength(2);
  });
});

describe("the closure of members", () => {
  it("holds a member that is no object, and nothing where there is no member", async () => {
    expect(linksOf(await membersRead([plain], anyBlobs.closure()))).toEqual([plain.link]);
    expect(await membersRead([], anyBlobs.closure())).toEqual([]);
  });
});

async function expectSameReadInTwoSteps(input: readonly Blob[], first: Blobs, next: Blobs): Promise<Blob[]> {
  const given = await new MemberReads(await readInput(input), functions).membersOf(first);
  const inTwoSteps = await rootsOf(await new MemberReads(given, functions).membersOf(next));
  const bound = await membersRead(input, next.boundTo(first), functions);
  expect(await closureLinksOfEach(inTwoSteps)).toEqual(await closureLinksOfEach(bound));
  return inTwoSteps;
}

describe("the members a query gives, given as they are as the input of another", () => {
  const input = [far, near, apart];

  it("give what the other bound to the query gives of the input of the query", async () => {
    const nearOfClosure = await expectSameReadInTwoSteps(input, selectingFar.closure(), selectingNear);
    expect(linksOf(nearOfClosure)).toEqual([near.link]);
  });

  it("give rows of each group within those of a grouping that the other tells apart, though bound both group the same rows", async () => {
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
    const given = await new MemberReads(await readInput(input)).membersOf(linkRows);
    const rows = await rootsOf(given);
    expect(rows).toHaveLength(3);
    expect(linksOf(await blobsOf(given))).toEqual(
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
    expect(linksOf(read)).toEqual(linksOf(await membersRead(input, taken.blobsLinkedAt("to"))));
  });

  it("are given, where they are rows that link to each member, to a function with the closure of each row", async () => {
    const linkRows = anyBlobs.linkRows();
    const rowsOfFunction = inputOf(linkRows.memberType).rowsOfFunction(linkedOfLinkRow);
    const read = await expectSameReadInTwoSteps(input, linkRows, rowsOfFunction);
    expect(linksOf(read)).toEqual(linksOf(input.map(linkedTo)));
    expect(linksOf(read)).toEqual(
      linksOf(await membersRead(input, linkRows.rowsOfFunction(linkedOfLinkRow), functions)),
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
    expect(linksOf(read)).toEqual(linksOf(await membersRead(input, takingReach(joined))));
  });

  it("give, where they are rows put in order, the rows that each is of", async () => {
    const ordered = pointers.orderedBy(ascending("to"));
    const firstOf = (rows: typeof ordered) =>
      rows.rowsWithin("index", 0, 1).collectionLinkedAt("row", pointers.memberType);
    const read = await expectSameReadInTwoSteps(input, ordered, firstOf(inputOf(ordered.memberType)));
    const [first] = [far, near].toSorted((one, other) => (one.data.to.link < other.data.to.link ? -1 : 1));
    assert.exists(first);
    expect(linksOf(read)).toEqual([first.link]);
    expect(linksOf(read)).toEqual(linksOf(await membersRead(input, firstOf(ordered))));
  });
});

describe("the members a query gives of members bound to it within what is given of each group", () => {
  const input = [far, near, apart];

  it("are those it gives of the same members read there, as the rows of the group are read of no input", async () => {
    const joinedInGroup = pointers
      .groupedBy("to")
      .rowsOfEachGroup((group) => group.linkRows().rowsJoinedAt("link", group));
    const boundInGroup = pointers
      .groupedBy("to")
      .rowsOfEachGroup((group) =>
        inputOf(group.linkRows().memberType).rowsJoinedAt("link", group).boundTo(group.linkRows()),
      );
    const joined = await membersRead(input, joinedInGroup);
    expect(joined).toHaveLength(2);
    expect(linksOf(await membersRead(input, boundInGroup))).toEqual(linksOf(joined));
  });

  it("are those of the group they are read of, where the query gives rows of each group of the grouping of that group", async () => {
    const cardsHeld = [cardOf({ at: 1, name: "first" }), cardOf({ at: 2, name: "second" })];
    type Cards = Rows<typeof card>;
    const pairsOfEachGroup = (
      pairsOf: (group: Cards, others: (given: (other: Cards) => Blobs) => Blobs, all: Cards) => Blobs,
    ) =>
      cards.groupedBy("to").rowsOfEachGroup((all) => {
        const byAt = all.groupedBy("at");
        return byAt.rowsOfEachGroup((group) => pairsOf(group, (given) => byAt.rowsOfEachGroup(given), all));
      });
    const boundInGroup = pairsOfEachGroup((group, ofEachOther) =>
      ofEachOther((other) =>
        inputOf(group.memberType).rowsJoinedWhere(other, (sides) => [sides.same("to", "to")]),
      ).boundTo(group),
    );
    const joinedToAll = pairsOfEachGroup((group, _, all) =>
      group.rowsJoinedWhere(all, (sides) => [sides.same("to", "to")]),
    );
    const joined = await membersRead(cardsHeld, joinedToAll);
    expect(joined).toHaveLength(4);
    expect(linksOf(await membersRead(cardsHeld, boundInGroup))).toEqual(linksOf(joined));
  });
});

describe("a query read back of its object", () => {
  const input = [far, near, apart];

  it("gives the members that the query gives, also where it reads the rows that rows link to as rows", async () => {
    const ordered = pointers.orderedBy(ascending("to"));
    const kept = inputOf(ordered.memberType)
      .collectionLinkedAt("row", pointers.memberType)
      .rowsWhere("to", plain.link)
      .boundTo(ordered);
    const readBack = await readCollection(kept.query.object);
    expect(readBack.query.object.link).toBe(kept.query.object.link);
    expect(linksOf(await membersRead(input, kept))).toEqual([near.link]);
    expect(linksOf(await membersRead(input, readBack))).toEqual([near.link]);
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

describe("the members read of a collection", () => {
  const input = [far, near, apart, plain, cardOf({ at: 5, others: [Reference.fromBlob(near)] })];
  const joined = pointers.rowsJoinedAt("to", pointers);
  const collections: readonly Blobs[] = [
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
    inputOf(joined.memberType).collectionLinkedAt("left", pointers.memberType).boundTo(joined),
  ];

  it("are each of the type that the collection tells, and so is what each links to, link after link", async () => {
    for (const collection of collections) {
      const members = await membersRead(input, collection);
      expect(members.length).toBeGreaterThan(0);
      for (const member of members) await expectMemberOfType(member, collection.memberType);
    }
  });

  it("are, read back through the rows that link to each, the same members with the same closures", async () => {
    for (const collection of collections) {
      const readBack = await membersRead(input, collection.linkRows().blobsLinkedAt("link"));
      expect(await closureLinksOfEach(readBack)).toEqual(
        await closureLinksOfEach(await membersRead(input, collection)),
      );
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
  const namesRead = async (rows: Rows<typeof card>) =>
    namesOf(await new MemberReads(await readInput(input)).rowsOf(rows)).toSorted();
  const namesInOrder = async (ordered: ReturnType<typeof cards.orderedBy>) => {
    const reads = new MemberReads(await readInput(input));
    const rows = rowsInIndexOrder(await reads.rowsOf(ordered));
    expect(rows.map(({ data }) => data.index)).toEqual(rows.map((_, index) => index));
    return namesOf(
      await Promise.all(rows.map(async ({ data }) => objectFitting(await data.row.read(), card) ?? apart)),
    );
  };

  it("are the objects of a schema among the members, and the objects among them", async () => {
    expect(await namesRead(cards)).toEqual(["Zoë", "a", "ab", "b"]);
    expect(linksOf(await membersRead(input, anyBlobs.objects()))).toEqual(linksOf([...written, near]));
    expect(linksOf(await membersRead(input, cards.rowsOf(pointer)))).toEqual([]);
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
      await new MemberReads(await readInput(lists)).rowsOf(anyBlobs.rowsOf(list).orderedBy(ascending("items"))),
    );
    const itemsInOrder: (readonly number[] | undefined)[] = [];
    for (const { data } of ordered) itemsInOrder.push(objectFitting(await data.row.read(), list)?.data.items);
    expect(itemsInOrder).toEqual([[], [2], [2, 1], [10]]);
  });

  it("are joined where fields hold the same, and each row on the left is given alone where none on the right does", async () => {
    const reads = new MemberReads(await readInput(input));
    const namesJoined = async (rows: Rows<ReturnType<typeof cards.rowsLeftJoinedWhere<typeof card>>["rowSchema"]>) => {
      const names: string[] = [];
      for (const { data } of await reads.rowsOf(rows)) {
        const [left, right] = [await data.left.read(), await data.right?.read()];
        const nameOf = (blob: Blob | undefined) =>
          blob === undefined ? "" : (objectFitting(blob, card)?.data.name ?? "");
        names.push(`${nameOf(left)}=${nameOf(right)}`);
      }
      return names.toSorted();
    };
    const ranked = cards.rowsWhere("rank", 2);
    expect(await reads.rowCountOf(ranked.rowsJoinedWhere(cards, (sides) => [sides.same("at", "at")]))).toBe(3);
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
    const atLinks = await reads.rowsOf(cards.rowsWhere("name", "b").rowsJoinedAtLinksOf("to"));
    expect(linksOf(atLinks.map(({ data }) => data.right))).toEqual(linksOf([pointer, plain]));
    const unnested = rowsInIndexOrder(await reads.rowsOf(cards.rowsUnnestedAt("others")));
    expect(unnested.map(({ data }) => [data.index, data.item.link])).toEqual([
      [0, plain.link],
      [1, near.link],
    ]);
    expect(linksOf(await rootsOf(await reads.membersOf(cards.rowsUnnestedAt("others").blobsLinkedAt("row"))))).toEqual(
      linksOf(written.slice(3)),
    );
  });

  it("are given of each group, also of each group within a group, and of no group outside what is given of each", async () => {
    const latestOf = (group: Rows<typeof card>) =>
      group.orderedBy(descending("name")).rowsWithin("index", 0, 1).collectionLinkedAt("row", group.memberType);
    expect(await namesRead(cards.groupedBy("to").rowsOfEachGroup(latestOf))).toEqual(["ab", "b"]);
    const withinEachDestination = cards
      .groupedBy("to")
      .rowsOfEachGroup((group) => group.groupedBy("at").rowsOfEachGroup(latestOf));
    expect(await namesRead(withinEachDestination)).toEqual(["a", "ab", "b"]);
    const groups: Rows<typeof card>[] = [];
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
      await expect(membersRead(members, ofOtherGrouping)).rejects.toThrow(refusal);
      await expect(membersRead(members, ofSameGrouping)).resolves.toHaveLength(members.length === 0 ? 0 : 4);
    }
  });

  it("are given by a function of each object and its closure, and none of an object that the function throws on", async () => {
    const namesOfCard = new NamedFunction(crypto.randomUUID(), "names", linked, function* (object) {
      const read = objectFitting(object, card);
      if (read === undefined) return;
      yield { to: read.data.to };
      if (read.data.rank === 0) throw new Error("a card of no rank is given no row");
    });
    const rows = await membersRead(input, anyBlobs.rowsOfFunction(namesOfCard), new FunctionTable([namesOfCard]));
    expect(linksOf(rows)).toEqual(linksOf([plain, near].map(linkedTo)));
    await expect(membersRead(input, anyBlobs.rowsOfFunction(namesOfCard))).rejects.toThrow(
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
        await expect(membersRead(members, ofNoGroup, functions)).rejects.toThrow(refusal);
        await expect(membersRead(members, eitherRows, functions)).rejects.toThrow(refusal);
      }
      const readBack = await readCollection(eitherRows.query.object);
      await expect(membersRead(input, readBack, functions)).rejects.toThrow(refusal);
    }
    const rows = await membersRead(input, eitherRows, new FunctionTable([linkedOfCard]));
    expect(linksOf(rows)).toEqual([linkedTo(near).link]);
  });

  it("are given by a function with the closure it was given, whatever its references read, so they are members that another query reads", async () => {
    const linkedToItself = new NamedFunction(crypto.randomUUID(), "linked to itself", linked, function* (object) {
      yield { to: new Reference<unknown>(object.link, noBlobs) };
    });
    const given = pointers.rowsOfFunction(linkedToItself);
    const rows = await membersRead(input, given, new FunctionTable([linkedToItself]));
    expect(linksOf(rows)).toEqual([linkedTo(near).link]);
    expect(linksOf(await membersRead(rows, anyBlobs.closure()))).toEqual(
      linksOf([linkedTo(near), linked, near, plain, pointer, schemaRoot]),
    );
  });

  it("are not read of a member that is not of the type its input is read as", async () => {
    await expect(membersRead([plain], inputOf(objectType))).rejects.toThrow(`${plain.link} is not an object`);
    await expect(membersRead([near], inputOf(cards.memberType))).rejects.toThrow(
      `the object is written to ${pointer.link}, not to ${card.link}`,
    );
    const ordered = inputOf(cards.orderedBy().memberType);
    const orderedPointer = encodeObject(orderedRowSchema<typeof pointer>(), {
      index: 0,
      row: Reference.fromBlob(near),
    });
    await expect(membersRead([orderedPointer], ordered.blobsLinkedAt("row"))).rejects.toThrow(
      `the object is written to ${pointer.link}, not to ${card.link}`,
    );
  });
});
