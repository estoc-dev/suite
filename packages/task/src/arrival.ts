import {
  heldBlobs,
  type Index,
  indexOver,
  NamedFunction,
  readGroupOfRows,
  recordedStatements,
} from "@estoc/collection";
import type { ValueMap } from "@estoc/object";
import { type DataOf, link, schema, unixMilliseconds } from "@estoc/schema";
import { inboundSchema } from "./inbound.ts";
import { recordedWrittenObjects } from "./written-object.ts";

export const arrivalSchema = schema("Arrival", { object: link(), at: unixMilliseconds() });

export type ArrivalData = DataOf<typeof arrivalSchema>;

const rootArrivals = recordedStatements
  .rowsOf(inboundSchema)
  .rowsTaking(arrivalSchema)
  .field("object", "bundle")
  .field("at", "at")
  .rows()
  .union(recordedWrittenObjects.rowsTaking(arrivalSchema).field("object", "object").field("at", "at").rows());

const earliestArrivalOfObject = new NamedFunction(
  "46780a0d-fe24-4381-84fb-1e4eeeffc05f",
  "earliest arrival of an object",
  arrivalSchema,
  async function* ({ link }, reader) {
    const { rows } = await readGroupOfRows(reader, link, arrivalSchema);
    yield rows.map(({ data }) => data).reduce((earliest, arrival) => (arrival.at < earliest.at ? arrival : earliest));
  },
);

/** must: give these to the function table of a collection queryable that reads `earliestArrivals`. */
export const arrivalFunctions: readonly NamedFunction<ValueMap>[] = [earliestArrivalOfObject];

/**
 * why: the time comes of the records and not of where a store keeps a blob, so the same bytes sent
 * by someone else change no time unless they are recorded as coming in.
 */
export const earliestArrivals: Index<ArrivalData> = indexOver(
  rootArrivals
    .rowsJoinedAtClosureOf("object", heldBlobs)
    .rowsTaking(arrivalSchema)
    .field("object", "right")
    .fieldAt("at", "left", "at")
    .rows()
    .groupedBy("object"),
  earliestArrivalOfObject,
);
