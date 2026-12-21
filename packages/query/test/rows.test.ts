import {
  AbsentBlob,
  BareLink,
  Blob,
  Closure,
  type DataObject,
  type DataOf,
  digestOf,
  encodeObject,
  type FieldValuesOf,
  type Link,
  type LinkItem,
  ObjectValue,
  objectFormat,
  type Reader,
  Reference,
  SchemaObject,
  schemaRoot,
  setOf,
  TaggedObject,
  type ValueMap,
} from "@estoc/object";
import {
  type ArrayField,
  array,
  boolean,
  bytes,
  type IntegerItem,
  integer,
  link,
  optional,
  type StringItem,
  schema,
  set,
  string,
} from "@estoc/schema";
import { assert, describe, expect, expectTypeOf, it } from "vitest";
import {
  ascending,
  type Blobs,
  type CollectionQuery,
  committedBlobs,
  descending,
  fieldOf,
  type Grouping,
  heldBlobs,
  heldObjectSchema,
  heldObjects,
  type JoinedRowSchema,
  type JoinedSides,
  joinedRowSchema,
  type LeftJoinedRowSchema,
  leftJoinedRowSchema,
  linkSchema,
  membersTold,
  NamedFunction,
  type Objects,
  type OrderedRowSchema,
  orderedRowSchema,
  type Rows,
  type RowsOrderedBy,
  readCollection,
  requireRows,
  rowsInIndexOrder,
  rowsOrderedAs,
  type TakenFields,
  type UnnestedRowSchema,
  unnestedRowSchema,
} from "../src/index.ts";

const parcel = schema("Parcel", {
  at: integer(),
  to: link(),
  weight: optional(integer()),
  note: string(),
  stops: array(string()),
  from: optional(link()),
});
const parcels = heldBlobs.rowsOf(parcel);

type Parcel = DataObject<typeof parcel>;

const takenParcel = schema("Taken Parcel", { to: link(), parcel: link() });

const destination = schema("Destination", { to: link() });
const destinations = parcels.rowsTaking(destination, (taking) => [taking.field("to", "to")]);

const linkedDestination = schema("Linked Destination", {
  destination: link<DataObject<typeof destination>>(),
});

const receipt = schema("Receipt", { parcel: link<Parcel>(), at: integer() });
const receipts = heldBlobs.rowsOf(receipt);
const parcelOfReceipt = schema("Parcel Of Receipt", { parcel: link<Parcel>() });
const receiptsOfParcels = receipts.rowsJoinedAt("parcel", parcels);
// why: of the title of Receipt and a field more, so the compiler takes its rows for rows of Receipt.
const otherReceiptsOfParcels = heldBlobs
  .rowsOf(schema("Receipt", { parcel: link<Parcel>(), at: integer(), note: optional(string()) }))
  .rowsJoinedAt("parcel", parcels);
const moment = schema("Moment", { at: integer() });

type RowsOfAnyFields = { readonly query: CollectionQuery };

const linkTo = ({ query }: RowsOfAnyFields | Grouping) => Reference.fromBlob<unknown>(query.object);

type ObjectDeclaring<K extends CollectionQuery["of"]> = Extract<CollectionQuery, { readonly of: K }>["object"];

const declaredBy = ({ query }: RowsOfAnyFields | Grouping) => ({
  schema: query.object.schema.title,
  data: query.object.data,
});

const takenBy = ({ query }: RowsOfAnyFields) =>
  query.of === "rowsTaking"
    ? query.taken
        .map(({ of, object }) => ({ of, ...object.data }))
        .toSorted((one, other) => one.rowField.localeCompare(other.rowField))
    : [];

const isOrdered = <C extends Blobs>(collection: C): collection is C & { readonly query: RowsOrderedBy } =>
  collection.query.of === "rowsOrderedBy";

const sameIn = ({ query }: RowsOfAnyFields) =>
  query.of === "rowsJoinedWhere" || query.of === "rowsLeftJoinedWhere"
    ? query.same.map(({ data }) => data).toSorted((one, other) => one.field.localeCompare(other.field))
    : [];

describe("the rows of a schema", () => {
  it("are those of a schema object, and not of the schema root, where the types are checked", () => {
    expect(heldBlobs.rowsOf(parcel).rowSchema).toBe(parcel);
    // @ts-expect-error the schema root is no schema object.
    heldBlobs.rowsOf(schemaRoot);
  });
});

describe("rows taken of others", () => {
  it("are of the schema they are told what to take for", () => {
    expect(destinations.rowSchema).toBe(destination);
    expectTypeOf(destinations).toEqualTypeOf<Rows<typeof destination>>();
  });

  it("take the link of the rows read only for a field that links to such an object, where the types are checked", () => {
    // @ts-expect-error the link of a receipt is no link to a parcel.
    heldBlobs.rowsOf(receipt).rowsTaking(parcelOfReceipt, (taking) => [taking.link("parcel")]);
  });

  it("are told what they take by a function written for other rows where each field it tells fits these, where the types are checked", () => {
    const linkingToParcels = (taking: TakenFields<typeof parcel, typeof parcelOfReceipt>) =>
      [taking.link("parcel")] as const;
    parcels.rowsWhere("at", 1).rowsTaking(parcelOfReceipt, linkingToParcels);
    // @ts-expect-error the link of a receipt is no link to a parcel.
    heldBlobs.rowsOf(receipt).rowsTaking(parcelOfReceipt, linkingToParcels);
    const takingTo = (taking: TakenFields<typeof destination, typeof destination>) =>
      [taking.field("to", "to")] as const;
    expect(parcels.rowsTaking(destination, takingTo).rowSchema).toBe(destination);
  });

  it("are refused a field told by a method of other rows or kept from a list told for them, where the types are checked", () => {
    const linked = (link: TakenFields<typeof parcel, typeof parcelOfReceipt>["link"]) => link("parcel");
    const lists: (readonly [ReturnType<typeof linked>])[] = [];
    parcels.rowsTaking(parcelOfReceipt, (taking) => {
      const list = [linked(taking.link)] as const;
      lists.push(list);
      return list;
    });
    // @ts-expect-error the method is one of rows of receipts, which tell no link to a parcel.
    receipts.rowsTaking(parcelOfReceipt, (taking) => [linked(taking.link)]);
    for (const list of lists) {
      // @ts-expect-error the list was told for rows of parcels.
      receipts.rowsTaking(parcelOfReceipt, () => list);
    }
  });

  it("are not declared while a field is told nothing, also one of a schema that the types see fewer fields of", () => {
    const refusal = "rows of Taken Parcel are not told what they take for parcel";
    expect(() => parcels.rowsTaking(takenParcel, (taking) => [taking.field("to", "to")])).toThrow(refusal);
    const takingTo = (
      rowSchema: SchemaObject<{ readonly title: string; readonly fields: { readonly to: LinkItem } }>,
    ) => parcels.rowsTaking(rowSchema, (taking) => [taking.field("to", "to")]);
    expect(takingTo(destination).rowSchema).toBe(destination);
    expect(() => takingTo(takenParcel)).toThrow(refusal);
  });

  it("are not declared with no field told, which the types refuse as well", () => {
    // @ts-expect-error no field is told what it takes.
    expect(() => parcels.rowsTaking(destination, () => [])).toThrow(
      "rows of Destination are not told what they take for to",
    );
  });

  it("take a field that the rows read may leave out for a field they may leave out themselves, and for no other", () => {
    const weighed = schema("Weighed", { weight: optional(integer()) });
    expect(takenBy(parcels.rowsTaking(weighed, (taking) => [taking.field("weight", "weight")]))).toEqual([
      { of: "field", rowField: "weight", name: "weight" },
    ]);
    // @ts-expect-error a parcel may leave out its weight, and a moment holds `at`.
    expect(() => parcels.rowsTaking(moment, (taking) => [taking.field("at", "weight")])).toThrow(
      "the field at of Moment takes the field weight, which a row of Parcel may leave out",
    );
  });

  it("are not declared with a field given another type than it holds, which the types refuse as well", () => {
    // @ts-expect-error a string is taken for an integer.
    expect(() => parcels.rowsTaking(moment, (taking) => [taking.field("at", "note")])).toThrow(
      "the field at of Moment holds integer, and is given string",
    );
    // @ts-expect-error a link is taken for an integer.
    expect(() => parcels.rowsTaking(moment, (taking) => [taking.link("at")])).toThrow(
      "the field at of Moment holds integer, and is given link",
    );
  });

  it("take a link named as the schema is made for a link to what each link of the schema leads to, and for no other, which the types alone refuse", () => {
    const linkingAt = (name: string) => heldBlobs.rowsOf(schema("Linking", { [name]: link<Parcel>() }));
    expect(
      takenBy(linkingAt("parcel").rowsTaking(parcelOfReceipt, (taking) => [taking.field("parcel", "parcel")])),
    ).toEqual([{ of: "field", rowField: "parcel", name: "parcel" }]);
    const linkingAlsoAt = (name: string) =>
      heldBlobs.rowsOf(schema("Linking Also", { [name]: link<Parcel>(), to: link() }));
    expect(() =>
      linkingAlsoAt("parcel").rowsTaking(parcelOfReceipt, (taking) => [
        // @ts-expect-error a link of the rows is said to lead to anything, and the types tell no name from another.
        taking.field("parcel", "to"),
      ]),
    ).not.toThrow();
    const inOrder = linkingAlsoAt("parcel").orderedBy(ascending("to"));
    expect(() =>
      inOrder.rowsTaking(parcelOfReceipt, (taking) => [
        // @ts-expect-error nor do they of the row that an ordered row links to.
        taking.fieldAt("parcel", "row", "to"),
      ]),
    ).not.toThrow();
  });

  it("take a field named as the schema is made for the type that each of its fields holds, and for no other, which the types refuse as well", () => {
    const names = ["first", "second"];
    const counts = heldBlobs.rowsOf(schema("Counts", Object.fromEntries(names.map((name) => [name, integer()]))));
    expect(takenBy(counts.rowsTaking(moment, (taking) => [taking.field("at", "second")]))).toEqual([
      { of: "field", rowField: "at", name: "second" },
    ]);
    expect(declaredBy(counts.rowsWithin("first", 0, 9))).toMatchObject({
      schema: "Rows Within",
      data: { field: "first" },
    });
    expect(() =>
      counts.rowsTaking(schema("Label", { label: string() }), (taking) => [
        // @ts-expect-error each field of the rows holds an integer.
        taking.field("label", "first"),
      ]),
    ).toThrow("the field label of Label holds string, and is given integer");

    const seals = heldBlobs.rowsOf(schema("Seals", Object.fromEntries(names.map((name) => [name, bytes()]))));
    // @ts-expect-error each field of the rows holds bytes, which rows are not grouped by.
    expect(() => seals.groupedBy("first").rowsOfEachGroup((group) => group)).toThrow(
      "a row of Seals may hold no link, string, integer or boolean under first, which rows are grouped by",
    );
    // @ts-expect-error each field of the rows holds bytes.
    expect(() => seals.rowsWithin("first", 0, 9)).toThrow("a row of Seals may hold no integer under first");
  });

  it("are not declared with a field that their schema has not, which the types refuse as well", () => {
    // @ts-expect-error a destination has no field `at`.
    expect(() => parcels.rowsTaking(destination, (taking) => [taking.field("at", "at")])).toThrow(
      "a row of Destination has no field at",
    );
  });

  it("are not declared with a field told to take two things, and are with one told the same twice", () => {
    expect(() =>
      parcels.rowsTaking(takenParcel, (taking) => [taking.field("to", "to"), taking.link("to"), taking.link("parcel")]),
    ).toThrow("the field to of Taken Parcel is told twice what it takes");
    expect(
      linkTo(parcels.rowsTaking(destination, (taking) => [taking.field("to", "to"), taking.field("to", "to")])),
    ).toEqual(linkTo(destinations));
  });

  it("are held to both schemas in a field written out as well, where the types are checked", () => {
    expect(parcels.rowsTaking(destination, () => [["to", { take: "field", name: "to" }]]).rowSchema).toBe(destination);
    // @ts-expect-error the link of a receipt is no link to a parcel.
    receipts.rowsTaking(parcelOfReceipt, () => [["parcel", { take: "link" }]]);
  });

  it("are not declared with a field that the rows read have not, which the types refuse as well", () => {
    // @ts-expect-error a parcel has no field `sender`.
    expect(() => parcels.rowsTaking(destination, (taking) => [taking.field("to", "sender")])).toThrow(
      "a row of Parcel has no field sender",
    );
  });

  it("are not declared of a schema with no fields", () => {
    // @ts-expect-error no field is told what it takes.
    expect(() => parcels.rowsTaking(schema("Nothing", {}), () => [])).toThrow(
      "rows of Nothing hold no field, so they tell only whether there are any",
    );
  });

  it("take the link of rows that were taken themselves as of the objects of a schema", () => {
    const linkingToDestinations = (rows: Rows<typeof destination>) =>
      rows.rowsTaking(linkedDestination, (taking) => [taking.link("destination")]);
    expect(linkingToDestinations(heldBlobs.rowsOf(destination)).rowSchema).toBe(linkedDestination);
    expect(linkingToDestinations(destinations).rowSchema).toBe(linkedDestination);
  });

  it("take a field of the row on either side of a joined row, also of joined rows that were compared", () => {
    const received = schema("Received", { at: integer(), note: string(), receipt: link() });
    const receivedOf = (joinedRows: typeof receiptsOfParcels) =>
      joinedRows.rowsTaking(received, (taking) => [
        taking.fieldAt("at", "left", "at"),
        taking.fieldAt("note", "right", "note"),
        taking.field("receipt", "left"),
      ]);
    expect(receivedOf(receiptsOfParcels).rowSchema).toBe(received);
    const ofCompared = receivedOf(receiptsOfParcels.rowsWhere("right", parcel.link));
    expect(takenBy(ofCompared)).toEqual([
      { of: "fieldAt", rowField: "at", link: "left", name: "at" },
      { of: "fieldAt", rowField: "note", link: "right", name: "note" },
      { of: "field", rowField: "receipt", name: "left" },
    ]);
  });

  it("take no field of what a link leads to where the rows read say of no link what it leads to, which the types refuse as well", () => {
    // @ts-expect-error a parcel says of no link what it leads to.
    expect(() => parcels.rowsTaking(moment, (taking) => [taking.fieldAt("at", "to", "at")])).toThrow(
      "nothing tells which rows a row of Parcel links to there",
    );
  });

  it("take no field of what a link leads to where the types say what it leads to and the query tells no rows there", () => {
    const refusal = "nothing tells which rows a row of";
    expect(() => receipts.rowsTaking(moment, (taking) => [taking.fieldAt("at", "parcel", "at")])).toThrow(
      `${refusal} Receipt links to there`,
    );
    const united = receiptsOfParcels.union(otherReceiptsOfParcels);
    expect(() => united.rowsTaking(moment, (taking) => [taking.fieldAt("at", "left", "at")])).toThrow(
      `${refusal} Joined Row links to there`,
    );
  });

  it("take a field of what a link leads to where the rows read took it of the rows they read, or are put together of rows that tell rows of one schema there", () => {
    const linkingParcels = parcels.rowsTaking(parcelOfReceipt, (taking) => [taking.link("parcel")]);
    expect(linkingParcels.rowsTaking(moment, (taking) => [taking.fieldAt("at", "parcel", "at")]).rowSchema).toBe(
      moment,
    );
    const united = receiptsOfParcels.union(receipts.rowsWhere("at", 1).rowsJoinedAt("parcel", parcels));
    expect(united.rowsTaking(moment, (taking) => [taking.fieldAt("at", "left", "at")]).rowSchema).toBe(moment);
  });

  it("take a field of the row on a side as they take one of the rows read: of its type, and none that it may leave out", () => {
    // @ts-expect-error a string is taken for an integer.
    expect(() => receiptsOfParcels.rowsTaking(moment, (taking) => [taking.fieldAt("at", "right", "note")])).toThrow(
      "the field at of Moment holds integer, and is given string",
    );
    // @ts-expect-error a parcel may leave out its weight.
    expect(() => receiptsOfParcels.rowsTaking(moment, (taking) => [taking.fieldAt("at", "right", "weight")])).toThrow(
      "the field at of Moment takes the field weight, which a row of Parcel may leave out",
    );
    // @ts-expect-error a receipt has no field `note`.
    expect(() => receiptsOfParcels.rowsTaking(moment, (taking) => [taking.fieldAt("at", "left", "note")])).toThrow(
      "a row of Receipt has no field note",
    );
  });
});

