import { type DataOf, link, schema, unixMilliseconds } from "@estoc/schema";
import { recordedStatements, type UniformCollection } from "./collection.ts";
import { memberObjectOf } from "./definition.ts";
import { inboundSchema } from "./inbound.ts";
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

/**
 * why: the time comes of the records and not of where a store keeps a blob, so the same bytes sent
 * by someone else change no time unless they are recorded as coming in.
 */
export const earliestArrivals: UniformCollection<ArrivalData> = rootArrivals
  .rowsOfEachInClosureAt("object")
  .orderedBy("at")
  .firstOfEach("object");
