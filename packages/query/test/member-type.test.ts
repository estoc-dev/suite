import { type Blob, type DataObject, encodeObject, Reference, setOf, type TaggedObject } from "@estoc/object";
import { array, integer, link, optional, schema } from "@estoc/schema";
import { committedRootSchema } from "@estoc/store";
import { assert, describe, expect, expectTypeOf, it } from "vitest";
import {
  ascending,
  type Blobs,
  blobType,
  committedRoots,
  type Grouping,
  heldBlobs,
  heldObjects,
  inputOf,
  joinedRowSchema,
  type MemberType,
  membersTold,
  NamedFunction,
  type Objects,
  objectType,
  type Rows,
  RowType,
  readCollection,
  readMemberType,
  rowType,
} from "../src/index.ts";
import { linkedTypeSchema, memberTypeSchemas } from "../src/member-type.ts";

const parcel = schema("Parcel", {
  at: integer(),
  to: link(),
  from: optional(link()),
  others: array(link()),
});
const parcels = heldBlobs.rowsOf(parcel);

type Parcel = DataObject<typeof parcel>;

const receipt = schema("Receipt", { parcel: link<Parcel>(), at: integer() });
const receipts = heldBlobs.rowsOf(receipt);
const receiptsOfParcels = receipts.rowsJoinedAt("parcel", parcels);
const moment = schema("Moment", { at: integer() });

const typeLinkOf = (memberType: MemberType) => memberType.object.link;

const typeLinkedAt = (collection: Blobs, ...fields: readonly string[]) =>
  typeLinkOf(fields.reduce<MemberType>((type, field) => type.typeLinkedAt(field), collection.memberType));

const declaredBy = ({ query }: Blobs | Grouping) => ({ schema: query.object.schema.title, data: query.object.data });

const linkTo = ({ query }: Blobs) => Reference.fromBlob<unknown>(query.object);

