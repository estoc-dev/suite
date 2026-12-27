import { type Blob, type DataObject, encodeObject, LinkValue, setOf, type TaggedObject } from "@estoc/object";
import { array, integer, link, optional, schema } from "@estoc/schema";
import { describe, expect, expectTypeOf, it } from "vitest";
import {
  ascending,
  blobType,
  type Grouping,
  heldBlobs,
  heldObjects,
  inputOf,
  joinedRowSchema,
  type MemberType,
  membersTold,
  NamedFunction,
  type ObjectQuery,
  objectType,
  type Query,
  type RowQuery,
  RowType,
  readMemberType,
  readQuery,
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

const typeLinkedAt = (query: Query, ...fields: readonly string[]) =>
  typeLinkOf(fields.reduce<MemberType>((type, field) => type.typeLinkedAt(field), query.memberType));

const declaredBy = ({ node }: Query | Grouping) => ({ schema: node.object.schema.title, data: node.object.data });

const linkTo = ({ node }: Query) => new LinkValue<unknown>(node.object.link);

describe("the type of the members of a query", () => {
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
    for (const query of [heldBlobs, heldObjects, parcels, receiptsOfParcels]) {
      const readBack = query.linkRows().blobsLinkedAt("link");
      expect(typeLinkOf(readBack.memberType)).toBe(typeLinkOf(query.memberType));
      expect(membersTold(readBack)).toBe(membersTold(query));
    }
  });

  it("is, of a union, the type that tells the most of those each query put together is of", () => {
    const linkRowsOf = (query: Query) => query.linkRows();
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
      links.typeForField("to", objectType),
      links.typeForField("from", parcels.memberType),
      links.typeForField("others", objectType),
    ]);
    expect([...told.linkedTypes.keys()]).toEqual(["to", "from", "others"]);
    expectTypeOf(told).toExtend<MemberType<Parcel>>();
    // @ts-expect-error a parcel holds an integer under `at`.
    expect(() => rowType(parcel, (links) => [links.typeForField("at", blobType)])).toThrow(
      "a row of Parcel may hold no links under at",
    );
    // @ts-expect-error a receipt is typed to link to a parcel under `parcel`, and objects are told there.
    rowType(receipt, (links) => [links.typeForField("parcel", objectType)]);
  });

  it("is written as one object whether a link is told to lead to blobs or is told nothing of", () => {
    const toBlobs = rowType(parcel, (links) => [links.typeForField("to", blobType)]);
    expect(toBlobs.linkedTypes.size).toBe(0);
    expect(typeLinkOf(toBlobs)).toBe(typeLinkOf(rowType(parcel)));
    expect(toBlobs.typeLinkedAt("to")).toBe(blobType);
  });

  it("is told one type under a field, however often, and not two", () => {
    const refusal = "a row of Parcel is told to link to members of two types under to";
    expect(() =>
      rowType(parcel, (links) => [links.typeForField("to", objectType), links.typeForField("to", parcels.memberType)]),
    ).toThrow(refusal);
    expect(() =>
      rowType(parcel, (links) => [links.typeForField("to", blobType), links.typeForField("to", objectType)]),
    ).toThrow(refusal);
    const toldTwice = rowType(parcel, (links) => [
      links.typeForField("to", objectType),
      links.typeForField("to", objectType),
    ]);
    expect(typeLinkOf(toldTwice)).toBe(typeLinkOf(rowType(parcel, (links) => [links.typeForField("to", objectType)])));
  });

  it("is not read of an object that tells two types under a field, or a link to lead to blobs", async () => {
    const linkedTypeOf = (field: string, type: MemberType) =>
      encodeObject(linkedTypeSchema, { field, type: type.object });
    const writtenWith = (...linkedTypes: readonly Blob[]) =>
      encodeObject(memberTypeSchemas.row, { rowSchema: parcel, links: setOf(linkedTypes) });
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
    expectTypeOf(inputOf(blobType)).toEqualTypeOf<Query>();
    expectTypeOf(inputOf(objectType)).toEqualTypeOf<ObjectQuery>();
    expectTypeOf(inputOf(parcels.memberType)).toEqualTypeOf<RowQuery<typeof parcel>>();
    expectTypeOf(inputOf(receiptsOfParcels.memberType)).toEqualTypeOf(receiptsOfParcels);
  });

  it("is declared by its type alone, so the inputs of one type are one query", () => {
    const input = inputOf(receiptsOfParcels.memberType);
    expect(declaredBy(input)).toEqual({
      schema: "Input",
      data: { memberType: new LinkValue(receiptsOfParcels.memberType.object.link) },
    });
    expect(inputOf(objectType).node.object.link).toBe(inputOf(objectType).node.object.link);
    expect(inputOf(objectType).node.object.link).not.toBe(inputOf(blobType).node.object.link);
    expect(input.rowsTaking(moment, (taking) => [taking.fieldAt("at", "left", "at")]).rowSchema).toBe(moment);
  });

  it("is read back of its object as an input of the same type and class", async () => {
    for (const input of [inputOf(blobType), inputOf(objectType), inputOf(receiptsOfParcels.memberType)]) {
      const readBack = await readQuery(input.node.object);
      expect(readBack.node.of).toBe("input");
      expect(readBack.node.object.link).toBe(input.node.object.link);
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
    expectTypeOf(closure).toEqualTypeOf<Query>();
    expect(declaredBy(closure)).toEqual({ schema: "Closure Of", data: { collection: linkTo(receiptsOfParcels) } });
  });

  it("is read back of its object", async () => {
    const closure = parcels.closure();
    const readBack = await readQuery(closure.node.object);
    expect(readBack.node).toMatchObject({ of: "closureOf", collection: { rowSchema: { title: "Parcel" } } });
    expect(readBack.node.object.link).toBe(closure.node.object.link);
  });
});
