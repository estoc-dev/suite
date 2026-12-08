import { heldBlobs, linkedBlob, memberObjectOf } from "@estoc/collection";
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

const serviceTimeSchema = schema("Service Time", { at: unixMilliseconds() });

const signedServices = honoredSignaturesAmong(verifiedSignaturesOf(serviceSchema, heldBlobs)).rowsJoinedAt(
  "object",
  linkedBlob.rowsTaking(serviceTimeSchema, { at: memberObjectOf(serviceSchema).field("at") }),
);

const signedService = memberObjectOf(signedServices.rowSchema);

/**
 * why: a Service carries its authority in the signature, so one that came in at a mailbox is
 * honored as one fetched.
 */
export const locations = signedServices.rowsTaking(locationSchema, {
  identifier: signedService.field("identifier"),
  at: signedService.field("at"),
  service: signedService.field("signature"),
});

export async function servicesOf(identifier: Link<unknown>, reading: Reading): Promise<Signature[]> {
  const services: Signature[] = [];
  const locationsOfIdentifier = locations.rowsWhere("identifier", new LinkValue(identifier));
  // why: the signature comes after `at`, so that of two Services at the same `at`, as services started
  // at once on one store can sign, every store takes the same one for the latest, whatever order
  // it took them in.
  for await (const { data } of locationsOfIdentifier.boundTo(reading.snapshot).orderedBy("at", "service"))
    services.unshift(await signatures.read(data.service.link, reading));
  return services;
}
