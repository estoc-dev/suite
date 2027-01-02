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

/** why: told by the links and not by the time of each, as a clock may be set back. */
const outcomesThatNoneComesAfter = outcomesOfBundles
  .rowsLeftJoinedWhere(recordedRequests, (sides) => [sides.same("outcome", "after")])
  .rowsLacking("right")
  .collectionLinkedAt("left", outcomesOfBundles.memberType);

const refusals = outcomesThatNoneComesAfter.rowsWhere("isAccepted", false);

const outcomesNotRefused = outcomesThatNoneComesAfter.subtracting(refusals);

const refusalsOfBundlesOnlyRefused = refusals
  .rowsLeftJoinedWhere(outcomesNotRefused, (sides) => [sides.same("bundle", "bundle")])
  .rowsLacking("right")
  .collectionLinkedAt("left", outcomesOfBundles.memberType);

/**
 * why: two requests may come after one outcome, as where two pages ask again or two stores are merged, and neither is
 * the later. One that was accepted is given first, as the bundle was then delivered whatever came of the others, and
 * one that is not known before one that was refused, as the bundle may then have been delivered.
 */
export const latestOutcomesOfBundles: RowQuery<typeof outcomeOfBundleSchema> = outcomesNotRefused
  .union(refusalsOfBundlesOnlyRefused)
  .groupedBy("bundle")
  .rowsOfEachGroup((outcomes) =>
    outcomes
      .orderedBy(descending("isAccepted"), descending("at"), descending("outcome"))
      .rowsWithin("index", 0, 1)
      .collectionLinkedAt("row", outcomes.memberType),
  );
