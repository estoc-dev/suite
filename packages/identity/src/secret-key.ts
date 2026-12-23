import { DataObject, encodeObject, Model, type Reader, Reference, readObject, type TaggedObject } from "@estoc/object";
import { link, schema, secretSchema } from "@estoc/schema";
import { type CurveScheme, isCurveScheme } from "./key/curves.ts";
import { isSameKey } from "./key/interface.ts";
import type { Key, Keys } from "./key/keys.ts";
import { type Signer, SoftwareSigner } from "./signer.ts";

export const secretKeySchema = schema("Secret Key", { key: link(), secret: link() });

export class SecretKey extends Model<typeof secretKeySchema> {
  readonly key: Key;
  readonly signer: Signer;

  constructor(object: DataObject<typeof secretKeySchema>, key: Key, secret: DataObject<typeof secretSchema>) {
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
    const object = encodeObject(this.schema, {
      key: Reference.fromBlob(key.object),
      secret: Reference.fromBlob(secret),
    });
    return new SecretKey(object, key, secret);
  }

  async read(object: TaggedObject, scope?: Reader): Promise<SecretKey> {
    const secretKey = new DataObject(object, this.schema);
    return new SecretKey(
      secretKey,
      await this.#keys.read(await readObject(secretKey.data.key, scope)),
      new DataObject(await readObject(secretKey.data.secret, scope), secretSchema),
    );
  }
}
