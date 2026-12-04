import { array, bytes, schema } from "@estoc/schema";

export const ARRIVALS_SUFFIX = "/arrivals";

/**
 * why: what the account signs goes as the file of a bundle with the signature at its root, as what is
 * posted to an offer does, so the service reads both alike.
 */
export const pickUpCall = {
  name: "pickUp",
  parameters: schema("Pick Up Parameters", { request: bytes() }),
  result: schema("Pick Up Result", { ciphertexts: array(bytes()) }),
};

export const dropCall = {
  name: "drop",
  parameters: schema("Drop Parameters", { receipt: bytes() }),
  result: schema("Drop Result", {}),
};

/**
 * why: no signature is asked of whoever opens the channel, who is told only that something came to
 * wait: what waits is picked up by a signed request.
 */
export const arrivalCall = {
  name: "arrival",
  parameters: schema("Arrival Parameters", {}),
  result: schema("Arrival Result", {}),
};
