import {
  type Blob,
  blobsOf,
  type DataObject,
  encodeObject,
  type Link,
  LinkValue,
  Model,
  type Reader,
  readObject,
} from "@estoc/object";
import { type DataOf, link, type SecretData, schema, secretSchema } from "@estoc/schema";
import { distinctBlobsOf } from "./blobs.ts";
import { type CurveScheme, isCurveScheme } from "./key/curves.ts";
import { isSameKey } from "./key/interface.ts";
import type { Key, Keys } from "./key/keys.ts";
import { type Signer, SoftwareSigner } from "./signer.ts";

export const secretKeySchema = schema("Secret Key", { key: link(), secret: link() });

export type SecretKeyData = DataOf<typeof secretKeySchema>;

export class SecretKey extends Model<SecretKeyData> {
  readonly key: Key;
  readonly signer: Signer;
  readonly #secret: DataObject<SecretData>;

  constructor(object: DataObject<SecretKeyData>, key: Key, secret: DataObject<SecretData>) {
    super(object);
    if (object.data.key.link !== key.link) throw new Error(`${object.link} does not link to ${key.link} as its key`);
    if (object.data.secret.link !== secret.link)
      throw new Error(`${object.link} does not link to ${secret.link} as its secret`);
    const { scheme } = key;
    if (!isCurveScheme(scheme)) throw new Error(`the ${scheme.name} scheme is not one a curve signs in`);
    const signer = SoftwareSigner.fromSecretKey(scheme, secret.data.bytes);
    if (!isSameKey(signer.publicKey, key))
      throw new Error(`the secret ${object.link} links to is not that of ${key.link}`);
    this.key = key;
    this.signer = signer;
    this.#secret = secret;
  }

  get blobs(): readonly Blob[] {
    return distinctBlobsOf(this.object, [...blobsOf(this.#secret), ...this.key.blobs]);
  }
}

export class SecretKeys {
  readonly schema = secretKeySchema;
  readonly #keys: Keys;

  constructor(keys: Keys) {
    this.#keys = keys;
  }

  schemeNamed(name: string): CurveScheme | undefined {
    const scheme = this.#keys.schemeNamed(name);
    return scheme !== undefined && isCurveScheme(scheme) ? scheme : undefined;
  }

  generate(scheme: CurveScheme): SecretKey {
    return this.encode(scheme, scheme.curve.randomSecretKey());
  }

  encode(scheme: CurveScheme, secretKey: Uint8Array): SecretKey {
    const key = this.#keys.encode(SoftwareSigner.fromSecretKey(scheme, secretKey).publicKey);
    const secret = encodeObject(secretSchema, { bytes: secretKey });
    const object = encodeObject(this.schema, { key: new LinkValue(key.link), secret: new LinkValue(secret.link) });
    return new SecretKey(object, key, secret);
  }

  async read(link: Link<unknown>, reader: Reader): Promise<SecretKey> {
    const object = await readObject(reader, link, this.schema);
    return new SecretKey(
      object,
      await this.#keys.read(object.data.key.link, reader),
      await readObject(reader, object.data.secret.link, secretSchema),
    );
  }
}