describe("the type of the members of a collection", () => {
  it("is that of blobs, of objects, or of rows of a schema with no link told of", () => {
    expect(heldBlobs.memberType).toBe(blobType);
    expect(heldObjects.memberType).toBe(objectType);
    expect(parcels.memberType).toMatchObject({ rowSchema: parcel, linkedTypes: new Map() });
    expectTypeOf(parcels.memberType).toEqualTypeOf<MemberType<Parcel>>();
    expectTypeOf(heldObjects.memberType).toEqualTypeOf<MemberType<TaggedObject>>();
    expectTypeOf(heldBlobs.memberType).toEqualTypeOf<MemberType<Blob>>();
  });

  it("tells of rows made of others the type of what each link leads to", () => {
    const [ofParcels, ofReceipts] = [typeLinkOf(parcels.memberType), typeLinkOf(receipts.memberType)];
    expect(typeLinkedAt(parcels.linkRows(), "link")).toBe(ofParcels);
    expect(typeLinkedAt(heldBlobs.linkRows(), "link")).toBe(typeLinkOf(blobType));
    expect(typeLinkedAt(receiptsOfParcels, "left")).toBe(ofReceipts);
    expect(typeLinkedAt(receiptsOfParcels, "right")).toBe(ofParcels);
    for (const joined of [
      receipts.rowsJoinedWhere(parcels, (sides) => [sides.same("at", "at")]),
      receipts.rowsLeftJoinedWhere(parcels, (sides) => [sides.same("at", "at")]),
    ]) {
      expect(typeLinkedAt(joined, "left")).toBe(ofReceipts);
      expect(typeLinkedAt(joined, "right")).toBe(ofParcels);
    }
    expect(typeLinkedAt(parcels.orderedBy(ascending("at")), "row")).toBe(ofParcels);
    expect(typeLinkedAt(parcels.rowsUnnestedAt("others"), "row")).toBe(ofParcels);
    expect(typeLinkedAt(heldObjects.objectRows(), "object")).toBe(typeLinkOf(objectType));
    expect(typeLinkedAt(parcels.objectRows(), "object")).toBe(ofParcels);
  });

  it("tells a link that is read of bytes, given by a function, or reached through the links of an object to lead to blobs", () => {
    const receiptsOfObject = new NamedFunction(crypto.randomUUID(), "receipts", receipt, () => []);
    const ofBlobs = typeLinkOf(blobType);
    expect(typeLinkedAt(receipts, "parcel")).toBe(ofBlobs);
    expect(typeLinkedAt(heldBlobs.rowsOfFunction(receiptsOfObject), "parcel")).toBe(ofBlobs);
    expect(typeLinkedAt(receipts.rowsJoinedAtLinksOf("parcel"), "right")).toBe(ofBlobs);
    expect(typeLinkedAt(receipts.rowsJoinedAtClosureOf("parcel"), "right")).toBe(ofBlobs);
    expect(typeLinkedAt(parcels.rowsUnnestedAt("others"), "item")).toBe(ofBlobs);
    expect(typeLinkedAt(heldObjects.objectRows(), "schema")).toBe(ofBlobs);
  });

  it("is that of the rows kept, and of what is given of each group", () => {
    const ofJoined = typeLinkOf(receiptsOfParcels.memberType);
    for (const kept of [
      receiptsOfParcels.rowsWhere("right", parcel.link),
      receiptsOfParcels.groupedBy("left").rowsOfEachGroup((group) => group),
      receiptsOfParcels.linkRows().collectionLinkedAt("link", receiptsOfParcels.memberType),
    ])
      expect(typeLinkOf(kept.memberType)).toBe(ofJoined);
  });

  it("tells of rows taken of others what each link taken leads to, link after link", () => {
    const taken = schema("Taken", {
      joined: link(),
      receipt: link(),
      parcel: link(),
      at: integer(),
    });
    const rowsTaken = receiptsOfParcels
      .orderedBy(ascending("left"))
      .rowsTaking(taken, (taking) => [
        taking.field("joined", "row"),
        taking.fieldAt("receipt", "row", "left"),
        taking.fieldAt("parcel", "row", "right"),
        taking.field("at", "index"),
      ]);
    expect(typeLinkedAt(rowsTaken, "joined")).toBe(typeLinkOf(receiptsOfParcels.memberType));
    expect(typeLinkedAt(rowsTaken, "joined", "left")).toBe(typeLinkOf(receipts.memberType));
    expect(typeLinkedAt(rowsTaken, "receipt")).toBe(typeLinkOf(receipts.memberType));
    expect(typeLinkedAt(rowsTaken, "parcel")).toBe(typeLinkOf(parcels.memberType));
    const linking = schema("Linking", { taken: link() });
    expect(
      typeLinkedAt(
        rowsTaken.rowsTaking(linking, (taking) => [taking.link("taken")]),
        "taken",
        "receipt",
      ),
    ).toBe(typeLinkOf(receipts.memberType));
  });

  it("gives a field of the rows a link leads to however many links the rows were read through", () => {
    const takingAtOfLeft = (joinedRows: typeof receiptsOfParcels) =>
      joinedRows.rowsTaking(moment, (taking) => [taking.fieldAt("at", "left", "at")]);
    const readBack = receiptsOfParcels.linkRows().collectionLinkedAt("link", receiptsOfParcels.memberType);
    const givenAgain = receiptsOfParcels.groupedBy("left").rowsOfEachGroup((group) => group);
    expect(takingAtOfLeft(readBack).rowSchema).toBe(moment);
    expect(takingAtOfLeft(givenAgain).rowSchema).toBe(moment);
    expect(givenAgain.collectionLinkedAt("left", receipts.memberType).rowSchema).toBe(receipt);
    expect(
      givenAgain
        .linkRows()
        .collectionLinkedAt("link", givenAgain.memberType)
        .collectionLinkedAt("right", parcels.memberType).rowSchema,
    ).toBe(parcel);
  });

  it("is, of rows read back through the rows that link to each, the type and the class of those rows", () => {
    for (const collection of [heldBlobs, heldObjects, parcels, receiptsOfParcels]) {
      const readBack = collection.linkRows().blobsLinkedAt("link");
      expect(typeLinkOf(readBack.memberType)).toBe(typeLinkOf(collection.memberType));
      expect(membersTold(readBack)).toBe(membersTold(collection));
    }
  });

  it("is, of a union, the type that tells the most of those each collection put together is of", () => {
    const linkRowsOf = (collection: Blobs) => collection.linkRows();
    expect(typeLinkedAt(linkRowsOf(parcels).union(linkRowsOf(receipts)), "link")).toBe(typeLinkOf(objectType));
    expect(typeLinkedAt(linkRowsOf(parcels).union(linkRowsOf(heldBlobs)), "link")).toBe(typeLinkOf(blobType));
    const reached = receiptsOfParcels.union(receipts.rowsJoinedAtClosureOf("parcel"));
    expect(typeLinkedAt(reached, "left")).toBe(typeLinkOf(receipts.memberType));
    expect(typeLinkedAt(reached, "right")).toBe(typeLinkOf(blobType));
    expect(heldObjects.union(parcels).memberType).toBe(objectType);
    expect(heldBlobs.union(parcels).memberType).toBe(blobType);
  });

  it("fits a type that tells less of the members, and none that tells more or otherwise", () => {
    const [ofParcels, ofJoined] = [parcels.memberType, receiptsOfParcels.memberType];
    expect([ofParcels.fits(objectType), ofParcels.fits(blobType), objectType.fits(blobType)]).toEqual([
      true,
      true,
      true,
    ]);
    expect([blobType.fits(objectType), objectType.fits(ofParcels), ofParcels.fits(receipts.memberType)]).toEqual([
      false,
      false,
      false,
    ]);
    const joinedOf = (left: MemberType) => new RowType(joinedRowSchema(), [["left", left]]);
    expect(ofJoined.fits(rowType(joinedRowSchema()))).toBe(true);
    expect(ofJoined.fits(joinedOf(receipts.memberType))).toBe(true);
    expect(ofJoined.fits(joinedOf(objectType))).toBe(true);
    expect(ofJoined.fits(joinedOf(ofParcels))).toBe(false);
    expect(rowType(joinedRowSchema()).fits(joinedOf(objectType))).toBe(false);
    expect(rowType(joinedRowSchema()).fits(joinedOf(blobType))).toBe(true);
  });

  it("tells of a link, of one that may be left out, and of the items of an array, and of no field that holds no links, which the types refuse as well", () => {
    const told = rowType(parcel, (links) => [
      links.at("to", objectType),
      links.at("from", parcels.memberType),
      links.at("others", objectType),
    ]);
    expect([...told.linkedTypes.keys()]).toEqual(["to", "from", "others"]);
    expectTypeOf(told).toExtend<MemberType<Parcel>>();
    // @ts-expect-error a parcel holds an integer under `at`.
    expect(() => rowType(parcel, (links) => [links.at("at", blobType)])).toThrow(
      "a row of Parcel may hold no links under at",
    );
    // @ts-expect-error a receipt is typed to link to a parcel under `parcel`, and objects are told there.
    rowType(receipt, (links) => [links.at("parcel", objectType)]);
  });

  it("is written as one object whether a link is told to lead to blobs or is told nothing of", () => {
    const toBlobs = rowType(parcel, (links) => [links.at("to", blobType)]);
    expect(toBlobs.linkedTypes.size).toBe(0);
    expect(typeLinkOf(toBlobs)).toBe(typeLinkOf(rowType(parcel)));
    expect(toBlobs.typeLinkedAt("to")).toBe(blobType);
  });

  it("is told one type under a field, however often, and not two", () => {
    const refusal = "a row of Parcel is told to link to members of two types under to";
    expect(() => rowType(parcel, (links) => [links.at("to", objectType), links.at("to", parcels.memberType)])).toThrow(
      refusal,
    );
    expect(() => rowType(parcel, (links) => [links.at("to", blobType), links.at("to", objectType)])).toThrow(refusal);
    const toldTwice = rowType(parcel, (links) => [links.at("to", objectType), links.at("to", objectType)]);
    expect(typeLinkOf(toldTwice)).toBe(typeLinkOf(rowType(parcel, (links) => [links.at("to", objectType)])));
  });

  it("is not read of an object that tells two types under a field, or a link to lead to blobs", async () => {
    const linkedTypeOf = (field: string, type: MemberType) =>
      Reference.fromBlob<unknown>(
        encodeObject(linkedTypeSchema, { field, type: Reference.fromBlob<unknown>(type.object) }),
      );
    const writtenWith = (...links: readonly Reference<unknown>[]) =>
      encodeObject(memberTypeSchemas.row, { rowSchema: Reference.fromBlob<unknown>(parcel), links: setOf(links) });
    const ofTwoTypes = writtenWith(linkedTypeOf("to", objectType), linkedTypeOf("to", parcels.memberType));
    await expect(readMemberType(ofTwoTypes)).rejects.toThrow(
      "a row of Parcel is told to link to members of two types under to",
    );
    const toBlobs = writtenWith(linkedTypeOf("to", blobType));
    await expect(readMemberType(toBlobs)).rejects.toThrow(
      `a query is declared with a link to ${toBlobs.link}, which leads to a type of rows that is written again as ${rowType(parcel).object.link}, so it is not written as a type is`,
    );
    const toObjects = writtenWith(linkedTypeOf("to", objectType));
    expect(typeLinkOf(await readMemberType(toObjects))).toBe(toObjects.link);
  });

  it("is read back of its object, with the type that each link is told to lead to", async () => {
    const nested = receiptsOfParcels.orderedBy(ascending("left")).memberType;
    for (const memberType of [blobType, objectType, parcels.memberType, nested]) {
      const readBack = await readMemberType(memberType.object);
      expect(typeLinkOf(readBack)).toBe(typeLinkOf(memberType));
      expect(typeLinkOf(readBack.typeLinkedAt("row").typeLinkedAt("right"))).toBe(
        typeLinkOf(memberType.typeLinkedAt("row").typeLinkedAt("right")),
      );
    }
    expect(await readMemberType(nested.object)).toMatchObject({
      rowSchema: { title: "Ordered Row" },
    });
  });
});

