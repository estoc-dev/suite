import { Aes128Gcm, CipherSuite, DhkemX25519HkdfSha256, HkdfSha256 } from "@hpke/core";

// why: `MailboxPublicKey.seal` seals the bundle of an object's closure, so these tests seal other bytes with HPKE
// itself, as another sender may.
export async function sealBytes(publicKey: Uint8Array, plaintext: Uint8Array): Promise<Uint8Array> {
  const suite = new CipherSuite({ kem: new DhkemX25519HkdfSha256(), kdf: new HkdfSha256(), aead: new Aes128Gcm() });
  const recipientPublicKey = await suite.kem.deserializePublicKey(publicKey);
  const info = new TextEncoder().encode("Estoc Message");
  const { enc, ct } = await suite.seal({ recipientPublicKey, info }, plaintext);
  return new Uint8Array([...new Uint8Array(enc), ...new Uint8Array(ct)]);
}
