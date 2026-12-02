import { LinkValue, type Schema, type ValueMap } from "@estoc/object";
import { type DataOf, link, schema, unixMilliseconds } from "@estoc/schema";
import { type Index, indexOver, linkedBlob, recordedStatements } from "./collection.ts";
import { anyMemberObject, memberObjectOf } from "./definition.ts";
import { readGroupOfRows } from "./group.ts";
import { inboundSchema } from "./inbound.ts";
import { NamedFunction } from "./mapping.ts";
import { writtenObjectSchema } from "./written-object.ts";

/** must: read `at` as by the clock of the device that recorded the Inbound or Written Object. */
export const arrivalSchema = schema("Arrival", { object: link(), at: unixMilliseconds() });

export type ArrivalData = DataOf<typeof arrivalSchema>;

const inbound = memberObjectOf(inboundSchema);
const writtenObject = memberObjectOf(writtenObjectSchema);

// why: a root has a row whatever it is; only the objects in its closure are picked by the schema they name.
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

/** must: give these to the function table of a store that reads the indexes made here. */
export const arrivalFunctions: readonly NamedFunction<ValueMap>[] = [earliestArrivalOfObject];

/**
 * - why: the time comes of the records and not of where a store keeps a blob, so the same bytes sent
 *   by someone else change no time unless they are recorded as coming in.
 * - must: an object that names `schema` and does not fit it has a row as well, as a root has
 *   whatever it is.
 */
export function earliestArrivalsOf(schema: Schema): Index<ArrivalData> {
  const arrivalsOfSchema = closureArrivals.rowsWhere("schema", new LinkValue(schema.link));
  const arrival = memberObjectOf(arrivalsOfSchema.rowSchema);
  const arrivals = rootArrivals.union(
    arrivalsOfSchema.rowsTaking(arrivalSchema, { object: arrival.field("object"), at: arrival.field("at") }),
  );
  return indexOver(arrivals.groupedBy("object"), earliestArrivalOfObject);
}
