import { decodeSchema, type EncodedObject, encodeObject, LinkValue, type Schema } from "@estoc/object";
import { any, array, bytes, type DataOf, integer, link, optional, schema, set, string } from "@estoc/schema";
import { describe, expect, expectTypeOf, it } from "vitest";
import {
  ascending,
  descending,
  type EntryData,
  entrySchema,
  heldBlobs,
  type ItemData,
  itemSchema,
  type JoinedSides,
  type LeftJoinedEntryData,
  type LinkData,
  leftJoinedEntrySchema,
  linkSchema,
  linksAt,
  NamedFunction,
  type OrderedRowData,
  orderedRowSchema,
  orderingOf,
  type Rows,
  type RowsExpression,
  type RowsGiven,
  rowsInIndexOrder,
  rowsJoinedAt,
  rowsJoinedWhere,
  rowsLeftJoinedWhere,
  rowsLinkedAt,
  rowsOfSchema,
  rowsOrderedAs,
  rowsOrderedBy,
  rowsUnion,
  rowsWhere,
  rowsWithin,
  type TakenField,
  type TakenFields,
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

type Parcel = EncodedObject<DataOf<typeof parcel>>;

const takenParcel = schema("Taken Parcel", { to: link(), parcel: link() });

const destination = schema("Destination", { to: link() });
const destinations = parcels.rowsTaking(destination, (taking) => [taking.field("to", "to")]);

const linkedDestination = schema("Linked Destination", {
  destination: link<EncodedObject<DataOf<typeof destination>>>(),
});

const receipt = schema("Receipt", { parcel: link<Parcel>(), at: integer() });
const receipts = heldBlobs.rowsOf(receipt);
const parcelOfReceipt = schema("Parcel Of Receipt", { parcel: link<Parcel>() });
const receiptsOfParcels = receipts.rowsJoinedAt("parcel", parcels);
const otherReceiptsOfParcels = heldBlobs
  .rowsOf(schema("Other Receipt", { parcel: link<Parcel>(), at: integer() }))
  .rowsJoinedAt("parcel", parcels);
const moment = schema("Moment", { at: integer() });

describe("rows taken of others", () => {
  it("are of the schema they are told what to take for", () => {
    expect(destinations.rowSchema).toBe(destination);
    expectTypeOf(destinations).toEqualTypeOf<Rows<DataOf<typeof destination>>>();
  });

  it("take the link of the rows read only for a field that links to such an object, where the types are checked", () => {
    // @ts-expect-error the link of a receipt is no link to a parcel.
    heldBlobs.rowsOf(receipt).rowsTaking(parcelOfReceipt, (taking) => [taking.link("parcel")]);
  });

  it("are told what they take by a function written for other rows where each field it tells fits these, where the types are checked", () => {
    const linkingToParcels = (taking: TakenFields<DataOf<typeof parcel>, DataOf<typeof parcelOfReceipt>>) =>
      [taking.link("parcel")] as const;
    parcels.rowsWhere("at", 1).rowsTaking(parcelOfReceipt, linkingToParcels);
    // @ts-expect-error the link of a receipt is no link to a parcel.
    heldBlobs.rowsOf(receipt).rowsTaking(parcelOfReceipt, linkingToParcels);
    const takingTo = (taking: TakenFields<DataOf<typeof destination>, DataOf<typeof destination>>) =>
      [taking.field("to", "to")] as const;
    expect(parcels.rowsTaking(destination, takingTo).rowSchema).toBe(destination);
  });

  it("are refused a field told by a method of other rows or kept from a list told for them, where the types are checked", () => {
    const linked = (link: TakenFields<DataOf<typeof parcel>, DataOf<typeof parcelOfReceipt>>["link"]) => link("parcel");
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
    const takingTo = (rowSchema: Schema<{ readonly to: LinkValue<unknown> }>) =>
      parcels.rowsTaking(rowSchema, (taking) => [taking.field("to", "to")]);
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
    expect(parcels.rowsTaking(weighed, (taking) => [taking.field("weight", "weight")]).expression).toMatchObject({
      taken: [["weight", { take: "field", name: "weight" }]],
    });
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
      linkingAt("parcel").rowsTaking(parcelOfReceipt, (taking) => [taking.field("parcel", "parcel")]).expression,
    ).toMatchObject({
      taken: [["parcel", { take: "field", name: "parcel" }]],
    });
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
    expect(counts.rowsTaking(moment, (taking) => [taking.field("at", "second")]).expression).toMatchObject({
      taken: [["at", { take: "field", name: "second" }]],
    });
    expect(counts.rowsWithin("first", 0, 9).expression).toMatchObject({ of: "rowsWithin", field: "first" });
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

  it("are not declared with a field told twice what it takes", () => {
    expect(() =>
      parcels.rowsTaking(takenParcel, (taking) => [
        taking.field("to", "to"),
        taking.field("to", "to"),
        taking.link("parcel"),
      ]),
    ).toThrow("the field to of Taken Parcel is told twice what it takes");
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
    const linkingToDestinations = (rows: Rows<DataOf<typeof destination>>) =>
      rows.rowsTaking(linkedDestination, (taking) => [taking.link("destination")]);
    expect(linkingToDestinations(heldBlobs.rowsOf(destination)).rowSchema).toBe(linkedDestination);
    expect(linkingToDestinations(destinations).rowSchema).toBe(linkedDestination);
  });

  it("take a field of the row on either side of an entry, also of entries that were compared", () => {
    const received = schema("Received", { at: integer(), note: string(), receipt: link() });
    const receivedOf = (entries: typeof receiptsOfParcels) =>
      entries.rowsTaking(received, (taking) => [
        taking.fieldAt("at", "left", "at"),
        taking.fieldAt("note", "right", "note"),
        taking.field("receipt", "left"),
      ]);
    expect(receivedOf(receiptsOfParcels).rowSchema).toBe(received);
    const ofCompared = receivedOf(receiptsOfParcels.rowsWhere("right", new LinkValue(parcel.link)));
    expect(ofCompared.expression).toMatchObject({
      taken: [
        ["at", { take: "fieldAt", link: "left", name: "at" }],
        ["note", { take: "fieldAt", link: "right", name: "note" }],
        ["receipt", { take: "field", name: "left" }],
      ],
    });
  });

  it("take no field of what a link leads to where the rows read say of no link what it leads to, which the types refuse as well", () => {
    // @ts-expect-error a parcel says of no link what it leads to.
    expect(() => parcels.rowsTaking(moment, (taking) => [taking.fieldAt("at", "to", "at")])).toThrow(
      "nothing tells which rows a row of Parcel links to there",
    );
  });

  it("take no field of what a link leads to where the types say what it leads to and the expression tells no rows there", () => {
    const refusal = "nothing tells which rows a row of";
    expect(() => receipts.rowsTaking(moment, (taking) => [taking.fieldAt("at", "parcel", "at")])).toThrow(
      `${refusal} Receipt links to there`,
    );
    const united = receiptsOfParcels.union(otherReceiptsOfParcels);
    expect(() => united.rowsTaking(moment, (taking) => [taking.fieldAt("at", "left", "at")])).toThrow(
      `${refusal} Entry links to there`,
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
  const destinationOfBlob = new NamedFunction(crypto.randomUUID(), "destinations", destination, () => []);

  it("are of the schema that the function gives rows of, which the types say", () => {
    const given = heldBlobs.rowsOfFunction(destinationOfBlob);
    expect(given.rowSchema).toBe(destination);
    expectTypeOf(given).toEqualTypeOf<Rows<DataOf<typeof destination>>>();
  });

  it("are told by the name of the function, and the expression holds nothing else of it", () => {
    const destinationLinks = parcels.linksAt("to");
    expect(destinationLinks.rowsOfFunction(destinationOfBlob).expression).toEqual({
      of: "rowsOfFunction",
      links: destinationLinks.expression,
      name: destinationOfBlob.name,
      rowSchema: destination,
    });
  });

  it("are not given by a function of a schema with no fields", () => {
    expect(() => new NamedFunction(crypto.randomUUID(), "nothing", schema("Nothing", {}), () => [{}])).toThrow(
      "rows of Nothing hold no field, so they tell only whether there are any",
    );
  });

  it("are rows as those of a schema are: compared, taken of, joined and put together, which the types take", () => {
    const given = heldBlobs.rowsOfFunction(destinationOfBlob);
    expectTypeOf(given.rowsWhere("to", new LinkValue(parcel.link)).union(destinations)).toEqualTypeOf(destinations);
    expectTypeOf(given.rowsJoinedAt("to", parcels)).toEqualTypeOf<
      Rows<EntryData<DataOf<typeof destination>, Parcel>>
    >();
    expect(given.rowsTaking(destination, (taking) => [taking.field("to", "to")]).rowSchema).toBe(destination);
  });
});

describe("rows joined at a link to others", () => {
  it("are entries, which the types say link to a row of each side", () => {
    expect(receiptsOfParcels.rowSchema).toBe(entrySchema);
    expectTypeOf(receiptsOfParcels).toEqualTypeOf<Rows<EntryData<DataOf<typeof receipt>, Parcel>>>();
    expect(receiptsOfParcels.expression).toMatchObject({ of: "rowsJoinedAt", field: "parcel" });
  });

  it("are entries as well where they reach the links or the closure of what the rows link to, and the types say of the right of those that it links to anything", () => {
    const [ofLinks, ofClosure] = [receipts.rowsJoinedAtLinksOf("parcel"), receipts.rowsJoinedAtClosureOf("parcel")];
    expect([ofLinks.rowSchema, ofClosure.rowSchema]).toEqual([entrySchema, entrySchema]);
    expectTypeOf(ofLinks).toEqualTypeOf<Rows<EntryData<DataOf<typeof receipt>, unknown>>>();
    expectTypeOf(ofClosure).toEqualTypeOf(ofLinks);
    expect(ofLinks.expression).toMatchObject({ of: "rowsReached", field: "parcel", reach: "links" });
    expect(ofClosure.expression).toMatchObject({ of: "rowsReached", field: "parcel", reach: "closure" });
  });

  it("give no field of what they reach to rows taken of them, which the types refuse as well", () => {
    const ofClosure = receipts.rowsJoinedAtClosureOf("parcel");
    // @ts-expect-error the right of an entry is told to link to anything.
    expect(() => ofClosure.rowsTaking(moment, (taking) => [taking.fieldAt("at", "right", "at")])).toThrow(
      "nothing tells which rows a row of Entry links to there",
    );
    expect(ofClosure.rowsTaking(moment, (taking) => [taking.fieldAt("at", "left", "at")]).rowSchema).toBe(moment);
  });

  it("are not declared where they reach from a field that may hold no link, which the types refuse as well", () => {
    // @ts-expect-error a parcel holds an integer under `at`.
    expect(() => parcels.rowsJoinedAtLinksOf("at")).toThrow("a row of Parcel may hold no link under at");
    // @ts-expect-error a parcel may leave out `from`.
    expect(() => parcels.rowsJoinedAtClosureOf("from")).toThrow("a row of Parcel may hold no link under from");
  });

  it("are entries as those of any rows joined are, and the types tell those of two joins apart where the rows on a side are of types that do not fit each other", () => {
    const parcelsOfThemselves = parcels.rowsJoinedAt("to", parcels);
    // @ts-expect-error the entries link to rows of other types.
    expect(receiptsOfParcels.union(parcelsOfThemselves).rowSchema).toBe(entrySchema);
  });

  it("are not declared at a field that may hold no link, which the types refuse as well", () => {
    // @ts-expect-error a parcel holds an integer under `at`.
    expect(() => parcels.rowsJoinedAt("at", parcels)).toThrow("a row of Parcel may hold no link under at");
    // @ts-expect-error a parcel may leave out `from`.
    expect(() => parcels.rowsJoinedAt("from", parcels)).toThrow("a row of Parcel may hold no link under from");
    // @ts-expect-error a parcel has no field `sender`.
    expect(() => parcels.rowsJoinedAt("sender", parcels)).toThrow("a row of Parcel may hold no link under sender");
  });

  it("are declared of expressions of different kinds, which the types take", () => {
    const held = rowsOfSchema(heldBlobs.expression, parcel);
    const light = rowsWhere(held, "weight", 2);
    const joined = rowsJoinedAt(light, "to", held);
    expectTypeOf(joined.left).toEqualTypeOf<typeof light>();
    expectTypeOf(joined.right).toEqualTypeOf<typeof held>();
    expect([joined.left, joined.right]).toEqual([light, held]);
  });
});

describe("rows joined where fields hold the same", () => {
  const receiptsAtOnce = receipts.rowsJoinedWhere(parcels, (sides) => [sides.same("at", "at")]);

  it("are entries, which the types say link to a row of each side", () => {
    expect(receiptsAtOnce.rowSchema).toBe(entrySchema);
    expectTypeOf(receiptsAtOnce).toEqualTypeOf<Rows<EntryData<DataOf<typeof receipt>, Parcel>>>();
    expect(receiptsAtOnce.expression).toEqual({
      of: "rowsJoinedWhere",
      rowSchema: entrySchema,
      left: receipts.expression,
      right: parcels.expression,
      same: [["at", "at"]],
    });
  });

  it("hold each two fields told, in the order they were told in", () => {
    const sentBack = parcels.rowsJoinedWhere(parcels, (sides) => [
      sides.same("to", "from"),
      sides.same("at", "weight"),
      sides.same("note", "note"),
    ]);
    expect(sentBack.expression).toMatchObject({
      same: [
        ["to", "from"],
        ["at", "weight"],
        ["note", "note"],
      ],
    });
  });

  it("are told the fields that hold the same by a function for the sides it was written for alone, where the types are checked", () => {
    const atOnce = (sides: JoinedSides<DataOf<typeof receipt>, DataOf<typeof parcel>>) =>
      [sides.same("at", "at")] as const;
    receipts.rowsWhere("at", 1).rowsJoinedWhere(parcels, atOnce);
    // @ts-expect-error parcels are joined with parcels, and no receipts with them.
    parcels.rowsJoinedWhere(parcels, atOnce);
  });

  it("are not declared where no two fields are told to hold the same, which the types refuse", () => {
    // @ts-expect-error no two fields are told to hold the same.
    expect(() => receipts.rowsJoinedWhere(parcels, () => [])).toThrow();
  });

  it("are not declared by two fields that hold different types, which the types refuse as well", () => {
    const refusal =
      "and rows are joined where both hold a link, a string, an integer, a boolean or a value of any type";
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
    expect(byOptional.rowSchema).toBe(entrySchema);
    expect(receipts.rowsJoinedWhere(parcels, (sides) => [sides.same("parcel", "to")]).rowSchema).toBe(entrySchema);
  });

  it("are joined by a field that holds a value of any type with another such field alone, which the types refuse as well", () => {
    const tagged = schema("Tagged", { tag: any(), at: integer() });
    const allTagged = heldBlobs.rowsOf(tagged);
    expect(allTagged.rowsJoinedWhere(allTagged, (sides) => [sides.same("tag", "tag")]).rowSchema).toBe(entrySchema);
    // @ts-expect-error a value of any type is compared with one of any type alone.
    expect(() => allTagged.rowsJoinedWhere(allTagged, (sides) => [sides.same("tag", "at")])).toThrow(
      "a row of Tagged holds any under tag and one of Tagged holds integer under at",
    );
  });

  it("give a field of the row on either side to rows taken of them, as other entries do", () => {
    const taken = receiptsAtOnce.rowsTaking(moment, (taking) => [taking.fieldAt("at", "right", "at")]);
    expect(taken.rowSchema).toBe(moment);
    // @ts-expect-error a parcel may leave out its weight.
    expect(() => receiptsAtOnce.rowsTaking(moment, (taking) => [taking.fieldAt("at", "right", "weight")])).toThrow(
      "the field at of Moment takes the field weight, which a row of Parcel may leave out",
    );
  });

  it("are declared of expressions of different kinds, which the types take", () => {
    const held = rowsOfSchema(heldBlobs.expression, parcel);
    const light = rowsWhere(held, "weight", 2);
    const joined = rowsJoinedWhere(light, held, [["at", "at"]]);
    expectTypeOf(joined.left).toEqualTypeOf<typeof light>();
    expectTypeOf(joined.right).toEqualTypeOf<typeof held>();
    expect([joined.left, joined.right]).toEqual([light, held]);
  });
});

describe("rows left joined where fields hold the same", () => {
  const receiptsWithParcels = receipts.rowsLeftJoinedWhere(parcels, (sides) => [sides.same("at", "at")]);

  it("are entries of a schema of their own, which the types say may leave out the link of the row on the right", () => {
    expect(receiptsWithParcels.rowSchema).toBe(leftJoinedEntrySchema);
    expect(leftJoinedEntrySchema.link).not.toBe(entrySchema.link);
    expectTypeOf(receiptsWithParcels).toEqualTypeOf<Rows<LeftJoinedEntryData<DataOf<typeof receipt>, Parcel>>>();
    expect(receiptsWithParcels.expression).toEqual({
      of: "rowsLeftJoinedWhere",
      rowSchema: leftJoinedEntrySchema,
      left: receipts.expression,
      right: parcels.expression,
      same: [["at", "at"]],
    });
  });

  it("are not declared where no two fields are told to hold the same, and are refused as the other entries are", () => {
    // @ts-expect-error no two fields are told to hold the same.
    expect(() => receipts.rowsLeftJoinedWhere(parcels, () => [])).toThrow();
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
    // @ts-expect-error an entry may leave out the link of the row on the right.
    expect(() => receiptsWithParcels.rowsTaking(moment, (taking) => [taking.fieldAt("at", "right", "at")])).toThrow(
      "the field at of Moment takes a field of what right links to, which a row of Left Joined Entry may leave out",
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
    // @ts-expect-error an entry may leave out the link of the row on the right.
    expect(() => receiptsWithParcels.rowsTaking(paired, (taking) => [taking.field("receipt", "right")])).toThrow(
      "the field receipt of Paired takes the field right, which a row of Left Joined Entry may leave out",
    );
  });

  it("hold on the right no link that members are read at or rows are joined at, which the types refuse as well", () => {
    const refusal = "a row of Left Joined Entry may hold no link under right";
    // @ts-expect-error an entry may leave out the link of the row on the right.
    expect(() => receiptsWithParcels.linksAt("right")).toThrow(refusal);
    // @ts-expect-error an entry may leave out the link of the row on the right.
    expect(() => receiptsWithParcels.rowsJoinedAt("right", parcels)).toThrow(refusal);
    expect(receiptsWithParcels.linksAt("left").rowsOf(receipt).rowSchema).toBe(receipt);
  });

  it("are declared of expressions of different kinds, which the types take", () => {
    const held = rowsOfSchema(heldBlobs.expression, parcel);
    const light = rowsWhere(held, "weight", 2);
    const joined = rowsLeftJoinedWhere(light, held, [["at", "at"]]);
    expectTypeOf(joined.left).toEqualTypeOf<typeof light>();
    expectTypeOf(joined.right).toEqualTypeOf<typeof held>();
    expect([joined.left, joined.right]).toEqual([light, held]);
  });
});

describe("rows where a field holds a value", () => {
  it("are of the schema of the rows compared", () => {
    expect(parcels.rowsWhere("at", 1).rowSchema).toBe(parcel);
    expectTypeOf(parcels.rowsWhere("at", 1)).toEqualTypeOf<Rows<DataOf<typeof parcel>>>();
    expectTypeOf(destinations.rowsWhere("to", new LinkValue(parcel.link))).toEqualTypeOf<
      Rows<DataOf<typeof destination>>
    >();
  });

  it("are not declared with a field that the rows compared have not, which the types refuse as well", () => {
    // @ts-expect-error a parcel has no field `sender`.
    expect(() => parcels.rowsWhere("sender", 1)).toThrow("a row of Parcel has no field sender");
  });

  it("are not declared with a field that holds what is not compared, which the types refuse as well", () => {
    // @ts-expect-error an array is not compared.
    expect(() => parcels.rowsWhere("stops", [])).toThrow(
      "a row of Parcel holds array of string under stops, and what is compared is a link, a string, an integer or a boolean",
    );
  });

  it("are not declared with a value of another type than the field holds, which the types refuse as well", () => {
    // @ts-expect-error an integer is not the string that the rows hold.
    expect(() => parcels.rowsWhere("note", 2)).toThrow("a row of Parcel holds string under note, and the value given");
  });

  it("are not declared with a number that no object holds, also under a field that holds a value of any type", () => {
    const tagged = heldBlobs.rowsOf(schema("Tagged", { tag: any() }));
    const refusal = "the value given is a number that no object holds";
    for (const value of [1.5, 2 ** 53, -(2 ** 53), Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => parcels.rowsWhere("at", value)).toThrow(`a row of Parcel holds integer under at, and ${refusal}`);
      expect(() => tagged.rowsWhere("tag", value)).toThrow(`a row of Tagged holds any under tag, and ${refusal}`);
    }
  });

  it("are not declared with a string that holds a lone surrogate", () => {
    expect(() => parcels.rowsWhere("note", "\u{1F600}".slice(0, 1))).toThrow("holds a lone surrogate");
  });
});

describe("rows within a range of a field", () => {
  it("are of the schema of the rows compared", () => {
    expect(parcels.rowsWithin("at", 0, 9).rowSchema).toBe(parcel);
    expectTypeOf(parcels.rowsWithin("at", 0, 9)).toEqualTypeOf<Rows<DataOf<typeof parcel>>>();
    expect(parcels.rowsWithin("at", 9, 0).expression).toMatchObject({
      of: "rowsWithin",
      field: "at",
      start: 9,
      end: 0,
    });
  });

  it("are not declared with a field that may hold no integer, which the types refuse as well", () => {
    // @ts-expect-error a parcel holds a string under `note`.
    expect(() => parcels.rowsWithin("note", 0, 9)).toThrow("a row of Parcel may hold no integer under note");
    // @ts-expect-error a parcel may leave `weight` out.
    expect(() => parcels.rowsWithin("weight", 0, 9)).toThrow("a row of Parcel may hold no integer under weight");
    // @ts-expect-error a parcel has no field `sender`.
    expect(() => parcels.rowsWithin("sender", 0, 9)).toThrow("a row of Parcel has no field sender");
    const tagged = heldBlobs.rowsOf(schema("Tagged", { tag: any() }));
    // @ts-expect-error a value of any type may be no integer.
    expect(() => tagged.rowsWithin("tag", 0, 9)).toThrow("a row of Tagged may hold no integer under tag");
  });

  it("are not declared from or to a number that no object holds", () => {
    for (const bound of [1.5, 2 ** 53, -(2 ** 53), Number.NaN, Number.POSITIVE_INFINITY]) {
      const refusal = `a range is from one integer to another, and ${bound} is none an object holds`;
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
    tag: any(),
    label: optional(any()),
  });
  const legs = heldBlobs.rowsOf(leg);

  it("are of the schema of the rows compared, and hold the field and its bound as they were told", () => {
    const delivered = legs.rowsAtMost("received", "sent");
    expect(delivered.rowSchema).toBe(leg);
    expectTypeOf(delivered).toEqualTypeOf<Rows<DataOf<typeof leg>>>();
    expect(delivered.expression).toEqual({
      of: "rowsAtMost",
      rows: legs.expression,
      rowSchema: leg,
      field: "received",
      boundField: "sent",
    });
  });

  it("are declared by fields that may be left out, by links whatever each is said to lead to, also in an array or a set, and by fields of any type", () => {
    expect(legs.rowsAtMost("sent", "received").expression).toMatchObject({ field: "sent", boundField: "received" });
    expect(legs.rowsAtMost("from", "to").expression).toMatchObject({ field: "from", boundField: "to" });
    expect(legs.rowsAtMost("stops", "marks").expression).toMatchObject({ field: "stops", boundField: "marks" });
    expect(legs.rowsAtMost("parcels", "scans").expression).toMatchObject({ field: "parcels", boundField: "scans" });
    expect(legs.rowsAtMost("checks", "seals").expression).toMatchObject({ field: "checks", boundField: "seals" });
    expect(legs.rowsAtMost("label", "tag").expression).toMatchObject({ field: "label", boundField: "tag" });
  });

  it("are not declared by two fields that hold different types, which the types refuse as well", () => {
    const refusal = "and a field is compared with one that holds the same type";
    // @ts-expect-error a leg holds an integer under `sent` and a link under `from`.
    expect(() => legs.rowsAtMost("sent", "from")).toThrow(
      `a row of Leg holds integer under sent and link under from, ${refusal}`,
    );
    // @ts-expect-error a value of any type may be no integer.
    expect(() => legs.rowsAtMost("tag", "sent")).toThrow(
      `a row of Leg holds any under tag and integer under sent, ${refusal}`,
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
    expect(rowsLinkedAt(compared.expression, "row")).toBe(parcels.expression);
    expect(orderingOf(compared.expression)).toBe(ordered.expression);
    expect(compared.rowsTaking(moment, (taking) => [taking.fieldAt("at", "row", "at")]).rowSchema).toBe(moment);
  });
});

describe("rows that lack a value under a field", () => {
  it("are of the schema of the rows compared", () => {
    const weightless = parcels.rowsLacking("weight");
    expect(weightless.rowSchema).toBe(parcel);
    expectTypeOf(weightless).toEqualTypeOf<Rows<DataOf<typeof parcel>>>();
    expect(weightless.expression).toEqual({
      of: "rowsLacking",
      rows: parcels.expression,
      rowSchema: parcel,
      field: "weight",
    });
  });

  it("are not declared by a field that each row holds, which the types refuse as well", () => {
    // @ts-expect-error a parcel holds `at` in each row.
    expect(() => parcels.rowsLacking("at")).toThrow("each row of Parcel holds a value under at, so none lacks one");
    const tagged = heldBlobs.rowsOf(schema("Tagged", { tag: any() }));
    // @ts-expect-error a tagged row holds `tag` in each row, whatever type it holds there.
    expect(() => tagged.rowsLacking("tag")).toThrow("each row of Tagged holds a value under tag, so none lacks one");
    // @ts-expect-error a parcel has no field `sender`.
    expect(() => parcels.rowsLacking("sender")).toThrow("a row of Parcel has no field sender");
  });

  it("are declared of entries of rows left joined by the link of the row on the right, and give the rows on the left", () => {
    const leftJoined = receipts.rowsLeftJoinedWhere(parcels, (sides) => [sides.same("at", "at")]);
    const unmatched = leftJoined.rowsLacking("right");
    expect(unmatched.expression).toMatchObject({ of: "rowsLacking", field: "right" });
    expect(rowsLinkedAt(unmatched.expression, "left")).toBe(receipts.expression);
    // @ts-expect-error each entry holds the link of the row on the left.
    expect(() => leftJoined.rowsLacking("left")).toThrow("each row of Left Joined Entry holds a value under left");
  });
});

describe("rows put in order", () => {
  it("are ordered rows, which the types say link to the rows put in order", () => {
    const ordered = parcels.orderedBy(ascending("weight"), ascending("at"));
    expect(ordered.rowSchema).toBe(orderedRowSchema);
    expectTypeOf(ordered).toEqualTypeOf<Rows<OrderedRowData<DataOf<typeof parcel>>>>();
    expectTypeOf(parcels.orderedBy(descending("weight"), ascending("at"))).toEqualTypeOf(ordered);
    expect(ordered.expression).toMatchObject({ of: "rowsOrderedBy", rows: parcels.expression });
    expectTypeOf(destinations.orderedBy()).toEqualTypeOf<Rows<OrderedRowData<DataOf<typeof destination>>>>();
  });

  it("hold the fields asked for alone, each in the direction asked for", () => {
    expect(parcels.orderedBy(descending("weight"), ascending("at")).expression).toMatchObject({
      by: [
        { field: "weight", direction: "descending" },
        { field: "at", direction: "ascending" },
      ],
    });
    expect(parcels.orderedBy().expression).toMatchObject({ by: [] });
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
    expectTypeOf(ordered.rowsWhere("row", new LinkValue(parcel.link))).toEqualTypeOf(ordered);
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
    expect(taken.expression).toMatchObject({
      of: "rowsTaking",
      taken: [
        ["index", { take: "field", name: "index" }],
        ["at", { take: "fieldAt", link: "row", name: "at" }],
      ] satisfies TakenField[],
    });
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

  it("are declared of expressions of different kinds, which the types take", () => {
    const held = rowsOfSchema(heldBlobs.expression, parcel);
    const light = rowsWhere(held, "weight", 2);
    const ordered = rowsOrderedBy(light, [ascending("at")]);
    expectTypeOf(ordered.rows).toEqualTypeOf(light);
    expectTypeOf(ordered.rowSchema).toEqualTypeOf<Schema<OrderedRowData<DataOf<typeof parcel>>>>();
    const within = rowsWithin(ordered, "index", 0, 9);
    expectTypeOf(within.rows).toEqualTypeOf(ordered);
    expectTypeOf(within.rowSchema).toEqualTypeOf(ordered.rowSchema);
  });
});

describe("the items of an array or a set of links", () => {
  const route = schema("Route", {
    name: string(),
    stops: array(link<Parcel>()),
    hubs: set(link()),
    tags: array(string()),
  });
  const routes = heldBlobs.rowsOf(route);
  const stopOfRoute = schema("Stop Of Route", { name: string(), stop: link<Parcel>() });

  it("are items, which the types say link to the rows they are of and to what the items of the field link to", () => {
    const stops = routes.itemsAt("stops");
    expect(stops.rowSchema).toBe(itemSchema);
    expectTypeOf(stops).toEqualTypeOf<Rows<ItemData<DataOf<typeof route>, Parcel>>>();
    expectTypeOf(routes.itemsAt("hubs")).toEqualTypeOf<Rows<ItemData<DataOf<typeof route>>>>();
    expect(stops.expression).toEqual({
      of: "rowsOfItemsAt",
      rows: routes.expression,
      rowSchema: itemSchema,
      field: "stops",
    });
  });

  it("are not declared of a field that holds no array or set of links, which the types refuse as well", () => {
    const refusal = "a row of Route may hold no array or set of links under";
    // @ts-expect-error a route holds strings under `tags`.
    expect(() => routes.itemsAt("tags")).toThrow(`${refusal} tags`);
    // @ts-expect-error a route holds a string under `name`.
    expect(() => routes.itemsAt("name")).toThrow(`${refusal} name`);
    // @ts-expect-error a parcel holds one link under `to`.
    expect(() => parcels.itemsAt("to")).toThrow("a row of Parcel may hold no array or set of links under to");
    // @ts-expect-error a route has no field `sender`.
    expect(() => routes.itemsAt("sender")).toThrow(`${refusal} sender`);
  });

  it("are not declared of a field that the types are told holds links where the schema says it holds other items", () => {
    const routesMistold = heldBlobs.rowsOf(decodeSchema<{ readonly tags: readonly LinkValue<unknown>[] }>(route.bytes));
    expect(() => routesMistold.itemsAt("tags")).toThrow("a row of Route may hold no array or set of links under tags");
  });

  it("give the fields of the row each is of to rows taken of them, also once they were compared, and tell no rows that the items link to", () => {
    const stops = routes.itemsAt("stops");
    const taken = stops
      .rowsWhere("index", 0)
      .rowsTaking(stopOfRoute, (taking) => [taking.fieldAt("name", "row", "name"), taking.field("stop", "item")]);
    expect(taken.expression).toMatchObject({
      of: "rowsTaking",
      taken: [
        ["name", { take: "fieldAt", link: "row", name: "name" }],
        ["stop", { take: "field", name: "item" }],
      ] satisfies TakenField[],
    });
    expect(rowsLinkedAt(stops.expression, "row")).toBe(routes.expression);
    expect(rowsLinkedAt(stops.expression, "item")).toBeUndefined();
    // @ts-expect-error a route has no field `sender`.
    expect(() => stops.rowsTaking(stopOfRoute, (taking) => [taking.fieldAt("name", "row", "sender")])).toThrow(
      "a row of Route has no field sender",
    );
  });
});

describe("rows of a schema that was read of its bytes", () => {
  const label = schema("Label", { label: string() });

  it("are taken of, kept within a range of, grouped by and linked at the fields that the types are told of the schema", () => {
    const receiptRead = decodeSchema<{ readonly parcel: LinkValue<unknown>; readonly at: number }>(receipt.bytes);
    const receiptsRead = heldBlobs.rowsOf(receiptRead);
    expect(receiptsRead.rowsTaking(moment, (taking) => [taking.field("at", "at")]).expression).toMatchObject({
      taken: [["at", { take: "field", name: "at" }]],
    });
    expect(receiptsRead.rowsWithin("at", 0, 9).expression).toMatchObject({ of: "rowsWithin", field: "at" });
    expect(receiptsRead.groupedBy("parcel").rowsOfEachGroup((group) => group).rowSchema).toBe(receiptRead);
    expect(receiptsRead.linksAt("parcel").rowsOf(parcel).rowSchema).toBe(parcel);
  });

  it("are not declared with a field that the types are told holds another type than the schema says", () => {
    const receiptsMistold = heldBlobs.rowsOf(
      decodeSchema<{ readonly parcel: number; readonly at: string }>(receipt.bytes),
    );
    expect(() => receiptsMistold.rowsTaking(label, (taking) => [taking.field("label", "at")])).toThrow(
      "the field label of Label holds string, and is given integer",
    );
    expect(() => receiptsMistold.rowsWithin("parcel", 0, 9)).toThrow(
      "a row of Receipt may hold no integer under parcel",
    );
  });

  it("are taken of, kept within a range of and grouped by no field where the types are told none, which the types alone refuse", () => {
    const receiptsUntold = heldBlobs.rowsOf(decodeSchema(receipt.bytes));
    // @ts-expect-error the types are told no field of the schema.
    expect(() => receiptsUntold.rowsTaking(moment, (taking) => [taking.field("at", "at")])).not.toThrow();
    // @ts-expect-error the types are told no field of the schema.
    expect(() => receiptsUntold.rowsWithin("at", 0, 9)).not.toThrow();
    // @ts-expect-error the types are told no field of the schema.
    expect(() => receiptsUntold.groupedBy("parcel").rowsOfEachGroup((group) => group)).not.toThrow();
  });
});

describe("the rows given of each group", () => {
  const firstByAt = (group: Rows<DataOf<typeof parcel>>) => group.orderedBy(ascending("at")).rowsWithin("index", 0, 1);
  const groupOf = ({ expression }: Rows<OrderedRowData<DataOf<typeof parcel>>>) =>
    expression.of === "rowsOfEachGroup" ? expression.group : undefined;

  it("are of the schema of what is given, which is told once, of rows of the schema grouped", () => {
    const groups: Rows<DataOf<typeof parcel>>[] = [];
    const firstOfEach = parcels.groupedBy("to").rowsOfEachGroup((group) => {
      groups.push(group);
      return firstByAt(group);
    });
    const [group] = groups;
    expect(groups).toHaveLength(1);
    expect(group?.expression).toEqual({ of: "rowsOfGroup", rows: parcels.expression, rowSchema: parcel, field: "to" });
    expect(firstOfEach.rowSchema).toBe(orderedRowSchema);
    expectTypeOf(firstOfEach).toEqualTypeOf<Rows<OrderedRowData<DataOf<typeof parcel>>>>();
    expect(firstOfEach.expression).toMatchObject({ of: "rowsOfEachGroup", rows: { of: "rowsWithin" } });
    expect(groupOf(firstOfEach)).toBe(group?.expression);
  });

  it("are told of rows of their own each time they are declared, also of one grouping", () => {
    const grouped = parcels.groupedBy("to");
    const [one, other] = [grouped.rowsOfEachGroup(firstByAt), grouped.rowsOfEachGroup(firstByAt)];
    expect(one.expression).toEqual(other.expression);
    expect(groupOf(one)).not.toBe(groupOf(other));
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
  const [first, second, third] = [1, 2, 3].map((at) => encodeObject(moment, { at }));
  const orderedRowOf = (index: number, { link }: EncodedObject<DataOf<typeof moment>>) =>
    encodeObject(orderedRowSchema, { index, row: new LinkValue(link) }) as EncodedObject<
      OrderedRowData<DataOf<typeof moment>>
    >;

  it("are put in the order of their indexes, and the rows read are left as they came", () => {
    const read = [orderedRowOf(2, third as never), orderedRowOf(0, first as never), orderedRowOf(1, second as never)];
    expect(rowsInIndexOrder(read).map(({ data }) => data.index)).toEqual([0, 1, 2]);
    expect(read.map(({ data }) => data.index)).toEqual([2, 0, 1]);
  });

  it("are replaced by the rows they link to, in the order of the indexes, which need not start at zero", () => {
    const moments = [first, second, third] as EncodedObject<DataOf<typeof moment>>[];
    const [one, two, three] = moments as [(typeof moments)[0], (typeof moments)[0], (typeof moments)[0]];
    const orderedRows = [orderedRowOf(21, one), orderedRowOf(20, three)];
    expect(rowsOrderedAs(orderedRows, moments)).toEqual([three, one]);
    expect(() => rowsOrderedAs([orderedRowOf(5, two)], [one])).toThrow(
      `the row at the index 5 is ${two.link}, which is not read`,
    );
  });
});

describe("a union of rows", () => {
  it("is of the schema of the rows put together", () => {
    const united = parcels.rowsWhere("at", 1).union(parcels, parcels.rowsWhere("note", ""));
    expect(united.rowSchema).toBe(parcel);
    expectTypeOf(united).toEqualTypeOf<Rows<DataOf<typeof parcel>>>();
  });

  it("is declared of expressions of different kinds and of the rows of another union, which the types take", () => {
    const held = rowsOfSchema(heldBlobs.expression, parcel);
    const light = rowsWhere(held, "weight", 2);
    const united = rowsUnion([light, held]);
    expectTypeOf(united.rows).toEqualTypeOf<readonly [typeof light | typeof held, ...(typeof light | typeof held)[]]>();
    expectTypeOf(united.rowSchema).toEqualTypeOf<Schema<DataOf<typeof parcel>>>();
    expect(rowsUnion([held, light]).rows).toEqual([held, light]);
    expect(rowsUnion(united.rows).rows).toEqual([light, held]);
  });

  it("is not declared of rows of two schemas whose fields are alike, whichever comes first", () => {
    const reached = heldBlobs.rowsOf(schema("Reached", { to: link() }));
    const refusal = "the rows in a union are of one schema, and some of these are of another";
    expect(() => destinations.union(reached)).toThrow(refusal);
    expect(() => reached.union(destinations, destinations)).toThrow(refusal);
  });
});

describe("the links that rows hold under a field", () => {
  it("are rows of Link, as the links of the blobs held are, which the types say link to anything", () => {
    const destinationLinks = parcels.linksAt("to");
    expect([destinationLinks.rowSchema, heldBlobs.rowSchema]).toEqual([linkSchema, linkSchema]);
    expectTypeOf(destinationLinks).toEqualTypeOf<Rows<LinkData>>();
    expect(destinationLinks.expression).toMatchObject({
      of: "rowsTaking",
      rows: parcels.expression,
      taken: [["link", { take: "field", name: "to" }]],
    });
  });

  it("are declared of expressions of any kind, which the types tell the rows read of", () => {
    const light = rowsWhere(rowsOfSchema(heldBlobs.expression, parcel), "weight", 2);
    const ofLight = linksAt(light, "to");
    expectTypeOf(ofLight.rows).toEqualTypeOf<typeof light>();
    expect(ofLight.rows).toBe(light);
    const counted = { of: "rowsCounted", rowSchema: parcel } as const;
    const ofCounted = linksAt(counted, "to");
    expectTypeOf(ofCounted.rows).toEqualTypeOf<typeof counted>();
    expect(ofCounted).toMatchObject({ of: "rowsTaking", rows: counted, rowSchema: linkSchema });
  });

  it("are declared of rows told by no more than their schema, as the rows an ordering orders are", () => {
    const ordered = parcels.orderedBy(ascending("at"));
    const { rows } = orderingOf(ordered.expression);
    const ofOrdered = linksAt(rows, "to");
    expectTypeOf(ofOrdered.rows).toEqualTypeOf<RowsGiven>();
    expect(ofOrdered).toEqual({
      of: "rowsTaking",
      rows: parcels.expression,
      rowSchema: linkSchema,
      taken: [["link", { take: "field", name: "to" }]],
    });
  });

  it("are not declared of a field that may hold no link, which the types refuse as well", () => {
    // @ts-expect-error a parcel holds an integer under `at`.
    expect(() => parcels.linksAt("at")).toThrow("a row of Parcel may hold no link under at");
    // @ts-expect-error a parcel may leave out `from`.
    expect(() => parcels.linksAt("from")).toThrow("a row of Parcel may hold no link under from");
    // @ts-expect-error a parcel has no field `sender`.
    expect(() => parcels.linksAt("sender")).toThrow("a row of Parcel may hold no link under sender");
  });
});

describe("the rows read at the links that rows hold under link", () => {
  it("are read of rows that hold a link there, which the types refuse others of as well", () => {
    const refusal = "a row of Parcel may hold no link under link";
    const nothingOfBlob = new NamedFunction(crypto.randomUUID(), "nothing", destination, () => []);
    // @ts-expect-error a parcel holds no field `link`.
    expect(() => parcels.rowsOf(receipt)).toThrow(refusal);
    // @ts-expect-error a parcel holds no field `link`.
    expect(() => parcels.rowsOfFunction(nothingOfBlob)).toThrow(refusal);
    // @ts-expect-error a parcel holds no field `link`.
    expect(() => parcels.rowsOfObjects()).toThrow(refusal);
  });

  it("are read as well of rows of another schema that hold a link under link", () => {
    const bookmark = schema("Bookmark", { link: link(), note: string() });
    const bookmarked = heldBlobs.rowsOf(bookmark).rowsOf(parcel);
    expect(bookmarked.expression).toMatchObject({ of: "rowsOf", links: { rowSchema: bookmark }, rowSchema: parcel });
  });
});

describe("the rows that rows link to under a field", () => {
  it("are those on that side of a join, also of entries that were compared, and the types say no kind of them", () => {
    const held = rowsOfSchema(heldBlobs.expression, parcel);
    const light = rowsWhere(held, "weight", 2);
    const entries = rowsJoinedAt(light, "to", held);
    const toParcel = new LinkValue(parcel.link);
    const compared = rowsWhere(rowsWhere(entries, "right", toParcel), "left", toParcel);
    expect(rowsLinkedAt(entries, "right")).toBe(held);
    const linked = rowsLinkedAt(compared, "left");
    expect(linked).toBe(light);
    expectTypeOf(linked).toEqualTypeOf<RowsExpression | undefined>();
    // @ts-expect-error the rows on a side are told to be of no one kind.
    expect(linked?.left).toBeUndefined();
  });

  it("are those on the right as they stand there, whatever kind of rows is on the left, and the types say no kind of them", () => {
    const held = rowsOfSchema(heldBlobs.expression, parcel);
    const linked = rowsLinkedAt(rowsJoinedAt(rowsWhere(held, "weight", 2), "to", held), "right");
    expect(linked).toBe(held);
    expectTypeOf(linked).toEqualTypeOf<RowsExpression | undefined>();
    // @ts-expect-error the rows on the right are not told to be of the kind of those on the left.
    expect(linked?.field).toBeUndefined();
  });

  it("are told to give a schema and no more where the rows are of a kind that is not declared here", () => {
    const counted = { of: "rowsCounted", rowSchema: parcel } as const;
    const linked = rowsLinkedAt(
      rowsWhere(rowsJoinedAt(counted, "to", counted), "left", new LinkValue(parcel.link)),
      "left",
    );
    expect(linked).toBe(counted);
    expectTypeOf(linked).toEqualTypeOf<RowsGiven | undefined>();
  });

  it("are those on that side of rows joined where fields hold the same, of either kind, also of entries that were compared", () => {
    const joined = receipts.rowsJoinedWhere(parcels, (sides) => [sides.same("at", "at")]);
    const leftJoined = receipts.rowsLeftJoinedWhere(parcels.rowsWhere("at", 1), (sides) => [sides.same("at", "at")]);
    expect(rowsLinkedAt(joined.expression, "left")).toBe(receipts.expression);
    expect(rowsLinkedAt(joined.rowsWhere("left", new LinkValue(parcel.link)).expression, "right")).toBe(
      parcels.expression,
    );
    expect(rowsLinkedAt(leftJoined.expression, "left")).toBe(receipts.expression);
    expect(rowsLinkedAt(leftJoined.expression, "right")).toMatchObject({ of: "rowsWhere", field: "at", value: 1 });
    expect(rowsLinkedAt(joined.expression, "at")).toBeUndefined();
  });

  it("are those put in order, under the link of an ordered row, also of ordered rows that were compared", () => {
    const ordered = parcels.orderedBy(ascending("at"));
    expect(rowsLinkedAt(ordered.expression, "row")).toBe(parcels.expression);
    expect(rowsLinkedAt(ordered.rowsWithin("index", 0, 9).rowsWhere("index", 1).expression, "row")).toBe(
      parcels.expression,
    );
    expect(rowsLinkedAt(ordered.expression, "index")).toBeUndefined();
  });

  it("are the rows read under a field that took their link, and those the rows read link to under a field it took", () => {
    const pointer = schema("Pointer", { to: link() });
    const taken = parcels.rowsTaking(takenParcel, (taking) => [taking.field("to", "to"), taking.link("parcel")]);
    expect(rowsLinkedAt(taken.expression, "parcel")).toBe(parcels.expression);
    expect(rowsLinkedAt(taken.expression, "to")).toBeUndefined();
    const copied = parcels.orderedBy(ascending("at")).rowsTaking(pointer, (taking) => [taking.field("to", "row")]);
    expect(rowsLinkedAt(copied.rowsWhere("to", new LinkValue(parcel.link)).expression, "to")).toBe(parcels.expression);
    const ofRight = receiptsOfParcels.rowsTaking(pointer, (taking) => [taking.fieldAt("to", "right", "to")]);
    expect(rowsLinkedAt(ofRight.expression, "to")).toBeUndefined();
  });

  it("are, of rows put together, those each of them links to put together, where these are of one schema", () => {
    const light = parcels.rowsWhere("weight", 2);
    const ordered = parcels.orderedBy(ascending("at")).union(light.orderedBy(ascending("at")));
    expect(rowsLinkedAt(ordered.expression, "row")).toEqual(rowsUnion([parcels.expression, light.expression]));
    const entries = receiptsOfParcels.union(otherReceiptsOfParcels);
    expect(rowsLinkedAt(entries.expression, "right")).toEqual(rowsUnion([parcels.expression, parcels.expression]));
    expect(rowsLinkedAt(entries.expression, "left")).toBeUndefined();
  });

  it("are none where the expression tells no rows there", () => {
    expect(rowsLinkedAt(parcels.expression, "to")).toBeUndefined();
    expect(rowsLinkedAt(receipts.expression, "parcel")).toBeUndefined();
    expect(rowsLinkedAt(destinations.expression, "to")).toBeUndefined();
    expect(rowsLinkedAt(receipts.rowsJoinedAtLinksOf("parcel").expression, "right")).toBeUndefined();
    expect(rowsLinkedAt(heldBlobs.expression, "link")).toBeUndefined();
    expect(rowsLinkedAt(parcels.linksAt("to").expression, "link")).toBeUndefined();
  });
});