describe("the rows a function gives of each member", () => {
  const destinationOfObject = new NamedFunction(crypto.randomUUID(), "destinations", destination, () => []);

  it("are of the schema that the function gives rows of, which the types say", () => {
    const destinationsGiven = heldBlobs.rowsOfFunction(destinationOfObject);
    expect(destinationsGiven.rowSchema).toBe(destination);
    expectTypeOf(destinationsGiven).toEqualTypeOf<Rows<typeof destination>>();
  });

  it("are told by the name of the function, and the query holds nothing else of it", () => {
    const destinationBlobs = parcels.blobsLinkedAt("to");
    expect(declaredBy(destinationBlobs.rowsOfFunction(destinationOfObject))).toEqual({
      schema: "Rows Of Function",
      data: {
        collection: linkTo(destinationBlobs),
        name: destinationOfObject.name,
        rowSchema: Reference.fromBlob(destination),
      },
    });
  });

  it("are not given by a function of a schema with no fields", () => {
    const nothingOfObject = new NamedFunction(crypto.randomUUID(), "nothing", schema("Nothing", {}), () => [{}]);
    expect(() => heldBlobs.rowsOfFunction(nothingOfObject)).toThrow(
      "rows of Nothing hold no field, so they tell only whether there are any",
    );
  });

  it("are rows as those of a schema are: compared, taken of, joined and put together, which the types take", () => {
    const destinationsGiven = heldBlobs.rowsOfFunction(destinationOfObject);
    expectTypeOf(destinationsGiven.rowsWhere("to", parcel.link).union(destinations)).toEqualTypeOf(destinations);
    expectTypeOf(destinationsGiven.rowsJoinedAt("to", parcels)).toEqualTypeOf<
      Rows<JoinedRowSchema<typeof destination, Parcel>>
    >();
    expect(destinationsGiven.rowsTaking(destination, (taking) => [taking.field("to", "to")]).rowSchema).toBe(
      destination,
    );
  });
});

describe("rows joined at a link to others", () => {
  it("are joined rows, which the types say link to a row of each side", () => {
    expect(receiptsOfParcels.rowSchema.link).toBe(joinedRowSchema().link);
    expectTypeOf(receiptsOfParcels).toEqualTypeOf<Rows<JoinedRowSchema<typeof receipt, Parcel>>>();
    expect(declaredBy(receiptsOfParcels)).toEqual({
      schema: "Rows Joined At",
      data: { left: linkTo(receipts), field: "parcel", right: linkTo(parcels) },
    });
  });

  it("are joined rows as well where they reach the links or the closure of what the rows link to, and the types say of the right of those that it links to anything", () => {
    const [ofLinks, ofClosure] = [receipts.rowsJoinedAtLinksOf("parcel"), receipts.rowsJoinedAtClosureOf("parcel")];
    expect([ofLinks.rowSchema.link, ofClosure.rowSchema.link]).toEqual([
      joinedRowSchema().link,
      joinedRowSchema().link,
    ]);
    expectTypeOf(ofLinks).toEqualTypeOf<Rows<JoinedRowSchema<typeof receipt, unknown>>>();
    expectTypeOf(ofClosure).toEqualTypeOf(ofLinks);
    const reached = { left: linkTo(receipts), field: "parcel" };
    expect(declaredBy(ofLinks)).toEqual({ schema: "Rows Joined At Links Of", data: reached });
    expect(declaredBy(ofClosure)).toEqual({ schema: "Rows Joined At Closure Of", data: reached });
  });

  it("are of a schema that, given no types, holds on the right a link to anything, which the compiler checks", () => {
    const left = encodeObject(moment, { at: 1 });
    const reached = encodeObject(joinedRowSchema(), {
      left: Reference.fromBlob(left),
      right: Reference.fromBlob(schemaRoot),
    });
    // @ts-expect-error the schema tells not that the right links to an object.
    const objectReached: Link<DataObject> = reached.data.right.link;
    expect(objectReached).toBe(schemaRoot.link);
  });

  it("are declared, where they reach the closure, by an object that the types tell from one of rows that reach the links", () => {
    expectTypeOf<ObjectDeclaring<"rowsJoinedAtClosureOf">>().not.toExtend<ObjectDeclaring<"rowsJoinedAtLinksOf">>();
  });

  it("give no field of what they reach to rows taken of them, which the types refuse as well", () => {
    const ofClosure = receipts.rowsJoinedAtClosureOf("parcel");
    // @ts-expect-error the right of a joined row is told to link to anything.
    expect(() => ofClosure.rowsTaking(moment, (taking) => [taking.fieldAt("at", "right", "at")])).toThrow(
      "nothing tells which rows a row of Joined Row links to there",
    );
    expect(ofClosure.rowsTaking(moment, (taking) => [taking.fieldAt("at", "left", "at")]).rowSchema).toBe(moment);
  });

  it("are not declared where they reach from a field that may hold no link, which the types refuse as well", () => {
    // @ts-expect-error a parcel holds an integer under `at`.
    expect(() => parcels.rowsJoinedAtLinksOf("at")).toThrow("a row of Parcel may hold no link under at");
    // @ts-expect-error a parcel may leave out `from`.
    expect(() => parcels.rowsJoinedAtClosureOf("from")).toThrow("a row of Parcel may hold no link under from");
  });

  it("are joined rows as those of any rows joined are, and the types tell those of two joins apart where the rows on a side are of types that do not fit each other", () => {
    const parcelsOfThemselves = parcels.rowsJoinedAt("to", parcels);
    // @ts-expect-error the joined rows link to rows of other types.
    expect(receiptsOfParcels.union(parcelsOfThemselves).rowSchema.link).toBe(joinedRowSchema().link);
  });

  it("are not declared at a field that may hold no link, which the types refuse as well", () => {
    // @ts-expect-error a parcel holds an integer under `at`.
    expect(() => parcels.rowsJoinedAt("at", parcels)).toThrow("a row of Parcel may hold no link under at");
    // @ts-expect-error a parcel may leave out `from`.
    expect(() => parcels.rowsJoinedAt("from", parcels)).toThrow("a row of Parcel may hold no link under from");
    // @ts-expect-error a parcel has no field `sender`.
    expect(() => parcels.rowsJoinedAt("sender", parcels)).toThrow("a row of Parcel may hold no link under sender");
  });
});

describe("rows joined where fields hold the same", () => {
  const receiptsAtOnce = receipts.rowsJoinedWhere(parcels, (sides) => [sides.same("at", "at")]);

  it("are joined rows, which the types say link to a row of each side", () => {
    expect(receiptsAtOnce.rowSchema.link).toBe(joinedRowSchema().link);
    expectTypeOf(receiptsAtOnce).toEqualTypeOf<Rows<JoinedRowSchema<typeof receipt, Parcel>>>();
    expect(declaredBy(receiptsAtOnce)).toMatchObject({
      schema: "Rows Joined Where",
      data: { left: linkTo(receipts), right: linkTo(parcels) },
    });
    expect(sameIn(receiptsAtOnce)).toEqual([{ field: "at", rightField: "at" }]);
  });

  it("hold each two fields told, whatever order they were told in", () => {
    const sentBack = parcels.rowsJoinedWhere(parcels, (sides) => [
      sides.same("to", "from"),
      sides.same("at", "weight"),
      sides.same("note", "note"),
    ]);
    expect(sameIn(sentBack)).toEqual([
      { field: "at", rightField: "weight" },
      { field: "note", rightField: "note" },
      { field: "to", rightField: "from" },
    ]);
    const toldBackwards = parcels.rowsJoinedWhere(parcels, (sides) => [
      sides.same("note", "note"),
      sides.same("at", "weight"),
      sides.same("to", "from"),
    ]);
    expect(linkTo(toldBackwards)).toEqual(linkTo(sentBack));
  });

  it("are told the fields that hold the same by a function for the sides it was written for alone, where the types are checked", () => {
    const atOnce = (sides: JoinedSides<typeof receipt, typeof parcel>) => [sides.same("at", "at")] as const;
    receipts.rowsWhere("at", 1).rowsJoinedWhere(parcels, atOnce);
    // @ts-expect-error parcels are joined with parcels, and no receipts with them.
    parcels.rowsJoinedWhere(parcels, atOnce);
  });

  it("are not declared where no two fields are told to hold the same, which the types refuse", () => {
    // @ts-expect-error no two fields are told to hold the same.
    expect(() => receipts.rowsJoinedWhere(parcels, () => [])).toThrow(
      "rows are joined where fields hold the same, and no two fields are told here",
    );
  });

  it("are not declared by two fields that hold different types, which the types refuse as well", () => {
    const refusal = "and rows are joined where both hold a link, a string, an integer or a boolean";
    // @ts-expect-error a receipt holds an integer under `at`, and a parcel a link under `to`.
    expect(() => receipts.rowsJoinedWhere(parcels, (sides) => [sides.same("at", "to")])).toThrow(
      `a row of Receipt holds integer under at and one of Parcel holds link under to, ${refusal}`,
    );
    expect(() =>
      receipts.rowsJoinedWhere(parcels, (sides) => [
        sides.same("at", "at"),
        // @ts-expect-error a parcel holds a string under `note`.
        sides.same("at", "note"),
      ]),
    ).toThrow(`a row of Receipt holds integer under at and one of Parcel holds string under note, ${refusal}`);
  });

  it("are not declared by a field that holds what is not compared, which the types refuse as well", () => {
    // @ts-expect-error a parcel holds an array under `stops`.
    expect(() => parcels.rowsJoinedWhere(parcels, (sides) => [sides.same("stops", "stops")])).toThrow(
      "a row of Parcel holds array of string under stops and one of Parcel holds array of string under stops",
    );
  });

  it("are not declared by a field that a side has not, which the types refuse as well", () => {
    // @ts-expect-error a receipt has no field `note`.
    expect(() => receipts.rowsJoinedWhere(parcels, (sides) => [sides.same("note", "note")])).toThrow(
      "a row of Receipt has no field note",
    );
    // @ts-expect-error a parcel has no field `parcel`.
    expect(() => receipts.rowsJoinedWhere(parcels, (sides) => [sides.same("parcel", "parcel")])).toThrow(
      "a row of Parcel has no field parcel",
    );
  });

  it("are joined by a field that may be left out, and by links whatever each is said to lead to", () => {
    const byOptional = parcels.rowsJoinedWhere(parcels, (sides) => [
      sides.same("weight", "at"),
      sides.same("from", "to"),
    ]);
    expect(byOptional.rowSchema.link).toBe(joinedRowSchema().link);
    expect(receipts.rowsJoinedWhere(parcels, (sides) => [sides.same("parcel", "to")]).rowSchema.link).toBe(
      joinedRowSchema().link,
    );
  });

  it("give a field of the row on either side to rows taken of them, as other joined rows do", () => {
    const taken = receiptsAtOnce.rowsTaking(moment, (taking) => [taking.fieldAt("at", "right", "at")]);
    expect(taken.rowSchema).toBe(moment);
    // @ts-expect-error a parcel may leave out its weight.
    expect(() => receiptsAtOnce.rowsTaking(moment, (taking) => [taking.fieldAt("at", "right", "weight")])).toThrow(
      "the field at of Moment takes the field weight, which a row of Parcel may leave out",
    );
  });
});