describe("an input", () => {
  it("is of the class that its type tells, and of rows of the schema of the type", () => {
    expect(membersTold(inputOf(blobType))).toBe("blobs");
    expect(membersTold(inputOf(objectType))).toBe("objects");
    expect(inputOf(parcels.memberType).rowSchema).toBe(parcel);
    expectTypeOf(inputOf(blobType)).toEqualTypeOf<Blobs>();
    expectTypeOf(inputOf(objectType)).toEqualTypeOf<Objects>();
    expectTypeOf(inputOf(parcels.memberType)).toEqualTypeOf<Rows<typeof parcel>>();
    expectTypeOf(inputOf(receiptsOfParcels.memberType)).toEqualTypeOf(receiptsOfParcels);
  });

  it("is declared by its type alone, so the inputs of one type are one collection", () => {
    const input = inputOf(receiptsOfParcels.memberType);
    expect(declaredBy(input)).toEqual({
      schema: "Input",
      data: { memberType: Reference.fromBlob(receiptsOfParcels.memberType.object) },
    });
    expect(inputOf(objectType).query.object.link).toBe(inputOf(objectType).query.object.link);
    expect(inputOf(objectType).query.object.link).not.toBe(inputOf(blobType).query.object.link);
    expect(input.rowsTaking(moment, (taking) => [taking.fieldAt("at", "left", "at")]).rowSchema).toBe(moment);
  });

  it("is read back of its object as an input of the same type and class", async () => {
    for (const input of [inputOf(blobType), inputOf(objectType), inputOf(receiptsOfParcels.memberType)]) {
      const readBack = await readCollection(input.query.object);
      expect(readBack.query.of).toBe("input");
      expect(readBack.query.object.link).toBe(input.query.object.link);
      expect(typeLinkOf(readBack.memberType)).toBe(typeLinkOf(input.memberType));
      expect(membersTold(readBack)).toBe(membersTold(input));
    }
  });
});

