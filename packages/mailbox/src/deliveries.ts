import type { DataObject } from "@estoc/object";
import { descending, type RowQuery, roots } from "@estoc/query";
import { boolean, link, optional, schema, string, unixMilliseconds } from "@estoc/schema";
import { deliverBundleSchema, deliveryOutcomeSchema } from "./schema.ts";

const recordedRequests = roots.rowsOf(deliverBundleSchema);

/** why: read of the roots, as a stranger may send a Delivery Outcome that says anything of a request. */
export const recordedDeliveryOutcomes: RowQuery<typeof deliveryOutcomeSchema> = roots.rowsOf(deliveryOutcomeSchema);

export const requestsWithoutOutcome: RowQuery<typeof deliverBundleSchema> = recordedRequests.subtracting(
  recordedDeliveryOutcomes.blobsLinkedAt("request"),
);

const outcomeOfBundleSchema = schema("Outcome Of Bundle", {
  bundle: link(),
  outcome: link<DataObject<typeof deliveryOutcomeSchema>>(),
  isAccepted: optional(boolean()),
  problem: optional(string()),
  at: unixMilliseconds(),
});

const outcomesOfBundles = recordedDeliveryOutcomes
  .rowsJoinedAt("request", recordedRequests)
  .rowsTaking(outcomeOfBundleSchema, (taking) => [
    taking.fieldAt("bundle", "right", "bundle"),
    taking.field("outcome", "left"),
    taking.fieldAt("isAccepted", "left", "isAccepted"),
    taking.fieldAt("problem", "left", "problem"),
    taking.fieldAt("at", "left", "at"),
  ]);

/**
 * why: the latest is one that no request comes after, and not the one of the latest time, as a clock may be set back.
 * Two stores that each asked again and were then merged hold more than one, of which one that was accepted is given,
 * as the bundle was then delivered whatever came of the others.
 */
export const latestOutcomesOfBundles: RowQuery<typeof outcomeOfBundleSchema> = outcomesOfBundles
  .rowsLeftJoinedWhere(recordedRequests, (sides) => [sides.same("outcome", "after")])
  .rowsLacking("right")
  .collectionLinkedAt("left", outcomesOfBundles.memberType)
  .groupedBy("bundle")
  .rowsOfEachGroup((outcomes) =>
    outcomes
      .orderedBy(descending("isAccepted"), descending("at"), descending("outcome"))
      .rowsWithin("index", 0, 1)
      .collectionLinkedAt("row", outcomes.memberType),
  );