describe("rows left joined where fields hold the same", () => {
  const receiptsWithParcels = receipts.rowsLeftJoinedWhere(parcels, (sides) => [sides.same("at", "at")]);

  it("are left joined rows of a schema of their own, which the types say may leave out the link of the row on the right", () => {
    expect(receiptsWithParcels.rowSchema.link).toBe(leftJoinedRowSchema().link);
    expect(leftJoinedRowSchema().link).not.toBe(joinedRowSchema().link);
    expectTypeOf(receiptsWithParcels).toEqualTypeOf<Rows<LeftJoinedRowSchema<typeof receipt, Parcel>>>();
    expect(declaredBy(receiptsWithParcels)).toMatchObject({
      schema: "Rows Left Joined Where",
      data: { left: linkTo(receipts), right: linkTo(parcels) },
    });
    expect(sameIn(receiptsWithParcels)).toEqual([{ field: "at", rightField: "at" }]);
  });

  it("are declared by an object that the types tell from one of joined rows", () => {
    expectTypeOf<ObjectDeclaring<"rowsLeftJoinedWhere">>().not.toExtend<ObjectDeclaring<"rowsJoinedWhere">>();
  });

  it("are not declared where no two fields are told to hold the same, and are refused as the other joined rows are", () => {
    // @ts-expect-error no two fields are told to hold the same.
    expect(() => receipts.rowsLeftJoinedWhere(parcels, () => [])).toThrow(
      "rows are joined where fields hold the same, and no two fields are told here",
    );
    // @ts-expect-error a receipt holds an integer under `at`, and a parcel a link under `to`.
    expect(() => receipts.rowsLeftJoinedWhere(parcels, (sides) => [sides.same("at", "to")])).toThrow(
      "a row of Receipt holds integer under at and one of Parcel holds link under to",
    );
  });

  it("give a field of the row on the right to a field that may be left out, and to no other, which the types refuse as well", () => {
    const met = schema("Met", { at: integer(), note: optional(string()), weight: optional(integer()) });
    const taken = receiptsWithParcels.rowsTaking(met, (taking) => [
      taking.fieldAt("at", "left", "at"),
      taking.fieldAt("note", "right", "note"),
      taking.fieldAt("weight", "right", "weight"),
    ]);
    expect(taken.rowSchema).toBe(met);
    // @ts-expect-error a left joined row may leave out the link of the row on the right.
    expect(() => receiptsWithParcels.rowsTaking(moment, (taking) => [taking.fieldAt("at", "right", "at")])).toThrow(
      "the field at of Moment takes a field of what right links to, which a row of Left Joined Row may leave out",
    );
    // @ts-expect-error a string is taken for an integer.
    expect(() => receiptsWithParcels.rowsTaking(met, (taking) => [taking.fieldAt("weight", "right", "note")])).toThrow(
      "the field weight of Met holds integer, and is given string",
    );
  });

  it("give the link of the row on the right to a field that may be left out, and to no other, which the types refuse as well", () => {
    const paired = schema("Paired", { receipt: link(), parcel: optional(link()) });
    const taken = receiptsWithParcels.rowsTaking(paired, (taking) => [
      taking.field("receipt", "left"),
      taking.field("parcel", "right"),
    ]);
    expect(taken.rowSchema).toBe(paired);
    // @ts-expect-error a left joined row may leave out the link of the row on the right.
    expect(() => receiptsWithParcels.rowsTaking(paired, (taking) => [taking.field("receipt", "right")])).toThrow(
      "the field receipt of Paired takes the field right, which a row of Left Joined Row may leave out",
    );
  });

  it("hold on the right no link that members are read at or rows are joined at, which the types refuse as well", () => {
    const refusal = "a row of Left Joined Row may hold no link under right";
    // @ts-expect-error a left joined row may leave out the link of the row on the right.
    expect(() => receiptsWithParcels.blobsLinkedAt("right")).toThrow(refusal);
    // @ts-expect-error a left joined row may leave out the link of the row on the right.
    expect(() => receiptsWithParcels.rowsJoinedAt("right", parcels)).toThrow(refusal);
    expect(receiptsWithParcels.blobsLinkedAt("left").rowsOf(receipt).rowSchema).toBe(receipt);
  });
});

describe("rows where a field holds a value", () => {
  it("are of the schema of the rows compared", () => {
    expect(parcels.rowsWhere("at", 1).rowSchema).toBe(parcel);
    expectTypeOf(parcels.rowsWhere("at", 1)).toEqualTypeOf<Rows<typeof parcel>>();
    expectTypeOf(destinations.rowsWhere("to", parcel.link)).toEqualTypeOf<Rows<typeof destination>>();
  });

  it("are not declared with a field that the rows compared have not, which the types refuse as well", () => {
    // @ts-expect-error a parcel has no field `sender`.
    expect(() => parcels.rowsWhere("sender", 1)).toThrow("a row of Parcel has no field sender");
  });

  it("are not declared with a field that holds what is not compared, which the types refuse as well", () => {
    // @ts-expect-error an array is not compared.
    expect(() => parcels.rowsWhere("stops", "there")).toThrow(
      "a row of Parcel holds array of string under stops, and what is compared is a link, a string, an integer or a boolean",
    );
  });

  it("are not declared with a value that is not compared, which the types refuse as well", () => {
    // @ts-expect-error an array is not compared.
    expect(() => parcels.rowsWhere("stops", [])).toThrow(
      "what is compared is a link, a string, an integer or a boolean, and the value given is none",
    );
  });

  it("are compared with the value that an object of its type holds, which they link to, and with a link by its digest", () => {
    const flagged = heldBlobs.rowsOf(schema("Flagged", { flagged: boolean() }));
    const valueComparedIn = ({ query }: RowsOfAnyFields) =>
      query.of === "rowsWhere" && query.value.object.link === query.object.data.value.link
        ? { schema: query.value.object.schema.title, data: query.value.object.data }
        : undefined;
    expect(valueComparedIn(parcels.rowsWhere("to", parcel.link))).toEqual({
      schema: "Link Digest",
      data: { digest: digestOf(parcel.link) },
    });
    expect(valueComparedIn(parcels.rowsWhere("note", "late"))).toEqual({ schema: "String", data: { string: "late" } });
    expect(valueComparedIn(parcels.rowsWhere("note", parcel.link))).toEqual({
      schema: "String",
      data: { string: parcel.link },
    });
    expect(valueComparedIn(parcels.rowsWhere("at", 1))).toEqual({ schema: "Integer", data: { integer: 1 } });
    expect(valueComparedIn(flagged.rowsWhere("flagged", true))).toEqual({ schema: "Boolean", data: { boolean: true } });
    expect(declaredBy(parcels.rowsWhere("at", 1))).toMatchObject({
      schema: "Rows Where",
      data: { rows: linkTo(parcels), field: "at" },
    });
  });

  it("are not declared with a value of another type than the field holds, which the types refuse as well", () => {
    // @ts-expect-error an integer is not the string that the rows hold.
    expect(() => parcels.rowsWhere("note", 2)).toThrow("a row of Parcel holds string under note, and the value given");
    // @ts-expect-error a string that is no link is not the link that the rows hold.
    expect(() => parcels.rowsWhere("to", "there")).toThrow("a row of Parcel holds link under to, and the value given");
  });

  it("are not declared with a number that no object holds", () => {
    for (const value of [1.5, 2 ** 53, -(2 ** 53), Number.NaN, Number.POSITIVE_INFINITY])
      expect(() => parcels.rowsWhere("at", value)).toThrow("a number is an integer of magnitude up to 2^53 - 1");
  });

  it("are not declared with a string that holds a lone surrogate", () => {
    expect(() => parcels.rowsWhere("note", "\u{1F600}".slice(0, 1))).toThrow("a string holds no lone surrogate");
  });
});

describe("rows within a range of a field", () => {
  it("are of the schema of the rows compared", () => {
    expect(parcels.rowsWithin("at", 0, 9).rowSchema).toBe(parcel);
    expectTypeOf(parcels.rowsWithin("at", 0, 9)).toEqualTypeOf<Rows<typeof parcel>>();
    expect(declaredBy(parcels.rowsWithin("at", 9, 0))).toEqual({
      schema: "Rows Within",
      data: { rows: linkTo(parcels), field: "at", start: 9, end: 0 },
    });
  });

  it("are not declared with a field that may hold no integer, which the types refuse as well", () => {
    // @ts-expect-error a parcel holds a string under `note`.
    expect(() => parcels.rowsWithin("note", 0, 9)).toThrow("a row of Parcel may hold no integer under note");
    // @ts-expect-error a parcel may leave `weight` out.
    expect(() => parcels.rowsWithin("weight", 0, 9)).toThrow("a row of Parcel may hold no integer under weight");
    // @ts-expect-error a parcel has no field `sender`.
    expect(() => parcels.rowsWithin("sender", 0, 9)).toThrow("a row of Parcel has no field sender");
  });

  it("are not declared from or to a number that no object holds", () => {
    const refusal = "rows are kept within integers of magnitude up to 2^53 - 1";
    for (const bound of [1.5, 2 ** 53, -(2 ** 53), Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => parcels.rowsWithin("at", bound, 9)).toThrow(refusal);
      expect(() => parcels.rowsWithin("at", 0, bound)).toThrow(refusal);
    }
  });
});

describe("rows where one field holds at most what another does", () => {
  const leg = schema("Leg", {
    sent: integer(),
    received: optional(integer()),
    from: link<Parcel>(),
    to: optional(link()),
    stops: array(string()),
    marks: array(string()),
    parcels: array(link<Parcel>()),
    scans: array(link()),
    seals: set(link<Parcel>()),
    checks: set(link()),
  });
  const legs = heldBlobs.rowsOf(leg);

  it("are of the schema of the rows compared, and hold the field and its bound as they were told", () => {
    const delivered = legs.rowsAtMost("received", "sent");
    expect(delivered.rowSchema).toBe(leg);
    expectTypeOf(delivered).toEqualTypeOf<Rows<typeof leg>>();
    expect(declaredBy(delivered)).toEqual({
      schema: "Rows At Most",
      data: { rows: linkTo(legs), field: "received", boundField: "sent" },
    });
  });

  it("are declared by fields that may be left out, by links whatever each is said to lead to, also in an array or a set", () => {
    expect(declaredBy(legs.rowsAtMost("sent", "received")).data).toMatchObject({
      field: "sent",
      boundField: "received",
    });
    expect(declaredBy(legs.rowsAtMost("from", "to")).data).toMatchObject({ field: "from", boundField: "to" });
    expect(declaredBy(legs.rowsAtMost("stops", "marks")).data).toMatchObject({ field: "stops", boundField: "marks" });
    expect(declaredBy(legs.rowsAtMost("parcels", "scans")).data).toMatchObject({
      field: "parcels",
      boundField: "scans",
    });
    expect(declaredBy(legs.rowsAtMost("checks", "seals")).data).toMatchObject({ field: "checks", boundField: "seals" });
  });

  it("are not declared by two fields that hold different types, which the types refuse as well", () => {
    const refusal = "and a field is compared with one that holds the same type";
    // @ts-expect-error a leg holds an integer under `sent` and a link under `from`.
    expect(() => legs.rowsAtMost("sent", "from")).toThrow(
      `a row of Leg holds integer under sent and link under from, ${refusal}`,
    );
    // @ts-expect-error a leg holds strings under `stops` and a link under `to`.
    expect(() => legs.rowsAtMost("stops", "to")).toThrow(
      `a row of Leg holds array of string under stops and link under to, ${refusal}`,
    );
    // @ts-expect-error a leg holds an array of links under `parcels` and a set of links under `seals`.
    expect(() => legs.rowsAtMost("parcels", "seals")).toThrow(
      `a row of Leg holds array of link under parcels and set of link under seals, ${refusal}`,
    );
    // @ts-expect-error a leg holds links under `parcels` and strings under `stops`.
    expect(() => legs.rowsAtMost("parcels", "stops")).toThrow(
      `a row of Leg holds array of link under parcels and array of string under stops, ${refusal}`,
    );
  });

  it("are not declared by a field that the rows have not, which the types refuse as well", () => {
    // @ts-expect-error a leg has no field `sender`.
    expect(() => legs.rowsAtMost("sender", "sent")).toThrow("a row of Leg has no field sender");
    // @ts-expect-error a leg has no field `sender`.
    expect(() => legs.rowsAtMost("sent", "sender")).toThrow("a row of Leg has no field sender");
  });

  it("give the rows that the rows compared link to, and the ordering they are of", () => {
    const ordered = parcels.orderedBy(ascending("at"));
    const compared = ordered.rowsAtMost("index", "index");
    expect(compared.query.collectionLinkedAt("row")).toBe(parcels);
    expect(compared.query.ordering).toBe(ordered.query);
    expect(compared.rowsTaking(moment, (taking) => [taking.fieldAt("at", "row", "at")]).rowSchema).toBe(moment);
  });
});

