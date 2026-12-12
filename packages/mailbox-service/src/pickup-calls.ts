import type { SignatureData } from "@estoc/identity";
import type { EncodedObject } from "@estoc/object";
import { array, bytes, link, schema } from "@estoc/schema";

export const ARRIVALS_SUFFIX = "/arrivals";

/** must: attach the signature with the blobs that it carries and the object that it signs. */
const signatureLink = link<EncodedObject<SignatureData>>();

export const pickUpCall = {
  parameters: schema("Pick Up Parameters", { request: signatureLink }),
  result: schema("Pick Up Result", { ciphertexts: array(bytes()) }),
};

export const dropCall = {
  parameters: schema("Drop Parameters", { receipt: signatureLink }),
  result: schema("Drop Result", {}),
};

/**
 * why: no signature is asked of whoever opens the channel, who learns only when ciphertexts arrive:
 * what waits is picked up by a signed request.
 */
export const arrivalCall = {
  parameters: schema("Arrival Parameters", {}),
  result: schema("Arrival Result", {}),
};
