import { DataObject, encodeObject, Model, type Reader, Reference, readObject, type TaggedObject } from "@estoc/object";
import { link, schema } from "@estoc/schema";
import type { PublicKey } from "./key/interface.ts";
import type { Key, Keys } from "./key/keys.ts";

/**
 * - must: keep a Wallet Key private; it means something to that device alone.
 * - why: it does not name the wallet that holds the key, as the program finds the wallet by the
 *   public key the wallet gives.
 */
export const walletKeySchema = schema("Wallet Key", { key: link() });

export class WalletKey extends Model<typeof walletKeySchema> {
  readonly key: Key;

  constructor(object: DataObject<typeof walletKeySchema>, key: Key) {
    super(object);
    if (object.data.key.link !== key.link) throw new Error(`${object.link} does not link to ${key.link} as its key`);
    this.key = key;
  }
}

export class WalletKeys {
  readonly schema = walletKeySchema;
  readonly #keys: Keys;

  constructor(keys: Keys) {
    this.#keys = keys;
  }

  encode(publicKey: PublicKey): WalletKey {
    const key = this.#keys.encode(publicKey);
    return new WalletKey(encodeObject(this.schema, { key: Reference.fromBlob(key.object) }), key);
  }

  async read(object: TaggedObject, scope?: Reader): Promise<WalletKey> {
    const walletKey = new DataObject(object, this.schema);
    return new WalletKey(walletKey, await this.#keys.read(await readObject(walletKey.data.key, scope)));
  }
}