describe("rows that lack a value under a field", () => {
  it("are of the schema of the rows compared", () => {
    const weightless = parcels.rowsLacking("weight");
    expect(weightless.rowSchema).toBe(parcel);
    expectTypeOf(weightless).toEqualTypeOf<Rows<typeof parcel>>();
    expect(declaredBy(weightless)).toEqual({
      schema: "Rows Lacking",
      data: { rows: linkTo(parcels), field: "weight" },
    });
  });

  it("are not declared by a field that each row holds, which the types refuse as well", () => {
    // @ts-expect-error a parcel holds `at` in each row.
    expect(() => parcels.rowsLacking("at")).toThrow("each row of Parcel holds a value under at, so none lacks one");
    // @ts-expect-error a parcel has no field `sender`.
    expect(() => parcels.rowsLacking("sender")).toThrow("a row of Parcel has no field sender");
  });

  it("are declared of rows left joined, by the link of the row on the right, and give the rows on the left", () => {
    const leftJoined = receipts.rowsLeftJoinedWhere(parcels, (sides) => [sides.same("at", "at")]);
    const unmatched = leftJoined.rowsLacking("right");
    expect(declaredBy(unmatched)).toMatchObject({ schema: "Rows Lacking", data: { field: "right" } });
    expect(unmatched.query.collectionLinkedAt("left")).toBe(receipts);
    // @ts-expect-error each left joined row holds the link of the row on the left.
    expect(() => leftJoined.rowsLacking("left")).toThrow("each row of Left Joined Row holds a value under left");
  });
});

describe("rows put in order", () => {
  it("are ordered rows, which the types say link to the rows put in order", () => {
    const ordered = parcels.orderedBy(ascending("weight"), ascending("at"));
    expect(ordered.rowSchema.link).toBe(orderedRowSchema().link);
    expectTypeOf(ordered).toEqualTypeOf<Rows<OrderedRowSchema<typeof parcel>>>();
    expectTypeOf(parcels.orderedBy(descending("weight"), ascending("at"))).toEqualTypeOf(ordered);
    expect(ordered.query).toMatchObject({ of: "rowsOrderedBy", rows: parcels });
    expectTypeOf(destinations.orderedBy()).toEqualTypeOf<Rows<OrderedRowSchema<typeof destination>>>();
  });

  it("hold the fields asked for alone, each in the direction asked for, in the order asked for", () => {
    const byOf = ({ query }: RowsOfAnyFields) =>
      query.of === "rowsOrderedBy" ? query.by.map(({ of, object }) => ({ of, ...object.data })) : undefined;
    expect(byOf(parcels.orderedBy(descending("weight"), ascending("at")))).toEqual([
      { of: "descending", field: "weight" },
      { of: "ascending", field: "at" },
    ]);
    expect(byOf(parcels.orderedBy())).toEqual([]);
  });

  it("are not declared by a field that the rows have not, which the types refuse as well", () => {
    // @ts-expect-error a parcel has no field `sender`.
    expect(() => parcels.orderedBy(ascending("at"), ascending("sender"))).toThrow(
      "a row of Parcel has no field sender",
    );
    // @ts-expect-error a parcel has no field `sender`.
    expect(() => parcels.orderedBy(ascending("at"), descending("sender"))).toThrow(
      "a row of Parcel has no field sender",
    );
    // @ts-expect-error an ordered row has the fields `index` and `row`, and none of the row it is of.
    expect(() => parcels.orderedBy(ascending("at")).orderedBy(ascending("at"))).toThrow(
      "a row of Ordered Row has no field at",
    );
  });

  it("are compared by their indexes and by the links of their rows, which the types take", () => {
    const ordered = parcels.orderedBy(ascending("at"));
    expectTypeOf(ordered.rowsWithin("index", 0, 9)).toEqualTypeOf(ordered);
    expectTypeOf(ordered.rowsWhere("index", 0)).toEqualTypeOf(ordered);
    expectTypeOf(ordered.rowsWhere("row", parcel.link)).toEqualTypeOf(ordered);
    // @ts-expect-error a link is within no range.
    expect(() => ordered.rowsWithin("row", 0, 9)).toThrow("a row of Ordered Row may hold no integer under row");
  });

  it("give the fields of the row each is of to rows taken of them, also once they were compared", () => {
    const momentAtIndex = schema("Moment At Index", { index: integer(), at: integer() });
    const compared = parcels.orderedBy(ascending("at")).rowsWithin("index", 0, 9).rowsWhere("index", 3);
    const taken = compared.rowsTaking(momentAtIndex, (taking) => [
      taking.field("index", "index"),
      taking.fieldAt("at", "row", "at"),
    ]);
    expect(takenBy(taken)).toEqual([
      { of: "fieldAt", rowField: "at", link: "row", name: "at" },
      { of: "field", rowField: "index", name: "index" },
    ]);
    expect(() =>
      compared.rowsTaking(momentAtIndex, (taking) => [
        taking.field("index", "index"),
        // @ts-expect-error a parcel has no field `sender`.
        taking.fieldAt("at", "row", "sender"),
      ]),
    ).toThrow("a row of Parcel has no field sender");
    expect(() =>
      compared.rowsTaking(momentAtIndex, (taking) => [
        taking.field("index", "index"),
        // @ts-expect-error an ordered row holds no field of its row itself.
        taking.field("at", "at"),
      ]),
    ).toThrow("a row of Ordered Row has no field at");
  });
});

describe("the rows unnested of an array or a set of links", () => {
  const route = schema("Route", {
    name: string(),
    stops: array(link<Parcel>()),
    hubs: set(link()),
    tags: array(string()),
  });
  const routes = heldBlobs.rowsOf(route);
  const stopOfRoute = schema("Stop Of Route", { name: string(), stop: link<Parcel>() });

  it("are unnested rows, which the types say link to the rows they are unnested of and to what the items of the field link to", () => {
    const stops = routes.rowsUnnestedAt("stops");
    expect(stops.rowSchema.link).toBe(unnestedRowSchema().link);
    expectTypeOf(stops).toEqualTypeOf<Rows<UnnestedRowSchema<typeof route, Parcel>>>();
    expectTypeOf(routes.rowsUnnestedAt("hubs")).toEqualTypeOf<Rows<UnnestedRowSchema<typeof route>>>();
    expect(declaredBy(stops)).toEqual({
      schema: "Rows Unnested At",
      data: { rows: linkTo(routes), field: "stops" },
    });
  });

  it("are not declared of a field that holds no array or set of links, which the types refuse as well", () => {
    const refusal = "a row of Route may hold no array or set of links under";
    // @ts-expect-error a route holds strings under `tags`.
    expect(() => routes.rowsUnnestedAt("tags")).toThrow(`${refusal} tags`);
    // @ts-expect-error a route holds a string under `name`.
    expect(() => routes.rowsUnnestedAt("name")).toThrow(`${refusal} name`);
    // @ts-expect-error a parcel holds one link under `to`.
    expect(() => parcels.rowsUnnestedAt("to")).toThrow("a row of Parcel may hold no array or set of links under to");
    // @ts-expect-error a route has no field `sender`.
    expect(() => routes.rowsUnnestedAt("sender")).toThrow(`${refusal} sender`);
  });

  it("are not declared of a field that the types are told holds links where the schema says it holds other items", () => {
    const routesMistold = heldBlobs.rowsOf(
      new SchemaObject<{ readonly title: "Route"; readonly fields: { readonly tags: ArrayField<LinkItem> } }>(route),
    );
    expect(() => routesMistold.rowsUnnestedAt("tags")).toThrow(
      "a row of Route may hold no array or set of links under tags",
    );
  });

  it("give the fields of the row each is of to rows taken of them, also once they were compared, and tell no rows that the items link to", () => {
    const stops = routes.rowsUnnestedAt("stops");
    const taken = stops
      .rowsWhere("index", 0)
      .rowsTaking(stopOfRoute, (taking) => [taking.fieldAt("name", "row", "name"), taking.field("stop", "item")]);
    expect(takenBy(taken)).toEqual([
      { of: "fieldAt", rowField: "name", link: "row", name: "name" },
      { of: "field", rowField: "stop", name: "item" },
    ]);
    expect(stops.query.collectionLinkedAt("row")).toBe(routes);
    expect(stops.query.collectionLinkedAt("item")).toBeUndefined();
    // @ts-expect-error a route has no field `sender`.
    expect(() => stops.rowsTaking(stopOfRoute, (taking) => [taking.fieldAt("name", "row", "sender")])).toThrow(
      "a row of Route has no field sender",
    );
  });
});

describe("rows of a schema that was read of its bytes", () => {
  const label = schema("Label", { label: string() });

  it("are taken of, kept within a range of, grouped by and linked at the fields that the types are told of the schema", () => {
    const receiptRead = new SchemaObject<{
      readonly title: "Receipt";
      readonly fields: { readonly parcel: LinkItem; readonly at: IntegerItem };
    }>(receipt);
    const receiptsRead = heldBlobs.rowsOf(receiptRead);
    expect(takenBy(receiptsRead.rowsTaking(moment, (taking) => [taking.field("at", "at")]))).toEqual([
      { of: "field", rowField: "at", name: "at" },
    ]);
    expect(declaredBy(receiptsRead.rowsWithin("at", 0, 9))).toMatchObject({
      schema: "Rows Within",
      data: { field: "at" },
    });
    expect(receiptsRead.groupedBy("parcel").rowsOfEachGroup((group) => group).rowSchema).toBe(receiptRead);
    expect(receiptsRead.blobsLinkedAt("parcel").rowsOf(parcel).rowSchema).toBe(parcel);
  });

  it("are not declared with a field that the types are told holds another type than the schema says", () => {
    const receiptsMistold = heldBlobs.rowsOf(
      new SchemaObject<{
        readonly title: "Receipt";
        readonly fields: { readonly parcel: IntegerItem; readonly at: StringItem };
      }>(receipt),
    );
    expect(() => receiptsMistold.rowsTaking(label, (taking) => [taking.field("label", "at")])).toThrow(
      "the field label of Label holds string, and is given integer",
    );
    expect(() => receiptsMistold.rowsWithin("parcel", 0, 9)).toThrow(
      "a row of Receipt may hold no integer under parcel",
    );
  });

  it("are grouped by no field that fieldOf gave their schema, as its type tells not whether a row holds it, which the types alone refuse", () => {
    const at = fieldOf(new SchemaObject(receipt), "at");
    assert(at.type === "integer");
    const momentOfFieldRead = schema("Moment", { at });
    const moments = heldBlobs.rowsOf(momentOfFieldRead);
    expectTypeOf<DataOf<typeof momentOfFieldRead>>().toEqualTypeOf<{ readonly at?: number }>();
    // @ts-expect-error a row may leave out a field whose type tells not that it is held.
    expect(() => moments.groupedBy("at")).not.toThrow();
  });

  it("are taken of, kept within a range of and grouped by no field where the types are told none, which the types alone refuse", () => {
    const receiptsUntold = heldBlobs.rowsOf(new SchemaObject(receipt));
    // @ts-expect-error the types are told no field of the schema.
    expect(() => receiptsUntold.rowsTaking(moment, (taking) => [taking.field("at", "at")])).not.toThrow();
    // @ts-expect-error the types are told no field of the schema.
    expect(() => receiptsUntold.rowsWithin("at", 0, 9)).not.toThrow();
    // @ts-expect-error the types are told no field of the schema.
    expect(() => receiptsUntold.groupedBy("parcel").rowsOfEachGroup((group) => group)).not.toThrow();
  });

  it("are asked for those that lack a field where the types are told none, as any field may be one left out, which the schema alone refuses", () => {
    const receiptsUntold = heldBlobs.rowsOf(new SchemaObject(receipt));
    expect(() => receiptsUntold.rowsLacking("at")).toThrow(
      "each row of Receipt holds a value under at, so none lacks one",
    );
  });
});

