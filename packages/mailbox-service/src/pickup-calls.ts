import { array, bytes, schema } from "@estoc/schema";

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
