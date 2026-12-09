import { heldBlobs, rowsInOrderOf } from "@estoc/collection";
import { identityKit, type Signature } from "@estoc/identity";
import { type Link, LinkValue } from "@estoc/object";
import { honoredSignaturesAmong, verifiedSignaturesOf } from "@estoc/people";
import { link, schema, unixMilliseconds } from "@estoc/schema";
import type { Reading } from "@estoc/task";
import { serviceSchema } from "./schemas.ts";

const { signatures } = identityKit;

const locationSchema = schema("Location", {
  identifier: link(),
  at: unixMilliseconds(),
  service: link(),
});

const signedServices = honoredSignaturesAmong(verifiedSignaturesOf(serviceSchema, heldBlobs)).rowsJoinedAt(
  "object",
  heldBlobs.rowsOf(serviceSchema),
);

/**
 * why: a Service carries its authority in the signature, so one that came in at a mailbox is
 * honored as one fetched.
 */
export const locations = signedServices
  .rowsTaking(locationSchema)
  .fieldAt("identifier", "left", "identifier")
  .fieldAt("at", "right", "at")
  .fieldAt("service", "left", "signature")
  .rows();

export async function servicesOf(identifier: Link<unknown>, reading: Reading): Promise<Signature[]> {
  const locationsOfIdentifier = locations.rowsWhere("identifier", new LinkValue(identifier));
  // why: the signature comes after `at`, so that of two Services at the same `at`, as services started
  // at once on one store can sign, every store takes the same one for the latest, whatever order
  // it took them in.
  const earliestFirst = await rowsInOrderOf(locationsOfIdentifier.boundTo(reading.snapshot).orderedBy("at", "service"));
  const services: Signature[] = [];
  for (const { data } of earliestFirst.toReversed()) services.push(await signatures.read(data.service.link, reading));
  return services;
}