describe("rows of a schema whose fields a program names", () => {
  const label = schema("Label", { label: string() });
  const excerptOf = (name: string) => schema("Excerpt", { [name]: optional(string()) });
  const excerpts = heldBlobs.rowsOf(excerptOf("description"));
  const headings = heldBlobs.rowsOf(((name: string) => schema("Heading", { [name]: string() }))("title"));

  it("are asked for those that lack a field where each field may be left out", () => {
    expect(declaredBy(excerpts.rowsLacking("description"))).toEqual({
      schema: "Rows Lacking",
      data: { rows: linkTo(excerpts), field: "description" },
    });
  });

  it("are neither grouped by a field that may be left out nor give it to a field that is held, which the types refuse as well", () => {
    // @ts-expect-error each field of an excerpt may be left out.
    expect(() => excerpts.groupedBy("description")).toThrow("a row of Excerpt may hold no link, string");
    expect(() =>
      // @ts-expect-error each field of an excerpt may be left out.
      excerpts.rowsTaking(label, (taking) => [taking.field("label", "description")]),
    ).toThrow("takes the field description, which a row of Excerpt may leave out");
  });

  it("are grouped by a field that is held and give it to one that is held, and are not asked for those that lack it, which the types refuse as well", () => {
    expect(headings.groupedBy("title").rowsOfEachGroup((group) => group).rowSchema).toBe(headings.rowSchema);
    expect(takenBy(headings.rowsTaking(label, (taking) => [taking.field("label", "title")]))).toEqual([
      { of: "field", rowField: "label", name: "title" },
    ]);
    // @ts-expect-error each field of a heading is held.
    expect(() => headings.rowsLacking("title")).toThrow("each row of Heading holds a value under title");
  });

  it("link under a field named besides one that a program names to what either leads to, as their data holds there, which the compiler checks", () => {
    const referencesOf = (name: string) =>
      schema("References", { [name]: link<Parcel>(), receipt: link<DataObject<typeof receipt>>() });
    type References = ReturnType<typeof referencesOf>;
    expectTypeOf<FieldValuesOf<References>["receipt"]>().toEqualTypeOf<DataOf<References>["receipt"]>();
    const references = receiptsOfParcels.rowsTaking(referencesOf("parcel"), (taking) => [
      taking.field("parcel", "right"),
      taking.field("receipt", "left"),
    ]);
    const linked = references.collectionLinkedAt("receipt");
    expect(references.query.collectionLinkedAt("receipt")).toBe(receipts);
    expectTypeOf(linked).toEqualTypeOf<Rows<typeof parcel | typeof receipt>>();
    // @ts-expect-error the types tell not the field named from the one that leads to a parcel.
    const receiptsLinked: Rows<typeof receipt> = linked;
    expect(receiptsLinked.rowSchema).toBe(receipt);
  });

  it("are unnested at a field named besides one that a program names into links to what the items of either lead to, which the compiler checks", () => {
    const manifestOf = (name: string) =>
      schema("Manifest", { [name]: array(link<Parcel>()), receipts: array(link<DataObject<typeof receipt>>()) });
    const unnested = heldBlobs.rowsOf(manifestOf("parcels")).rowsUnnestedAt("receipts");
    expectTypeOf(unnested).toEqualTypeOf<
      Rows<UnnestedRowSchema<ReturnType<typeof manifestOf>, Parcel | DataObject<typeof receipt>>>
    >();
    expect(declaredBy(unnested).data).toMatchObject({ field: "receipts" });
  });
});

describe("the rows given of each group", () => {
  const firstByAt = (group: Rows<typeof parcel>) => group.orderedBy(ascending("at")).rowsWithin("index", 0, 1);
  const groupOf = ({ query }: Rows<OrderedRowSchema<typeof parcel>>) =>
    query.of === "rowsOfEachGroup" ? query.grouping : undefined;

  it("are of the schema of what is given, which is told once, of rows of the schema grouped", () => {
    const groups: Rows<typeof parcel>[] = [];
    const grouping = parcels.groupedBy("to");
    const firstOfEach = grouping.rowsOfEachGroup((group) => {
      groups.push(group);
      return firstByAt(group);
    });
    const [group] = groups;
    expect(groups).toHaveLength(1);
    assert.exists(group);
    expect(declaredBy(grouping)).toEqual({ schema: "Rows Grouped By", data: { rows: linkTo(parcels), field: "to" } });
    expect(declaredBy(group)).toEqual({ schema: "Rows Of Group", data: { grouping: linkTo(grouping) } });
    expect(group.rowSchema).toBe(parcel);
    expect(firstOfEach.rowSchema.link).toBe(orderedRowSchema().link);
    expectTypeOf(firstOfEach).toEqualTypeOf<Rows<OrderedRowSchema<typeof parcel>>>();
    expect(declaredBy(firstOfEach)).toEqual({
      schema: "Rows Of Each Group",
      data: { grouping: linkTo(grouping), membersGiven: linkTo(firstByAt(group)) },
    });
    expect(groupOf(firstOfEach)).toBe(grouping);
  });

  it("are typed by the class of what is given of a group alone, whatever else its type tells", () => {
    const orderedOfEach = parcels.groupedBy("to").rowsOfEachGroup((group) => {
      const ordered = group.orderedBy(ascending("at"));
      assert(isOrdered(ordered));
      return ordered;
    });
    expect(orderedOfEach.query.of).toBe("rowsOfEachGroup");
    expectTypeOf(orderedOfEach).toEqualTypeOf<Rows<OrderedRowSchema<typeof parcel>>>();
  });

  it("are given of the rows of one link by groupings declared alike, also where one is given within the other", () => {
    const grouped = parcels.groupedBy("to");
    const [one, other] = [grouped.rowsOfEachGroup(firstByAt), grouped.rowsOfEachGroup(firstByAt)];
    expect(linkTo(one)).toEqual(linkTo(other));
    expect(groupOf(one)?.query.object.link).toBe(groupOf(other)?.query.object.link);

    type Group = Rows<typeof parcel>;
    const givenWithinEach = (group: (outer: Group, inner: Group) => Group) =>
      grouped.rowsOfEachGroup((outer) => grouped.rowsOfEachGroup((inner) => firstByAt(group(outer, inner))));
    expect(linkTo(givenWithinEach((outer) => outer))).toEqual(linkTo(givenWithinEach((_, inner) => inner)));
  });

  it("are not declared of rows grouped by a field that may be left out or holds what is not compared, which the types refuse as well", () => {
    const refusal = "a row of Parcel may hold no link, string, integer or boolean under";
    // @ts-expect-error a parcel may leave out its weight.
    expect(() => parcels.groupedBy("weight").rowsOfEachGroup(firstByAt)).toThrow(
      `${refusal} weight, which rows are grouped by`,
    );
    // @ts-expect-error an array is compared with no value.
    expect(() => parcels.groupedBy("stops").rowsOfEachGroup(firstByAt)).toThrow(
      `${refusal} stops, which rows are grouped by`,
    );
    // @ts-expect-error a parcel has no field `sender`.
    expect(() => parcels.groupedBy("sender").rowsOfEachGroup(firstByAt)).toThrow("a row of Parcel has no field sender");
  });

  it("give the fields of what the rows grouped link to, and tell no rows that the rows given link to", () => {
    const atsOfEach = receiptsOfParcels
      .groupedBy("right")
      .rowsOfEachGroup((group) => group.rowsTaking(moment, (taking) => [taking.fieldAt("at", "left", "at")]));
    expect(atsOfEach.rowSchema).toBe(moment);
    expect(() =>
      parcels
        .groupedBy("to")
        .rowsOfEachGroup(firstByAt)
        .rowsTaking(moment, (taking) => [taking.fieldAt("at", "row", "at")]),
    ).toThrow("nothing tells which rows a row of Ordered Row links to there");
  });
});

describe("rows read that hold an index", () => {
  const momentAt = (at: number) => encodeObject(moment, { at });
  const [first, second, third] = [momentAt(1), momentAt(2), momentAt(3)];
  const orderedRowOf = (index: number, row: DataObject<typeof moment>) =>
    encodeObject(orderedRowSchema(), { index, row: Reference.fromBlob(row) });

  it("are put in the order of their indexes, and the rows read are left as they came", () => {
    const read = [orderedRowOf(2, third), orderedRowOf(0, first), orderedRowOf(1, second)];
    expect(rowsInIndexOrder(read).map(({ data }) => data.index)).toEqual([0, 1, 2]);
    expect(read.map(({ data }) => data.index)).toEqual([2, 0, 1]);
  });

  it("are replaced by the rows they link to, in the order of the indexes, which need not start at zero", () => {
    const orderedRows = [orderedRowOf(21, first), orderedRowOf(20, third)];
    expect(rowsOrderedAs(orderedRows, [first, second, third])).toEqual([third, first]);
    expect(() => rowsOrderedAs([orderedRowOf(5, second)], [first])).toThrow(
      `the row at the index 5 is ${second.link}, which is not read`,
    );
  });
});

describe("a union of rows", () => {
  it("is of the schema of the rows put together", () => {
    const united = parcels.rowsWhere("at", 1).union(parcels, parcels.rowsWhere("note", ""));
    expect(united.rowSchema).toBe(parcel);
    expectTypeOf(united).toEqualTypeOf<Rows<typeof parcel>>();
  });

  it("is of the members that each collection put together is of, where any of them are blobs or objects", () => {
    const ordered = parcels.orderedBy(ascending("at"));
    const [destinationBlobs, orderedLinks] = [parcels.blobsLinkedAt("to"), ordered.blobsLinkedAt("row")];
    expect(membersTold(destinationBlobs.union(orderedLinks))).toBe("blobs");
    expect("objectRows" in destinationBlobs.union(orderedLinks)).toBe(false);
    expect(membersTold(orderedLinks.union(destinationBlobs))).toBe("blobs");
    expect(membersTold(orderedLinks.union(heldObjects))).toBe("objects");
    const objectsUnited = heldObjects.union(orderedLinks.objects(), parcels);
    expect(membersTold(objectsUnited)).toBe("objects");
    expect("objectRows" in objectsUnited && !("rowSchema" in objectsUnited)).toBe(true);
    expectTypeOf(objectsUnited).toEqualTypeOf<Objects>();
    expectTypeOf(parcels.union(heldObjects)).toEqualTypeOf<Objects>();
    expectTypeOf(orderedLinks.union(heldObjects)).toEqualTypeOf<Blobs>();
  });

  it("is typed by the class of the collections put together alone, whatever else their type tells", () => {
    const ordered = parcels.orderedBy(ascending("at"));
    assert(isOrdered(ordered));
    expect(ordered.union(ordered).query.of).toBe("rowsUnion");
    expectTypeOf(ordered.union(ordered)).toEqualTypeOf<Rows<OrderedRowSchema<typeof parcel>>>();
    const objectRowsOfUnion = <C extends Objects>(one: C, other: C) => one.union(other).objectRows();
    expect(objectRowsOfUnion(heldObjects, parcels).rowSchema).toBe(heldObjectSchema);
    expectTypeOf(objectRowsOfUnion(heldObjects, parcels)).toEqualTypeOf<Rows<typeof heldObjectSchema>>();
  });

  it("links to those that each collection put together links to, put together as well", () => {
    const linksOfAny = heldBlobs.linkRows().union(parcels.linkRows());
    expect(linksOfAny.rowSchema.link).toBe(linkSchema().link);
    expect(membersTold(linksOfAny.collectionLinkedAt("link"))).toBe("blobs");
    expectTypeOf(linksOfAny.collectionLinkedAt("link")).toEqualTypeOf<Blobs>();
  });

  it("is not declared of rows of two schemas whose fields are alike, whichever comes first, which the types refuse as well", () => {
    const reached = heldBlobs.rowsOf(schema("Reached", { to: link() }));
    const refusal = "the rows in a union are of one schema, and some of these are of another";
    // @ts-expect-error rows of Reached are not rows of Destination.
    expect(() => destinations.union(reached)).toThrow(refusal);
    // @ts-expect-error rows of Destination are not rows of Reached.
    expect(() => reached.union(destinations, destinations)).toThrow(refusal);
  });
});

describe("the blobs that rows link to under a field", () => {
  it("are the blobs there, whatever the schema says the field links to", () => {
    const destinationBlobs = parcels.blobsLinkedAt("to");
    expect(membersTold(destinationBlobs)).toBe("blobs");
    expectTypeOf(destinationBlobs).toEqualTypeOf<Blobs>();
    expectTypeOf(receipts.blobsLinkedAt("parcel")).toEqualTypeOf<Blobs>();
    expect(declaredBy(destinationBlobs)).toMatchObject({
      schema: "Members Linked At",
      data: { rows: linkTo(parcels), field: "to" },
    });
  });

  it("are the rows that the query tells there, though the types say the links lead to blobs", () => {
    const ordered = parcels.orderedBy(ascending("at"));
    expect(ordered.blobsLinkedAt("row")).toMatchObject({ rowSchema: parcel });
    expect(ordered.blobsLinkedAt("row").query.dependencies).toEqual([ordered]);
  });

  it("are not declared of a field that may hold no link, which the types refuse as well", () => {
    // @ts-expect-error a parcel holds an integer under `at`.
    expect(() => parcels.blobsLinkedAt("at")).toThrow("a row of Parcel may hold no link under at");
    // @ts-expect-error a parcel may leave out `from`.
    expect(() => parcels.blobsLinkedAt("from")).toThrow("a row of Parcel may hold no link under from");
    // @ts-expect-error a parcel has no field `sender`.
    expect(() => parcels.blobsLinkedAt("sender")).toThrow("a row of Parcel may hold no link under sender");
  });

  it("are told of rows alone, as blobs and objects hold no fields", () => {
    expectTypeOf(heldBlobs).not.toHaveProperty("blobsLinkedAt");
    expectTypeOf(heldObjects).not.toHaveProperty("blobsLinkedAt");
  });
});

