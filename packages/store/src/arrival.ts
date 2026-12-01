import { type Link, LinkValue, type Schema, type ValueMap } from "@estoc/object";
import { type DataOf, link, schema, unixMilliseconds } from "@estoc/schema";
import { type Index, indexOver, linkedBlob, recordedStatements, type UniformCollection } from "./collection.ts";
import { anyMemberObject, memberObjectOf } from "./definition.ts";
import { readGroupOfRows } from "./group.ts";
import { inboundSchema } from "./inbound.ts";
import { NamedFunction } from "./mapping.ts";
import { writtenObjectSchema } from "./written-object.ts";

/** `at` is the `at` of the Inbound or Written Object, by the clock of the device that recorded it. */
export const arrivalSchema = schema("Arrival", { object: link(), at: unixMilliseconds() });

export type ArrivalData = DataOf<typeof arrivalSchema>;

export interface Arrivals {
  atOf(link: Link<unknown>): Promise<number | undefined>;
}

const inbound = memberObjectOf(inboundSchema);
const writtenObject = memberObjectOf(writtenObjectSchema);

// A root has a row whatever it is.
const rootArrivals = recordedStatements
  .rowsTaking(arrivalSchema, { object: inbound.field("bundle"), at: inbound.field("at") })
  .union(
    recordedStatements.rowsTaking(arrivalSchema, {
      object: writtenObject.field("object"),
      at: writtenObject.field("at"),
    }),
  );

const namedSchemaRow = schema("Named Schema", { schema: link<Schema>() });

const closureArrivals = rootArrivals
  .rowsOfEachInClosureAt("object")
  .rowsJoinedAt("object", linkedBlob.rowsTaking(namedSchemaRow, { schema: anyMemberObject.schema }));

const earliestArrivalOfObject = new NamedFunction(
  "46780a0d-fe24-4381-84fb-1e4eeeffc05f",
  "earliest arrival of an object",
  arrivalSchema,
  async function* ({ link }, reader) {
    const { rows } = await readGroupOfRows(reader, link, arrivalSchema);
    yield rows.map(({ data }) => data).reduce((earliest, arrival) => (arrival.at < earliest.at ? arrival : earliest));
  },
);

/** What a store runs to read the indexes made here: its table holds each of them. */
export const arrivalFunctions: readonly NamedFunction<ValueMap>[] = [earliestArrivalOfObject];

/**
 * One row of each root and of each object that names `schema` in the closure of a root, with the
 * earliest `at` that any record has of it.
 * - Where a store keeps a blob says nothing here, so the same bytes sent by someone else change no
 *   time unless they are recorded as coming in.
 * - What a closure holds is told by the schema it names, so an object that names `schema` and does
 *   not fit it has a time as well, as a root has whatever it is.
 */
export function earliestArrivalsOf(schema: Schema): Index<ArrivalData> {
  const arrivalsOfSchema = closureArrivals.rowsWhere("schema", new LinkValue(schema.link));
  const arrival = memberObjectOf(arrivalsOfSchema.rowSchema);
  const arrivals = rootArrivals.union(
    arrivalsOfSchema.rowsTaking(arrivalSchema, { object: arrival.field("object"), at: arrival.field("at") }),
  );
  return indexOver(arrivals.groupedBy("object"), earliestArrivalOfObject);
}

/** `earliestArrivals` hold one row of each object, as those of `earliestArrivalsOf` do. */
export function arrivalsIn(earliestArrivals: UniformCollection<ArrivalData>): Arrivals {
  return {
    async atOf(link) {
      for await (const { data } of earliestArrivals.rowsWhere("object", new LinkValue(link))) return data.at;
      return undefined;
    },
  };
}
