import type { ValueMap } from "@estoc/object";
import { type DataOf, link, schema, unixMilliseconds } from "@estoc/schema";
import { type Index, indexOver, recordedStatements } from "./collection.ts";
import { memberObjectOf } from "./definition.ts";
import { readGroupOfRows } from "./group.ts";
import { inboundSchema } from "./inbound.ts";
import { NamedFunction } from "./mapping.ts";
import { writtenObjectSchema } from "./written-object.ts";

export const arrivalSchema = schema("Arrival", { object: link(), at: unixMilliseconds() });

export type ArrivalData = DataOf<typeof arrivalSchema>;

const inbound = memberObjectOf(inboundSchema);
const writtenObject = memberObjectOf(writtenObjectSchema);

const rootArrivals = recordedStatements
  .rowsTaking(arrivalSchema, { object: inbound.field("bundle"), at: inbound.field("at") })
  .union(
    recordedStatements.rowsTaking(arrivalSchema, {
      object: writtenObject.field("object"),
      at: writtenObject.field("at"),
    }),
  );

const earliestArrivalOfObject = new NamedFunction(
  "46780a0d-fe24-4381-84fb-1e4eeeffc05f",
  "earliest arrival of an object",
  arrivalSchema,
  async function* ({ link }, reader) {
    const { rows } = await readGroupOfRows(reader, link, arrivalSchema);
    yield rows.map(({ data }) => data).reduce((earliest, arrival) => (arrival.at < earliest.at ? arrival : earliest));
  },
);

/** must: give these to the function table of a store that reads `earliestArrivals`. */
export const arrivalFunctions: readonly NamedFunction<ValueMap>[] = [earliestArrivalOfObject];

/**
 * why: the time comes of the records and not of where a store keeps a blob, so the same bytes sent
 * by someone else change no time unless they are recorded as coming in.
 */
export const earliestArrivals: Index<ArrivalData> = indexOver(
  rootArrivals.rowsOfEachInClosureAt("object").groupedBy("object"),
  earliestArrivalOfObject,
);