describe("the collection of the rows that rows link to under a field", () => {
  it("is of those the query tells there, of the type the field is said to link to", () => {
    const ordered = parcels.orderedBy(ascending("at"));
    const rowsOrdered = ordered.collectionLinkedAt("row");
    expectTypeOf(rowsOrdered).toEqualTypeOf<Rows<typeof parcel>>();
    expect(rowsOrdered.rowSchema).toBe(parcel);
    expect(declaredBy(rowsOrdered)).toMatchObject({
      schema: "Members Linked At",
      data: { rows: linkTo(ordered), field: "row" },
    });
    expectTypeOf(receipts.rowsJoinedAt("parcel", heldBlobs).collectionLinkedAt("right")).toEqualTypeOf<Blobs>();
  });

  it("is not declared where nothing tells which rows the links lead to, though the types say which", () => {
    const refusal = "nothing tells which rows a row of Receipt links to under parcel";
    expect(() => receipts.collectionLinkedAt("parcel")).toThrow(refusal);
    // @ts-expect-error the types say a parcel links to anything under `to`.
    expect(() => parcels.collectionLinkedAt("to")).toThrow(
      "nothing tells which rows a row of Parcel links to under to",
    );
  });
});

describe("the members read as rows", () => {
  it("are read of members of any kind, and of rows of any schema as the objects they are", () => {
    const bookmark = schema("Bookmark", { link: link(), note: string() });
    const bookmarked = heldBlobs.rowsOf(bookmark).rowsOf(parcel);
    expect(bookmarked.query).toMatchObject({
      of: "membersOf",
      collection: { query: { memberFunction: { rowSchema: bookmark } } },
      memberFunction: { rowSchema: parcel },
    });
    expect(heldObjects.rowsOf(parcel).query).toMatchObject({
      of: "membersOf",
      collection: heldObjects,
    });
  });

  it("are the objects among them, of which rows of Held Object are given, and not of blobs", () => {
    expect(membersTold(heldObjects)).toBe("objects");
    expectTypeOf(parcels.blobsLinkedAt("to").objects()).toEqualTypeOf<Objects>();
    expect(parcels.objects().objectRows().rowSchema).toBe(heldObjectSchema);
    expectTypeOf(parcels.objectRows()).toEqualTypeOf<Rows<typeof heldObjectSchema>>();
    expectTypeOf(heldBlobs).not.toHaveProperty("objectRows");
  });

  it("are given a row of Link each, which links to the member", () => {
    const linkRows = heldBlobs.linkRows();
    expect(linkRows.rowSchema.link).toBe(linkSchema().link);
    expect(linkRows.query.collectionLinkedAt("link")).toBe(heldBlobs);
    expect(parcels.linkRows().query.collectionLinkedAt("link")).toBe(parcels);
  });

  it("are typed to link to the members, so the members are read back through them", () => {
    expectTypeOf(parcels.linkRows().collectionLinkedAt("link")).toEqualTypeOf<Rows<typeof parcel>>();
    expectTypeOf(heldObjects.linkRows().collectionLinkedAt("link")).toEqualTypeOf<Objects>();
    expectTypeOf(heldBlobs.linkRows().collectionLinkedAt("link")).toEqualTypeOf<Blobs>();
    const sent = schema("Sent", { at: integer(), to: link() });
    const taken = parcels
      .linkRows()
      .rowsTaking(sent, (taking) => [taking.fieldAt("at", "link", "at"), taking.fieldAt("to", "link", "to")]);
    expect(taken.rowSchema).toBe(sent);
    // @ts-expect-error a row of Link read of a blob is said to link to anything.
    expect(() => heldBlobs.rowsOf(linkSchema()).collectionLinkedAt("link")).toThrow(
      "nothing tells which rows a row of Link links to under link",
    );
  });
});