describe("the closure of a collection", () => {
  it("is of blobs, whatever the members of the collection are", () => {
    const closure = receiptsOfParcels.closure();
    expect(membersTold(closure)).toBe("blobs");
    expect(closure.memberType).toBe(blobType);
    expectTypeOf(closure).toEqualTypeOf<Blobs>();
    expect(declaredBy(closure)).toEqual({ schema: "Closure Of", data: { collection: linkTo(receiptsOfParcels) } });
  });

  it("is read back of its object", async () => {
    const closure = parcels.closure();
    const readBack = await readCollection(closure.query.object);
    expect(readBack.query).toMatchObject({ of: "closureOf", collection: { rowSchema: { title: "Parcel" } } });
    expect(readBack.query.object.link).toBe(closure.query.object.link);
  });
});

describe("a collection bound to another", () => {
  const atsOfLeft = inputOf(receiptsOfParcels.memberType).rowsTaking(moment, (taking) => [
    taking.fieldAt("at", "left", "at"),
  ]);

  it("is the collection declared of the other wherever it reads its input, and of its class and its type", () => {
    const bound = atsOfLeft.boundTo(receiptsOfParcels);
    expect(bound.rowSchema).toBe(moment);
    expect(typeLinkOf(bound.memberType)).toBe(typeLinkOf(atsOfLeft.memberType));
    expectTypeOf(bound).toEqualTypeOf<Rows<typeof moment>>();
    expect(declaredBy(bound)).toEqual(
      declaredBy(receiptsOfParcels.rowsTaking(moment, (taking) => [taking.fieldAt("at", "left", "at")])),
    );
    expect(declaredBy(parcels.boundTo(committedRoots))).toEqual(declaredBy(parcels));
  });

  it("is of a narrower class where the other tells more of its members than the collection reads its input as", () => {
    const bound = inputOf(blobType).boundTo(parcels);
    expectTypeOf(bound).toEqualTypeOf<Blobs>();
    expect(membersTold(bound)).toBe("rows of Parcel");
    expect(membersTold(inputOf(blobType).linkRows().blobsLinkedAt("link").boundTo(heldObjects))).toBe("objects");
  });

  it("reads the rows of a group of the grouping bound where it gives rows of each group, and as they are elsewhere", () => {
    const receiptsOfInput = inputOf(receipts.memberType);
    const firstOfEachGroup = receiptsOfInput
      .groupedBy("parcel")
      .rowsOfEachGroup((group) => group.orderedBy(ascending("at")).rowsWithin("index", 0, 1));
    const early = receipts.rowsWithin("at", 0, 9);
    expect(declaredBy(firstOfEachGroup.boundTo(early))).toEqual(
      declaredBy(
        early
          .groupedBy("parcel")
          .rowsOfEachGroup((group) => group.orderedBy(ascending("at")).rowsWithin("index", 0, 1)),
      ),
    );
    const joinedInGroup = receipts.groupedBy("parcel").rowsOfEachGroup((group) => {
      const joinedOfInput = inputOf(group.memberType).rowsJoinedWhere(group, (sides) => [sides.same("at", "at")]);
      expect(declaredBy(joinedOfInput.boundTo(early))).toEqual(
        declaredBy(early.rowsJoinedWhere(group, (sides) => [sides.same("at", "at")])),
      );
      return joinedOfInput.boundTo(group);
    });
    expect(declaredBy(joinedInGroup)).toEqual(
      declaredBy(
        receipts
          .groupedBy("parcel")
          .rowsOfEachGroup((group) => group.rowsJoinedWhere(group, (sides) => [sides.same("at", "at")])),
      ),
    );
  });

  describe("that gives rows of each group within those of a grouping it tells apart", () => {
    type RootRows = typeof committedRoots;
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
    const rootRowsOfInput = inputOf(rowType(committedRootSchema));
    const pairs = pairsOfEach(committedRoots, rootRowsOfInput);
    const early = committedRoots.rowsWithin("revision", 1, 2);
    const groupingsOf = ({ query }: Blobs) => {
      assert(query.of === "rowsOfEachGroup" && query.membersGiven.query.of === "rowsOfEachGroup");
      return [query.grouping, query.membersGiven.query.grouping].map(declaredBy);
    };
    const groupingOf = (rows: RootRows, ordinal: number) => ({
      schema: "Rows Grouped By",
      data: { rows: linkTo(rows), field: "root", ordinal },
    });

    it("tells them apart by their ordinals where bound both group the same rows, also once it is bound again or read back", async () => {
      expect(groupingsOf(pairs)).toEqual([groupingOf(committedRoots, 0), groupingOf(rootRowsOfInput, 0)]);
      const bound = pairs.boundTo(committedRoots);
      expect(groupingsOf(bound)).toEqual([groupingOf(committedRoots, 0), groupingOf(committedRoots, 1)]);
      expect(groupingsOf(bound.boundTo(early))).toEqual([groupingOf(early, 0), groupingOf(early, 1)]);
      expect(groupingsOf(pairs.boundTo(early))).toEqual([groupingOf(early, 0), groupingOf(early, 1)]);
      const readBack = await readCollection(bound.query.object);
      expect(readBack.query.object.link).toBe(bound.query.object.link);
      expect(groupingsOf(readBack)).toEqual(groupingsOf(bound));
    });

    it("keeps one grouping given within itself as one", () => {
      const ofOneGrouping = pairsOfEach(committedRoots, committedRoots);
      expect(declaredBy(ofOneGrouping.boundTo(committedRoots))).toEqual(declaredBy(ofOneGrouping));
      expect(groupingsOf(ofOneGrouping.boundTo(early))).toEqual([groupingOf(early, 0), groupingOf(early, 0)]);
    });

    it("tells a grouping bound apart from one that it reads a group of and gives no rows of each group of", () => {
      const boundWithin = committedRoots.groupedBy("root").rowsOfEachGroup((ofOne) =>
        rootRowsOfInput
          .groupedBy("root")
          .rowsOfEachGroup((ofOther) => ofOne.rowsJoinedWhere(ofOther, (sides) => [sides.same("revision", "revision")]))
          .boundTo(committedRoots),
      );
      expect(groupingsOf(boundWithin)).toEqual([groupingOf(committedRoots, 0), groupingOf(committedRoots, 1)]);
      expect(declaredBy(boundWithin)).toEqual(declaredBy(pairs.boundTo(committedRoots)));
    });
  });

  it("is not declared of members that are not of each type the collection reads its input as", () => {
    const refusal = "a query is bound to members that are not of a type it reads its input as";
    expect(() => atsOfLeft.boundTo(receiptsOfParcels.rowsWhere("right", parcel.link))).not.toThrow();
    expect(() => atsOfLeft.boundTo(receipts.rowsJoinedAtClosureOf("parcel"))).toThrow(refusal);
    expect(() => atsOfLeft.boundTo(heldBlobs.rowsOf(joinedRowSchema()))).toThrow(refusal);
    expect(() => atsOfLeft.boundTo(parcels)).toThrow(refusal);
    expect(() => inputOf(objectType).boundTo(heldBlobs)).toThrow(refusal);
    const readAsTwoTypes = inputOf(blobType).union(inputOf(objectType).rowsOf(parcel));
    expect(() => readAsTwoTypes.boundTo(parcels)).not.toThrow();
    expect(() => readAsTwoTypes.boundTo(heldBlobs)).toThrow(refusal);
    expect(() => receiptsOfParcels.boundTo(committedRoots)).not.toThrow();
    expect(() => receiptsOfParcels.boundTo(heldBlobs)).toThrow(refusal);
  });

  it("is held, where it is bound again, to the types that the members it was bound to read their input as", () => {
    const refusal = "a query is bound to members that are not of a type it reads its input as";
    const objectsOfInput = inputOf(objectType);
    const joinedOfInput = objectsOfInput.rowsOf(receipt).rowsJoinedAt("parcel", objectsOfInput.rowsOf(parcel));
    const bound = atsOfLeft.boundTo(joinedOfInput);
    expect(() => bound.boundTo(heldObjects)).not.toThrow();
    expect(() => bound.boundTo(heldBlobs)).toThrow(refusal);
  });

  it("is read back of its object as any collection declared of one input is", async () => {
    const bound = atsOfLeft.boundTo(receiptsOfParcels);
    const readBack = await readCollection(bound.query.object);
    expect(readBack.query).toMatchObject({ of: "rowsTaking", rows: { query: { of: "rowsJoinedAt" } } });
    expect(readBack.query.object.link).toBe(bound.query.object.link);
    expect(typeLinkOf(readBack.memberType)).toBe(typeLinkOf(bound.memberType));
  });
});
