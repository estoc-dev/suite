import { type EncodedObject, LinkValue, type Schema } from "@estoc/object";
import { any, array, type DataOf, integer, link, optional, schema, string } from "@estoc/schema";
import { describe, expect, expectTypeOf, it } from "vitest";
import {
  fieldsOrderingRows,
  type HeldBlobs,
  heldBlobs,
  type ObjectRows,
  type Rows,
  rowsOfSchema,
  rowsUnion,
  rowsWhere,
  type TakenField,
  TakenFields,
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
const destinations = parcels.rowsTaking(destination).field("to", "to").rows();

const linkedDestination = schema("Linked Destination", {
  destination: link<EncodedObject<DataOf<typeof destination>>>(),
});

const receipt = schema("Receipt", { parcel: link<Parcel>(), at: integer() });
const parcelOfReceipt = schema("Parcel Of Receipt", { parcel: link<Parcel>() });

describe("rows taken of others", () => {
  it("are of the schema they are told what to take for", () => {
    expect(destinations.rowSchema).toBe(destination);
    expectTypeOf(destinations).toEqualTypeOf<Rows<DataOf<typeof destination>>>();
  });

  it("take the link of the rows read only for a field that links to such an object, where the types are checked", () => {
    // @ts-expect-error the link of a receipt is no link to a parcel.
    heldBlobs.rowsOf(receipt).rowsTaking(parcelOfReceipt).link("parcel");
  });

  it("are told what they take by a function for rows of the schema it was written for alone, where the types are checked", () => {
    const linkingToParcels = (partial = parcels.rowsTaking(parcelOfReceipt)) => partial.link("parcel").rows();
    linkingToParcels(parcels.rowsWhere("at", 1).rowsTaking(parcelOfReceipt));
    // @ts-expect-error rows of receipts are told what they take, and no rows of parcels.
    linkingToParcels(heldBlobs.rowsOf(receipt).rowsTaking(parcelOfReceipt));
  });

  it("are not declared while a field is told nothing, also one of a schema that the types see fewer fields of", () => {
    const refusal = "rows of Taken Parcel are not told what they take for parcel";
    expect(() => parcels.rowsTaking(takenParcel).field("to", "to").rows()).toThrow(refusal);
    const takingTo = (rowSchema: Schema<{ readonly to: LinkValue<unknown> }>) =>
      parcels.rowsTaking(rowSchema).field("to", "to").rows();
    expect(takingTo(destination).rowSchema).toBe(destination);
    expect(() => takingTo(takenParcel)).toThrow(refusal);
  });

  it("are no rows before they are declared, which the types say", () => {
    const partial = parcels.rowsTaking(destination).field("to", "to");
    // @ts-expect-error what is told a field are no rows yet.
    const rows: Rows<DataOf<typeof destination>> = partial;
    expect(rows).not.toHaveProperty("expression");
  });

  it("are not declared with a field that the rows read may leave out", () => {
    const weighed = schema("Weighed", { weight: optional(integer()) });
    expect(() => parcels.rowsTaking(weighed).field("weight", "weight")).toThrow("may leave out");
  });

  it("are not declared with a field given another type than it holds, which the types refuse as well", () => {
    const moment = schema("Moment", { at: integer() });
    // @ts-expect-error a string is taken for an integer.
    expect(() => parcels.rowsTaking(moment).field("at", "note")).toThrow(
      "the field at of Moment holds integer, and is given string",
    );
    // @ts-expect-error a link is taken for an integer.
    expect(() => parcels.rowsTaking(moment).link("at")).toThrow(
      "the field at of Moment holds integer, and is given link",
    );
  });

  it("are not declared with a field that their schema has not, which the types refuse as well", () => {
    // @ts-expect-error a destination has no field `at`.
    expect(() => parcels.rowsTaking(destination).field("at", "at")).toThrow("a row of Destination has no field at");
  });

  it("are not declared with a field told twice what it takes", () => {
    const partial = parcels.rowsTaking(takenParcel).field("to", "to");
    expect(() => partial.field("to", "to")).toThrow("the field to of Taken Parcel is told twice what it takes");
  });

  it("are told what they take one field at a time and by no list of fields, which the types say", () => {
    const taken: readonly TakenField[] = [["to", { take: "field", name: "note" }]];
    // @ts-expect-error the fields are told one at a time, each held to the rows read.
    const fields = new TakenFields(parcels.expression, destination, taken);
    expect(() => fields.rowsExpression()).toThrow("rows of Destination are not told what they take for to");
  });

  it("are not declared with a field that the rows read have not, which the types refuse as well", () => {
    // @ts-expect-error a parcel has no field `sender`.
    expect(() => parcels.rowsTaking(destination).field("to", "sender")).toThrow("a row of Parcel has no field sender");
  });

  it("are not declared of a schema with no fields", () => {
    expect(() => parcels.rowsTaking(schema("Nothing", {})).rows()).toThrow("read nothing");
  });

  it("take no link of rows that were taken themselves, which the types refuse as well", () => {
    // @ts-expect-error rows taken of others are no objects of the store.
    expect(() => destinations.rowsTaking(destination).link("to")).toThrow(TypeError);
    const linkingToDestinations = (rows: ObjectRows<DataOf<typeof destination>>) =>
      rows.rowsTaking(linkedDestination).link("destination").rows();
    expect(linkingToDestinations(heldBlobs.rowsOf(destination)).rowSchema).toBe(linkedDestination);
    // @ts-expect-error rows taken of others are no objects, though they are rows of the same schema.
    expect(() => linkingToDestinations(destinations)).toThrow(TypeError);
  });
});

describe("rows where a field holds a value", () => {
  it("are of the schema of the rows compared, and objects where those are", () => {
    expect(parcels.rowsWhere("at", 1).rowSchema).toBe(parcel);
    expectTypeOf(parcels.rowsWhere("at", 1)).toEqualTypeOf<ObjectRows<DataOf<typeof parcel>>>();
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

describe("a union of rows", () => {
  it("is of the schema of the rows put together, and no link is taken of its rows, which the types say", () => {
    const united = parcels.rowsWhere("at", 1).union(parcels, parcels.rowsWhere("note", ""));
    expect(united.rowSchema).toBe(parcel);
    expectTypeOf(united).toEqualTypeOf<Rows<DataOf<typeof parcel>>>();
    expectTypeOf(united.rowsTaking(parcelOfReceipt)).not.toHaveProperty("link");
  });

  it("is declared of expressions of different kinds and of the rows of another union, which the types take", () => {
    const held = rowsOfSchema({ of: "blobs" } satisfies HeldBlobs, parcel);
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
  it("are not declared of a field that may hold no link, which the types refuse as well", () => {
    // @ts-expect-error a parcel holds an integer under `at`.
    expect(() => parcels.linksAt("at")).toThrow("a row of Parcel may hold no link under at");
    // @ts-expect-error a parcel may leave out `from`.
    expect(() => parcels.linksAt("from")).toThrow("a row of Parcel may hold no link under from");
    // @ts-expect-error a parcel has no field `sender`.
    expect(() => parcels.linksAt("sender")).toThrow("a row of Parcel may hold no link under sender");
  });
});

describe("the fields that rows go by", () => {
  it("are those asked for, then the others in the order their names are written to the schema, a shorter one before one of digits", () => {
    expect(fieldsOrderingRows(parcel, [])).toEqual(["at", "to", "from", "note", "stops", "weight"]);
    expect(fieldsOrderingRows(parcel, ["weight", "to"])).toEqual(["weight", "to", "at", "from", "note", "stops"]);
    const numbered = schema("Numbered", { 100: integer(), ab: integer(), 7: integer() });
    expect(fieldsOrderingRows(numbered, [])).toEqual(["7", "ab", "100"]);
  });

  it("are refused where the schema has not one asked for", () => {
    expect(() => fieldsOrderingRows(parcel, ["at", "sender"])).toThrow("a row of Parcel has no field sender");
  });
});