describe("rows declared", () => {
  const light = parcels.rowsWhere("weight", 2);
  const destinationOfObject = new NamedFunction(crypto.randomUUID(), "destinations", destination, () => []);
  const sameAt = (sides: JoinedSides<typeof receipt, typeof parcel>) => [sides.same("at", "at")] as const;
  const firstReceiptOfEach = receipts
    .rowsJoinedAt("parcel", parcels.rowsWhere("note", "late").union(parcels.rowsLacking("weight")))
    .rowsTaking(moment, (taking) => [taking.fieldAt("at", "left", "at")])
    .rowsJoinedWhere(heldBlobs.rowsOfFunction(destinationOfObject).blobsLinkedAt("to").rowsOf(receipt), (sides) => [
      sides.same("at", "at"),
    ])
    .blobsLinkedAt("right")
    .rowsOf(receipt)
    .groupedBy("at")
    .rowsOfEachGroup((group) => group.orderedBy(descending("at")).rowsWithin("index", 0, 1));

  function rowsOfEachKind(): RowsOfAnyFields[] {
    const routes = heldBlobs.rowsOf(schema("Route", { stops: array(link()) }));
    const groups: RowsOfAnyFields[] = [];
    const givenOfEachGroup = parcels.groupedBy("to").rowsOfEachGroup((group) => {
      groups.push(group);
      return group.rowsWithin("at", 0, 9);
    });
    return [
      heldBlobs,
      committedBlobs,
      heldBlobs.rowsOf(parcel),
      heldBlobs.rowsOfFunction(destinationOfObject),
      heldBlobs.objects(),
      heldObjects.objectRows(),
      heldBlobs.linkRows(),
      parcels.blobsLinkedAt("to"),
      parcels.rowsWhere("weight", 2),
      parcels.rowsWithin("at", 0, 9),
      parcels.rowsAtMost("at", "at"),
      parcels.rowsLacking("weight"),
      parcels.union(light),
      parcels.rowsTaking(destination, (taking) => [taking.field("to", "to")]),
      receipts.rowsJoinedAt("parcel", parcels),
      receipts.rowsJoinedAtLinksOf("parcel"),
      receipts.rowsJoinedAtClosureOf("parcel"),
      receipts.rowsJoinedWhere(parcels, sameAt),
      receipts.rowsLeftJoinedWhere(parcels, sameAt),
      parcels.orderedBy(ascending("at")),
      routes.rowsUnnestedAt("stops"),
      givenOfEachGroup,
      ...groups,
    ];
  }

  it("are asked which rows a field links to by the name of the field, whichever kind they are told to be", () => {
    type FieldAskedOf<K extends CollectionQuery["of"]> = Parameters<
      Extract<CollectionQuery, { readonly of: K }>["collectionLinkedAt"]
    >;
    expectTypeOf<{ [K in CollectionQuery["of"]]: FieldAskedOf<K> }>().toEqualTypeOf<
      Record<CollectionQuery["of"], [field: string]>
    >();
    const { query } = heldBlobs;
    assert(query.of === "heldBlobs");
    expect(query.collectionLinkedAt("link")).toBeUndefined();
  });

  it("read no rows where they are the blobs, and the rows that hold the links where they are read at links", () => {
    const links = parcels.blobsLinkedAt("to");
    expect([heldBlobs.query.dependencies, committedBlobs.query.dependencies]).toEqual([[], []]);
    expect(links.rowsOf(parcel).query.dependencies).toEqual([links]);
    expect(links.rowsOfFunction(destinationOfObject).query.dependencies).toEqual([links]);
    expect(links.objects().query.dependencies).toEqual([links]);
    expect(links.linkRows().query.dependencies).toEqual([links]);
  });

  it("read the rows they are kept, taken, put in order or unnested of, and each of the rows put together once", () => {
    const routes = heldBlobs.rowsOf(schema("Route", { stops: array(link()) }));
    for (const read of [
      parcels.rowsWhere("at", 1),
      parcels.rowsWithin("at", 0, 9),
      parcels.rowsAtMost("at", "at"),
      parcels.rowsLacking("weight"),
      parcels.rowsTaking(destination, (taking) => [taking.field("to", "to")]),
      parcels.orderedBy(ascending("at")),
    ])
      expect(read.query.dependencies).toEqual([parcels]);
    expect(routes.rowsUnnestedAt("stops").query.dependencies).toEqual([routes]);
    const { dependencies } = light.union(parcels, light).query;
    expect(dependencies).toHaveLength(2);
    expect(new Set(dependencies)).toEqual(new Set([light, parcels]));
  });

  it("read the rows on each side of a join, and those on the left alone where they reach what the rows link to", () => {
    const sides = [receipts, light];
    expect(receipts.rowsJoinedAt("parcel", light).query.dependencies).toEqual(sides);
    expect(receipts.rowsJoinedWhere(light, sameAt).query.dependencies).toEqual(sides);
    expect(receipts.rowsLeftJoinedWhere(light, sameAt).query.dependencies).toEqual(sides);
    expect(receipts.rowsJoinedAtLinksOf("parcel").query.dependencies).toEqual([receipts]);
    expect(receipts.rowsJoinedAtClosureOf("parcel").query.dependencies).toEqual([receipts]);
  });

  it("read the grouping where they are those of a group, and the grouping and what is given of each group where they are given of each", () => {
    const rowsWithinGroup: Rows<typeof parcel>[] = [];
    const grouping = light.groupedBy("to");
    const ofEach = grouping.rowsOfEachGroup((group) => {
      const keptRows = group.rowsWhere("at", 1);
      rowsWithinGroup.push(group, keptRows);
      return keptRows;
    });
    const [group, keptRows] = rowsWithinGroup;
    expect(grouping.query.dependencies).toEqual([light]);
    expect(group?.query.dependencies).toEqual([grouping]);
    expect(ofEach.query.dependencies).toHaveLength(2);
    expect(new Set(ofEach.query.dependencies)).toEqual(new Set([grouping, keptRows]));
  });

  it("read a group of each grouping whose rows they read once, and not of the grouping that they are given of each group of", () => {
    const groupings: Grouping[] = [];
    const rowsWithinGroup: Rows<typeof parcel>[] = [];
    const grouping = light.groupedBy("to");
    const ofEach = grouping.rowsOfEachGroup((outer) => {
      const groupingWithin = outer.groupedBy("at");
      const inner = groupingWithin.rowsOfEachGroup((group) => group.rowsWhere("at", 1).union(group));
      groupings.push(groupingWithin);
      rowsWithinGroup.push(outer, inner);
      return inner;
    });
    const [outer, inner] = rowsWithinGroup;
    const [groupingWithin] = groupings;
    expect(light.query.groupsRead).toEqual([]);
    expect(grouping.query.groupsRead).toEqual([]);
    expect(outer?.query.groupsRead).toEqual([grouping]);
    expect(groupingWithin?.query.groupsRead).toEqual([grouping]);
    expect(inner?.query.groupsRead).toEqual([grouping]);
    expect(ofEach.query.groupsRead).toEqual([]);
  });

  it("tell the rows they are kept of, which are none where they are given of others another way", () => {
    const groups: Rows<typeof parcel>[] = [];
    const ofEach = parcels.groupedBy("to").rowsOfEachGroup((group) => {
      groups.push(group);
      return group;
    });
    for (const rows of [
      parcels.rowsWhere("at", 1),
      parcels.rowsWithin("at", 0, 9),
      parcels.rowsAtMost("at", "at"),
      parcels.rowsLacking("weight"),
      ...groups,
    ])
      expect(rows.query.rowsKeptOf).toBe(parcels);
    for (const rows of [
      parcels,
      ofEach,
      parcels.union(light),
      parcels.rowsTaking(parcel, (taking) => [
        taking.field("at", "at"),
        taking.field("to", "to"),
        taking.field("weight", "weight"),
        taking.field("note", "note"),
        taking.field("stops", "stops"),
        taking.field("from", "from"),
      ]),
    ])
      expect(rows.query.rowsKeptOf).toBeUndefined();
    expect(parcels.orderedBy(ascending("at")).query.rowsKeptOf).toBeUndefined();
  });

  it("are declared by one object where they are declared alike, of whichever kind, and by another where they differ", () => {
    const [once, again] = [rowsOfEachKind(), rowsOfEachKind()];
    const [group, groupAgain] = [once.at(-1), again.at(-1)];
    assert(group?.query.of === "rowsOfGroup");
    expect(group.query).not.toBe(groupAgain?.query);
    expect(once.map(linkTo)).toEqual(again.map(linkTo));
    expect(new Set(once.map(({ query }) => query.of)).size).toBe(21);
    expect(new Set(once.map(({ query }) => query.object.link)).size).toBe(23);
    expect(linkTo(parcels.rowsWhere("weight", 3))).not.toEqual(linkTo(light));
    expect(linkTo(receipts.rowsWhere("at", 2))).not.toEqual(linkTo(parcels.rowsWhere("at", 2)));
  });

  it("are declared by one object whatever order the fields taken, the fields that hold the same and the rows put together are told in", () => {
    const takingBoth = parcels.rowsTaking(takenParcel, (taking) => [taking.field("to", "to"), taking.link("parcel")]);
    expect(
      linkTo(parcels.rowsTaking(takenParcel, (taking) => [taking.link("parcel"), taking.field("to", "to")])),
    ).toEqual(linkTo(takingBoth));
    const sameBoth = receipts.rowsLeftJoinedWhere(parcels, (sides) => [
      sides.same("at", "at"),
      sides.same("parcel", "to"),
    ]);
    expect(
      linkTo(receipts.rowsLeftJoinedWhere(parcels, (sides) => [sides.same("parcel", "to"), sides.same("at", "at")])),
    ).toEqual(linkTo(sameBoth));
    expect(linkTo(light.union(parcels))).toEqual(linkTo(parcels.union(light)));
    expect(linkTo(light.union(parcels, light))).toEqual(linkTo(parcels.union(light)));
  });

  it("are declared by another object where the fields they are put in order by are told in another order or direction", () => {
    const byAtThenNote = parcels.orderedBy(ascending("at"), ascending("note"));
    expect(linkTo(parcels.orderedBy(ascending("at"), ascending("note")))).toEqual(linkTo(byAtThenNote));
    expect(linkTo(parcels.orderedBy(ascending("note"), ascending("at")))).not.toEqual(linkTo(byAtThenNote));
    expect(linkTo(parcels.orderedBy(ascending("at"), descending("note")))).not.toEqual(linkTo(byAtThenNote));
  });

  it("are declared by an object that reads its closure where the blob that a link they are compared with names is not given", async () => {
    const closureOf = async ({ query }: RowsOfAnyFields) => (await Closure.readFrom(query.object)).blobs;
    const blobs = await closureOf(firstReceiptOfEach);
    expect([...blobs.keys()]).toEqual(
      expect.arrayContaining([parcel.link, receipt.link, moment.link, destination.link]),
    );
    expect(blobs.has(joinedRowSchema().link)).toBe(false);

    const there = new Blob(new TextEncoder().encode("there"));
    expect((await closureOf(parcels.rowsWhere("to", there.link))).has(there.link)).toBe(false);
  });

  it("are put together, with the same rows read where a blob of their closure is not given, as rows whose object reads its closure, in either order", async () => {
    const declared = parcels.rowsWhere("to", parcel.link);
    assert(declared.query.of === "rowsWhere");
    const notGiven = declared.query.value.object.schema.link;
    const { blobs } = await Closure.readFrom(declared.query.object);
    const given = new Map(
      [...blobs.values()].filter(({ link }) => link !== notGiven).map(({ link, bytes }) => [link, new Blob(bytes)]),
    );
    const read = await readCollection(new TaggedObject(new Blob(declared.query.object.bytes), given));
    requireRows(read);
    for (const together of [declared.union(read), read.union(declared)]) {
      expect(together.query.dependencies).toHaveLength(1);
      const closure = await Closure.readFrom(together.query.object);
      expect(closure.blobs.has(notGiven)).toBe(true);
      const readOfClosure = new TaggedObject(new Blob(together.query.object.bytes), closure);
      expect(linkTo(await readCollection(readOfClosure))).toEqual(linkTo(together));
    }
  });

  describe("at a link", () => {
    /** why: an object among the blobs is given with its closure, and a blob given itself is read before one of a closure. */
    const readerOf = async (...blobs: readonly Blob[]): Promise<Reader> => {
      const held = new Map<Link<unknown>, Blob>();
      for (const blob of blobs)
        if (blob instanceof TaggedObject)
          for (const [link, reached] of (await Closure.readFrom(blob)).blobs) held.set(link, reached);
      for (const blob of blobs) held.set(blob.link, blob);
      return held;
    };
    const collectQueryObjects = (...declared: readonly RowsOfAnyFields[]) => declared.map(({ query }) => query.object);
    const writtenAs = ({ query }: RowsOfAnyFields, data: ValueMap) =>
      new Blob(objectFormat.encode(new ObjectValue(query.object.schema.link, data)));
    const functionOf = ({ query }: RowsOfAnyFields) => {
      assert(query.of === "membersOf");
      return query.memberFunction;
    };
    const functionWrittenAs = (declared: RowsOfAnyFields, data: ValueMap) =>
      new Blob(objectFormat.encode(new ObjectValue(functionOf(declared).object.schema.link, data)));
    const declaredBy = async (blob: Blob, ...others: readonly Blob[]) =>
      readCollection(new TaggedObject(new Blob(blob.bytes), await readerOf(...others)));
    const linkOfBlob = ({ link }: Blob) => new BareLink(link);

    const aParcel = encodeObject(parcel, { at: 1, to: Reference.fromBlob(parcel), note: "", stops: [] });
    const late = parcels.rowsWhere("note", "late");
    const { query: lightRows } = light;
    const { query: lateRows } = late;
    assert(lightRows.of === "rowsWhere" && lateRows.of === "rowsWhere");
    const [two, lateNote] = [lightRows.value.object, lateRows.value.object];
    const toTwo = Reference.fromBlob<unknown>(two);
    const joinedByAt = receipts.rowsJoinedWhere(parcels, sameAt);
    const ofEachGroup = parcels.groupedBy("to").rowsOfEachGroup((group) => group);

    it("are those declared by the object there, of each kind, read of the closure of that object alone", async () => {
      const toThere = parcels.rowsWhere("to", new Blob(new TextEncoder().encode("there")).link);
      const ofNoFields = heldBlobs.rowsOf(schema("Nothing", {}));
      const linksInClosureOf = async (object: TaggedObject) =>
        [...(await Closure.readFrom(object)).blobs.keys()].toSorted();
      for (const declared of [...rowsOfEachKind(), firstReceiptOfEach, toThere, ofNoFields]) {
        const { query } = declared;
        const closure = await Closure.readFrom(query.object);
        const read = await readCollection(new TaggedObject(new Blob(query.object.bytes), closure));
        expect(read.query.constructor).toBe(query.constructor);
        expect(read.constructor).toBe(declared.constructor);
        // why: compared with `===` and by link, as `toEqual`, and `toBe` of two that are not the same one, walk
        // again the whole of what each is declared of, which takes longer than a test is given.
        expect(read.query === query).toBe(false);
        expect(read.query.object.link).toBe(query.object.link);
        expect("rowSchema" in read ? read.rowSchema : undefined).toEqual(
          "rowSchema" in declared ? declared.rowSchema : undefined,
        );
        expect(read.query.dependencies.map((rows) => rows.query.object.link)).toEqual(
          query.dependencies.map((rows) => rows.query.object.link),
        );
        expect(await linksInClosureOf(read.query.object)).toEqual(await linksInClosureOf(query.object));
      }
    });

    it("read one group where the rows of a group are joined with themselves, and none once given of each group", async () => {
      const { query } = parcels
        .groupedBy("to")
        .rowsOfEachGroup((group) => group.rowsJoinedWhere(group, (sides) => [sides.same("at", "at")]));
      const read = await readCollection(query.object);
      assert(read.query.of === "rowsOfEachGroup");
      const { grouping, membersGiven } = read.query;
      expect(membersGiven.query.groupsRead.map(linkTo)).toEqual([linkTo(grouping)]);
      expect(read.query.groupsRead).toEqual([]);
    });

    it("are refused at a blob that is no object of a schema that declares rows, and where a blob they link to is not at hand", async () => {
      await expect(declaredBy(aParcel, parcel, schemaRoot)).rejects.toThrow(`${parcel.link} is not a schema read here`);
      await expect(declaredBy(new Blob(new TextEncoder().encode("there")))).rejects.toThrow();
      await expect(declaredBy(parcel, schemaRoot)).rejects.toThrow(`${schemaRoot.link} is not a schema read here`);
      await expect(declaredBy(light.query.object)).rejects.toThrow(AbsentBlob);
    });

    it("are read one link after another, so nothing is read once they are refused", async () => {
      const united = light.union(late);
      const linksRead: Link<unknown>[] = [];
      const { blobs } = await Closure.readFrom(united.query.object);
      const reader: Reader = {
        get: (link) => {
          linksRead.push(link);
          return link === late.query.object.link ? undefined : blobs.get(link);
        },
      };
      await expect(readCollection(new TaggedObject(new Blob(united.query.object.bytes), reader))).rejects.toThrow(
        `no blob is given for ${late.query.object.link}`,
      );
      const readsAtRefusal = linksRead.length;
      await new Promise((resolve) => setTimeout(resolve));
      expect(linksRead).toHaveLength(readsAtRefusal);
    });

    it("are refused of an object that does not fit the schema it names, before what it links to is read", async () => {
      const misfit = writtenAs(light, { rows: linkTo(parcels), field: 1, value: toTwo });
      await expect(declaredBy(misfit)).rejects.toThrow("the data does not fit its schema");
    });

    it("are refused where a link leads to none of the rows, the function, the schema or the object that their kind reads there", async () => {
      const refusalOf = ({ link }: { readonly link: Link<unknown> }, told: string) =>
        `a query is declared with a link to ${link}, which leads to no ${told}`;
      const unreadType = ({ type }: TaggedObject) => `${type} is not a schema read here`;
      const where = (rows: Reference<unknown>, value: Reference<unknown>) =>
        writtenAs(light, { rows, field: "weight", value });
      const sameFields = joinedByAt.query.of === "rowsJoinedWhere" ? joinedByAt.query.same[0] : undefined;
      assert.exists(sameFields);
      const values = "object of Link Digest, String, Integer, Boolean";

      await expect(
        declaredBy(where(Reference.fromBlob(aParcel), toTwo), aParcel, parcel, schemaRoot, two),
      ).rejects.toThrow(unreadType(aParcel));
      await expect(declaredBy(where(toTwo, toTwo), two)).rejects.toThrow(unreadType(two));
      await expect(
        declaredBy(where(linkTo(parcels), linkTo(heldBlobs)), ...collectQueryObjects(parcels)),
      ).rejects.toThrow(refusalOf(heldBlobs.query.object, values));
      await expect(
        declaredBy(where(linkTo(parcels), Reference.fromBlob(sameFields)), ...collectQueryObjects(parcels), sameFields),
      ).rejects.toThrow(refusalOf(sameFields, values));

      const givenBy = (memberFunction: BareLink) =>
        writtenAs(parcels, { collection: linkTo(heldBlobs), function: memberFunction });
      await expect(
        declaredBy(givenBy(Reference.fromBlob(aParcel)), ...collectQueryObjects(heldBlobs), aParcel),
      ).rejects.toThrow(unreadType(aParcel));
      await expect(declaredBy(givenBy(linkTo(heldBlobs)), ...collectQueryObjects(heldBlobs))).rejects.toThrow(
        unreadType(heldBlobs.query.object),
      );

      const ofSchema = (rowSchema: Reference<unknown>) => {
        const rowOfSchema = functionWrittenAs(parcels, { rowSchema });
        return [givenBy(linkOfBlob(rowOfSchema)), rowOfSchema, ...collectQueryObjects(heldBlobs)] as const;
      };
      await expect(declaredBy(...ofSchema(Reference.fromBlob(aParcel)), aParcel)).rejects.toThrow(
        refusalOf(aParcel, "schema of rows"),
      );
      await expect(declaredBy(...ofSchema(Reference.fromBlob(schemaRoot)), schemaRoot)).rejects.toThrow(
        refusalOf(schemaRoot, "schema of rows"),
      );
      await expect(declaredBy(...ofSchema(Reference.fromBlob(parcel)))).rejects.toThrow(
        `no blob is given for ${parcel.link}`,
      );

      const givenOfParcels = writtenAs(ofEachGroup, { grouping: linkTo(parcels), membersGiven: linkTo(parcels) });
      await expect(declaredBy(givenOfParcels, ...collectQueryObjects(parcels))).rejects.toThrow(
        refusalOf(parcels.query.object, "object of Rows Grouped By"),
      );
      const { query: grouping } = parcels.groupedBy("to");
      await expect(readCollection(grouping.object)).rejects.toThrow(unreadType(grouping.object));
    });

    it("are refused as those declared here are, by the fields of the rows they read and by what they are told", async () => {
      const noLinks = setOf<Reference<unknown>>([]);
      const where = (field: string, value: DataObject) =>
        declaredBy(
          writtenAs(light, { rows: linkTo(parcels), field, value: Reference.fromBlob(value) }),
          ...collectQueryObjects(parcels),
          value,
        );
      await expect(where("nope", two)).rejects.toThrow("a row of Parcel has no field nope");
      await expect(where("note", two)).rejects.toThrow("holds string under note, and the value given is not one");
      await expect(where("weight", lateNote)).rejects.toThrow("the value given is not one");

      const union = parcels.union(light);
      await expect(declaredBy(writtenAs(union, { rows: noLinks }))).rejects.toThrow("no rows are told here");
      await expect(
        declaredBy(
          writtenAs(union, { rows: setOf([linkTo(parcels), linkTo(receipts)]) }),
          ...collectQueryObjects(parcels, receipts),
        ),
      ).rejects.toThrow("the rows in a union are of one schema, and some of these are of another");
      await expect(
        declaredBy(
          writtenAs(joinedByAt, { left: linkTo(receipts), right: linkTo(parcels), same: noLinks }),
          ...collectQueryObjects(receipts, parcels),
        ),
      ).rejects.toThrow("no two fields are told here");
      await expect(
        declaredBy(
          writtenAs(destinations, { rows: linkTo(parcels), rowSchema: linkOfBlob(destination), taken: noLinks }),
          ...collectQueryObjects(parcels),
          destination,
          schemaRoot,
        ),
      ).rejects.toThrow("rows of Destination are not told what they take for to");

      const heldObjectRows = heldObjects.objectRows();
      const ofBlobs = writtenAs(heldObjectRows, {
        collection: linkTo(heldBlobs),
        function: Reference.fromBlob<unknown>(functionOf(heldObjectRows).object),
      });
      await expect(declaredBy(ofBlobs, ...collectQueryObjects(heldObjectRows))).rejects.toThrow(
        "rows of Held Object are given of objects, and these are blobs",
      );

      const linksOfBlobs = writtenAs(parcels.blobsLinkedAt("to"), { rows: linkTo(heldBlobs), field: "link" });
      await expect(declaredBy(linksOfBlobs, ...collectQueryObjects(heldBlobs))).rejects.toThrow(
        "the members are blobs, which hold no fields",
      );
    });

    it("are refused where the digest they are compared with is not that of a link, and are compared with the link of the digest otherwise", async () => {
      const toParcel = parcels.rowsWhere("to", parcel.link);
      assert(toParcel.query.of === "rowsWhere" && toParcel.query.value.of === "link");
      const { schema: linkDigest } = toParcel.query.value.object;
      const comparedWith = (digest: Uint8Array) => {
        const value = encodeObject(linkDigest, { digest });
        return declaredBy(
          writtenAs(toParcel, { rows: linkTo(parcels), field: "to", value: Reference.fromBlob(value) }),
          ...collectQueryObjects(parcels),
          value,
        );
      };
      await expect(comparedWith(new TextEncoder().encode(parcel.link.slice("sha256:".length)))).rejects.toThrow(
        "a link is the 32 bytes of a SHA-256",
      );
      const { query } = await comparedWith(digestOf(parcel.link));
      assert(query.of === "rowsWhere");
      expect(query.comparedValue).toBe(parcel.link);
    });

    it("are refused where a function gives them of a schema with no fields, also as rows that other rows read", async () => {
      const nothing = schema("Nothing", {});
      const givenOfNothing = writtenAs(heldBlobs.rowsOfFunction(destinationOfObject), {
        collection: linkTo(heldBlobs),
        name: destinationOfObject.name,
        rowSchema: linkOfBlob(nothing),
      });
      const together = writtenAs(parcels.union(light), { rows: setOf([linkOfBlob(givenOfNothing)]) });
      const blobsRead = [givenOfNothing, ...collectQueryObjects(heldBlobs), nothing, schemaRoot];
      const refusal = "rows of Nothing hold no field, so they tell only whether there are any";
      await expect(declaredBy(givenOfNothing, ...blobsRead)).rejects.toThrow(refusal);
      await expect(declaredBy(together, ...blobsRead)).rejects.toThrow(refusal);
    });

    it("are refused where the rows they read are", async () => {
      const ofNoField = writtenAs(light, { rows: linkTo(parcels), field: "nope", value: toTwo });
      const within = writtenAs(parcels.rowsWithin("at", 0, 9), {
        rows: linkOfBlob(ofNoField),
        field: "at",
        start: 0,
        end: 9,
      });
      await expect(declaredBy(within, ofNoField, ...collectQueryObjects(parcels), two)).rejects.toThrow(
        "a row of Parcel has no field nope",
      );
    });
  });
});

