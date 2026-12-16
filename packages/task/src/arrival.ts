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
 * why: a Written Object can link to a blob with no closure of its own, so the closure join alone would omit that blob.
 */
export const earliestArrivals: Rows<ArrivalData> = rootArrivals
  .rowsJoinedAtClosureOf("object")
  .rowsTaking(arrivalSchema, (taking) => [taking.field("object", "right"), taking.fieldAt("at", "left", "at")])
  .union(rootArrivals)
  .groupedBy("object")
  .rowsOfEachGroup((arrivals) =>
    arrivals.orderedBy(ascending("at")).rowsWithin("index", 0, 1).collectionLinkedAt("row"),
  );
