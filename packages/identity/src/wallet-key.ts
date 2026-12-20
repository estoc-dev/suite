import {
  type Blob,
  type DataObject,
  encodeObject,
  type Link,
  LinkValue,
  Model,
  type Reader,
  readObject,
} from "@estoc/object";
import { type DataOf, link, schema } from "@estoc/schema";
import { distinctBlobsOf } from "./blobs.ts";
import type { PublicKey } from "./key/interface.ts";
import type { Key, Keys } from "./key/keys.ts";

/**
 * - must: keep a Wallet Key private; it means something to that device alone.
 * - why: it does not name the wallet that holds the key, as the program finds the wallet by the
 *   public key the wallet gives.
 */
export const walletKeySchema = schema("Wallet Key", { key: link() });

export type WalletKeyData = DataOf<typeof walletKeySchema>;

export class WalletKey extends Model<WalletKeyData> {
  readonly key: Key;

  constructor(object: DataObject<WalletKeyData>, key: Key) {
    super(object);
    if (object.data.key.link !== key.link) throw new Error(`${object.link} does not link to ${key.link} as its key`);
    this.key = key;
  }

  get blobs(): readonly Blob[] {
    return distinctBlobsOf(this.object, this.key.blobs);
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
    return new WalletKey(encodeObject(this.schema, { key: new LinkValue(key.link) }), key);
  }

  async read(link: Link<unknown>, reader: Reader): Promise<WalletKey> {
    const object = await readObject(reader, link, this.schema);
    return new WalletKey(object, await this.#keys.read(object.data.key.link, reader));
  }
}