describe("the rows that rows link to under a field", () => {
  it("are those on that side of a join, also of joined rows that were compared, and the types say they are blobs", () => {
    const light = parcels.rowsWhere("weight", 2);
    const joinedRows = light.rowsJoinedAt("to", parcels);
    const compared = joinedRows.rowsWhere("right", parcel.link).rowsWhere("left", parcel.link);
    expect(joinedRows.query.collectionLinkedAt("right")).toBe(parcels);
    const linked = compared.query.collectionLinkedAt("left");
    expect(linked).toBe(light);
    expectTypeOf(linked).toEqualTypeOf<Blobs | undefined>();
    // @ts-expect-error the rows on a side are told to be blobs, whatever the rows joined are.
    expect(linked?.rowSchema).toBe(parcel);
  });

  it("are those on that side of rows joined where fields hold the same, of either kind, also of joined rows that were compared", () => {
    const joined = receipts.rowsJoinedWhere(parcels, (sides) => [sides.same("at", "at")]);
    const atOne = parcels.rowsWhere("at", 1);
    const leftJoined = receipts.rowsLeftJoinedWhere(atOne, (sides) => [sides.same("at", "at")]);
    expect(joined.query.collectionLinkedAt("left")).toBe(receipts);
    expect(joined.rowsWhere("left", parcel.link).query.collectionLinkedAt("right")).toBe(parcels);
    expect(leftJoined.query.collectionLinkedAt("left")).toBe(receipts);
    expect(leftJoined.query.collectionLinkedAt("right")).toBe(atOne);
    expect(joined.query.collectionLinkedAt("at")).toBeUndefined();
  });

  it("are those put in order, under the link of an ordered row, also of ordered rows that were compared", () => {
    const ordered = parcels.orderedBy(ascending("at"));
    expect(ordered.query.collectionLinkedAt("row")).toBe(parcels);
    expect(ordered.rowsWithin("index", 0, 9).rowsWhere("index", 1).query.collectionLinkedAt("row")).toBe(parcels);
    expect(ordered.query.collectionLinkedAt("index")).toBeUndefined();
  });

  it("are the rows read under a field that took their link, and those the rows read link to under a field it took", () => {
    const pointer = schema("Pointer", { to: link() });
    const taken = parcels.rowsTaking(takenParcel, (taking) => [taking.field("to", "to"), taking.link("parcel")]);
    expect(taken.query.collectionLinkedAt("parcel")).toBe(parcels);
    expect(taken.query.collectionLinkedAt("to")).toBeUndefined();
    const copied = parcels.orderedBy(ascending("at")).rowsTaking(pointer, (taking) => [taking.field("to", "row")]);
    expect(copied.rowsWhere("to", parcel.link).query.collectionLinkedAt("to")).toBe(parcels);
    const ofRight = receiptsOfParcels.rowsTaking(pointer, (taking) => [taking.fieldAt("to", "right", "to")]);
    expect(ofRight.query.collectionLinkedAt("to")).toBeUndefined();
  });

  it("are, of rows put together, those each of them links to put together, where these are of one schema", () => {
    const light = parcels.rowsWhere("weight", 2);
    const ordered = parcels.orderedBy(ascending("at")).union(light.orderedBy(ascending("at")));
    expect(ordered.query.collectionLinkedAt("row")).toEqual(parcels.union(light));
    const joinedRows = receiptsOfParcels.union(otherReceiptsOfParcels);
    expect(joinedRows.query.collectionLinkedAt("right")).toEqual(parcels.union(parcels));
    expect(joinedRows.query.collectionLinkedAt("left")).toBeUndefined();
  });

  it("are none where the query tells no rows there", () => {
    expect(parcels.query.collectionLinkedAt("to")).toBeUndefined();
    expect(receipts.query.collectionLinkedAt("parcel")).toBeUndefined();
    expect(destinations.query.collectionLinkedAt("to")).toBeUndefined();
    expect(receipts.rowsJoinedAtLinksOf("parcel").query.collectionLinkedAt("right")).toBeUndefined();
    expect(heldBlobs.query.collectionLinkedAt("link")).toBeUndefined();
    expect(parcels.blobsLinkedAt("to").query.collectionLinkedAt("link")).toBeUndefined();
  });
});

describe("the collections that give the rows linked to under a field", () => {
  const links = destinations.linkRows();
  const orderedLinks = links.orderedBy(ascending("link"));
  const givingAt = ({ query }: RowsOfAnyFields, field: string) =>
    query.collectionsGivingRowsLinkedAt(field).map((rows) => rows.query.object.link);
  const linksOf = (...collections: readonly RowsOfAnyFields[]) => collections.map(({ query }) => query.object.link);

  it("are the rows that a link row is given of, also where those are told as objects", () => {
    expect(givingAt(links, "link")).toEqual(linksOf(destinations));
    expect(givingAt(destinations.objects().linkRows(), "link")).toEqual(linksOf(destinations));
  });

  it("are none for the link rows of `heldBlobs`, a row that the store holds and a row of `committedBlobs`", () => {
    expect(givingAt(heldBlobs.linkRows(), "link")).toEqual([]);
    expect(givingAt(parcels, "to")).toEqual([]);
    expect(givingAt(committedBlobs, "blob")).toEqual([]);
  });

  it("are, of rows that are those of others, the ones that give what those link to", () => {
    const here = encodeObject(destination, { to: Reference.fromBlob(schemaRoot) });
    expect(givingAt(links.rowsWhere("link", here.link), "link")).toEqual(linksOf(destinations));
    expect(givingAt(links.rowsOf(links.rowSchema), "link")).toEqual(linksOf(destinations));
    expect(givingAt(orderedLinks.collectionLinkedAt("row"), "link")).toEqual(linksOf(destinations));
    expect(givingAt(orderedLinks.collectionLinkedAt("row").rowsWhere("link", here.link), "link")).toEqual(
      linksOf(destinations),
    );
    expect(givingAt(links.union(links.rowsOf(links.rowSchema)), "link")).toEqual(linksOf(destinations));
    const kept = destinations.rowsWhere("to", schemaRoot.link);
    expect(givingAt(links.union(kept.linkRows()), "link").toSorted()).toEqual(linksOf(destinations, kept).toSorted());
  });

  it("are, of rows that take fields, the rows read under their link, and those that give what a field taken links to", () => {
    const pointer = schema("Pointer", { to: link(), row: link() });
    const taken = orderedLinks.rowsTaking(pointer, (taking) => [
      taking.fieldAt("to", "row", "link"),
      taking.link("row"),
    ]);
    expect(givingAt(taken, "to")).toEqual(linksOf(destinations));
    expect(givingAt(taken, "row")).toEqual(linksOf(orderedLinks));
    const copied = orderedLinks.rowsTaking(schema("Copy", { to: link() }), (taking) => [taking.field("to", "row")]);
    expect(givingAt(copied, "to")).toEqual(linksOf(links));
    expect(givingAt(copied, "index")).toEqual([]);
  });

  it("are the rows on each side of a join, the rows put in order and the rows unnested", () => {
    const joined = links.rowsLeftJoinedWhere(receipts.linkRows(), (sides) => [sides.same("link", "link")]);
    expect(givingAt(joined, "left")).toEqual(linksOf(links));
    expect(givingAt(joined, "right")).toEqual(linksOf(receipts.linkRows()));
    expect(givingAt(links.rowsJoinedAt("link", heldBlobs), "right")).toEqual([]);
    expect(givingAt(orderedLinks, "row")).toEqual(linksOf(links));
    expect(givingAt(orderedLinks, "index")).toEqual([]);
    const routes = heldBlobs.rowsOf(schema("Route", { stops: array(link()) }));
    expect(givingAt(routes.rowsUnnestedAt("stops"), "row")).toEqual(linksOf(routes));
    expect(givingAt(routes.rowsUnnestedAt("stops"), "item")).toEqual([]);
  });

  it("are, of what is reached of a row linked to, those that give what it links to, or all that give a row in its closure", () => {
    const linksOfLinks = links.linkRows();
    expect(givingAt(linksOfLinks.rowsJoinedAtLinksOf("link"), "right")).toEqual(linksOf(destinations));
    expect(givingAt(linksOfLinks.rowsJoinedAtClosureOf("link"), "right").toSorted()).toEqual(
      linksOf(links, destinations).toSorted(),
    );
    expect(givingAt(linksOfLinks.rowsJoinedAtLinksOf("link"), "left")).toEqual(linksOf(linksOfLinks));
    const destinationOfObject = new NamedFunction(crypto.randomUUID(), "destinations", destination, () => []);
    expect(givingAt(linksOfLinks.rowsOfFunction(destinationOfObject), "to").toSorted()).toEqual(
      linksOf(linksOfLinks, links, destinations).toSorted(),
    );
    expect(givingAt(heldBlobs.rowsOfFunction(destinationOfObject), "to")).toEqual([]);
  });

  it("are, of a held object, the rows that give the object it is of", () => {
    expect(givingAt(links.objectRows(), "object")).toEqual(linksOf(links));
    expect(givingAt(links.objectRows(), "schema")).toEqual([]);
    expect(givingAt(heldObjects.objectRows(), "object")).toEqual([]);
  });

  it("are, of rows given of each group that link to rows of the group, the rows of every group", () => {
    const grouping = destinations.groupedBy("to");
    const [rowsOfGroups] = grouping
      .rowsOfEachGroup((group) => group.linkRows())
      .query.collectionsGivingRowsLinkedAt("link");
    assert.exists(rowsOfGroups);
    assert(rowsOfGroups.query.of === "rowsOfEachGroup");
    expect(rowsOfGroups.query.groupsRead).toEqual([]);
    expect(rowsOfGroups.query.membersGiven.query.of).toBe("rowsOfGroup");
    expect(rowsOfGroups.rowSchema).toBe(destination);
    const kept = grouping.rowsOfEachGroup((group) => group.rowsJoinedAt("to", links));
    expect(givingAt(kept, "right")).toEqual(linksOf(links));
  });
});
