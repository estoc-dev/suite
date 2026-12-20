import {
  type Blob,
  blobsOf,
  type DataObject,
  encodeObject,
  type Implementation,
  Implementations,
  type Link,
  Model,
  type Reader,
  type SchemaObject,
} from "@estoc/object";
import { type BytesItem, bytes, schema } from "@estoc/schema";
import type { PublicKey, Scheme } from "./interface.ts";

export type KeySchema = SchemaObject<{ readonly title: string; readonly fields: { readonly publicKey: BytesItem } }>;

export class Key extends Model<KeySchema> implements PublicKey {
  readonly scheme: Scheme;

  constructor(object: DataObject<KeySchema>, scheme: Scheme) {
    super(object);
    const { publicKey } = object.data;
    if (publicKey.length !== scheme.publicKeyLength)
      throw new Error(`a public key in ${scheme.name} is ${scheme.publicKeyLength} bytes, not ${publicKey.length}`);
    this.scheme = scheme;
  }

  get bytes(): Uint8Array {
    return this.object.data.publicKey;
  }

  get blobs(): readonly Blob[] {
    return blobsOf(this.object);
  }
}

interface KeyImplementation extends Implementation<Key, KeySchema> {
  readonly scheme: Scheme;
  read(object: DataObject<KeySchema>): Key;
}

/**
 * why: each scheme's key schema is titled with the scheme's name. Where two schemes take keys of one
 * shape, as ed25519 and solana-offchain do, that title is all that sets apart the objects of the same
 * bytes in the two schemes.
 */
export class Keys {
  readonly #implementations: Implementations<Key, KeyImplementation>;
  readonly #byScheme: ReadonlyMap<Scheme, KeyImplementation>;
  readonly #schemesByName: ReadonlyMap<string, Scheme>;

  constructor(schemes: readonly Scheme[]) {
    const implementations = schemes.map(
      (scheme): KeyImplementation => ({
        scheme,
        schema: schema(scheme.name, { publicKey: bytes() }),
        read: (object) => new Key(object, scheme),
      }),
    );
    this.#implementations = new Implementations(implementations);
    this.#byScheme = new Map(implementations.map((implementation) => [implementation.scheme, implementation]));
    this.#schemesByName = new Map(schemes.map((scheme) => [scheme.name, scheme]));
  }

  schemeNamed(name: string): Scheme | undefined {
    return this.#schemesByName.get(name);
  }

  verify(object: DataObject<KeySchema>): Key {
    const { link } = object.schema;
    const implementation = this.#implementations.implementationOf(link);
    if (implementation === undefined) throw new Error(`${link} is not a schema read here`);
    return implementation.read(object);
  }

  read(link: Link<unknown>, reader: Reader): Promise<Key> {
    return this.#implementations.read(link, reader);
  }

  encode({ scheme, bytes: publicKey }: PublicKey): Key {
    const implementation = this.#byScheme.get(scheme);
    if (implementation === undefined) throw new Error(`the ${scheme.name} scheme is not one written here`);
    return implementation.read(encodeObject(implementation.schema, { publicKey }));
  }
}
