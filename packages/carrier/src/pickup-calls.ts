import { bytes, schema } from "@estoc/schema";

export const proveMailboxKeyCall = {
  parameters: schema("Prove Mailbox Key Parameters", { challenge: bytes() }),
  result: schema("Prove Mailbox Key Result", { nonce: bytes() }),
};

/**
 * must: a receiver gives a result once it is done with the ciphertext, as the carrier drops it at a result,
 * and keeps it at an error.
 */
export const takeCiphertextCall = {
  parameters: schema("Take Ciphertext Parameters", { ciphertext: bytes() }),
  result: schema("Take Ciphertext Result", {}),
};
