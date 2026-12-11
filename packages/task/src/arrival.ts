import { ascending, type Rows, recordedStatements } from "@estoc/query";
import { type DataOf, link, schema, unixMilliseconds } from "@estoc/schema";
import { inboundSchema } from "./inbound.ts";
import { recordedWrittenObjects } from "./written-object.ts";

export const arrivalSchema = schema("Arrival", { object: link(), at: unixMilliseconds() });

export type ArrivalData = DataOf<typeof arrivalSchema>;

const rootArrivals = recordedStatements
  .rowsOf(inboundSchema)
  .rowsTaking(arrivalSchema, (taking) => [taking.field("object", "bundle"), taking.field("at", "at")])
  .union(
    recordedWrittenObjects.rowsTaking(arrivalSchema, (taking) => [
      taking.field("object", "object"),
      taking.field("at", "at"),
    ]),
  );

/**
 * why: the time comes of the records and not of where a store keeps a blob, so the same bytes sent
 * by someone else change no time unless they are recorded as coming in.
 */
export const earliestArrivals: Rows<ArrivalData> = rootArrivals
  .rowsJoinedAtClosureOf("object")
  .rowsTaking(arrivalSchema, (taking) => [taking.field("object", "right"), taking.fieldAt("at", "left", "at")])
  .groupedBy("object")
  .rowsOfEachGroup((arrivals) =>
    arrivals
      .orderedBy(ascending("at"))
      .rowsWithin("index", 0, 1)
      .rowsTaking(arrivalSchema, (taking) => [
        taking.fieldAt("object", "row", "object"),
        taking.fieldAt("at", "row", "at"),
      ]),
  );
