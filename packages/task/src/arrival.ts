import { ascending, heldBlobs, recordedStatements, type UniformCollection } from "@estoc/collection";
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

/**
 * why: the time comes of the records and not of where a store keeps a blob, so the same bytes sent
 * by someone else change no time unless they are recorded as coming in.
 */
export const earliestArrivals: UniformCollection<ArrivalData> = rootArrivals
  .rowsJoinedAtClosureOf("object", heldBlobs)
  .rowsTaking(arrivalSchema)
  .field("object", "right")
  .fieldAt("at", "left", "at")
  .rows()
  .groupedBy("object")
  .rowsOfEachGroup((arrivals) =>
    arrivals
      .orderedBy(ascending("at"))
      .rowsWithin("index", 0, 1)
      .rowsTaking(arrivalSchema)
      .fieldAt("object", "row", "object")
      .fieldAt("at", "row", "at")
      .rows(),
  );
