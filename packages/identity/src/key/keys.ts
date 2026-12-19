import {
  type DataObject,
  encodeObject,
  type Implementation,
  Implementations,
  type Link,
  type Reader,
} from "@estoc/object";
import { bytes, schema } from "@estoc/schema";
import { distinctBlobsOf } from "../blobs.ts";
import type { KeyData, KeyObject, PublicKey, Scheme } from "./interface.ts";

interface KeyImplementation extends Implementation<KeyObject, KeyData> {
  readonly scheme: Scheme;
  read(object: DataObject<KeyData>): KeyObject;
}

/**
 * why: each scheme's key schema is titled with the scheme's name. Where two schemes take keys of one
 * shape, as ed25519 and solana-offchain do, that title is all that sets apart the objects of the same
 * bytes in the two schemes.
 */
export class Keys {
  readonly #implementations: Implementations<KeyObject, KeyImplementation>;
  readonly #byScheme: ReadonlyMap<Scheme, KeyImplementation>;
  readonly #schemesByName: ReadonlyMap<string, Scheme>;

  constructor(schemes: readonly Scheme[]) {
    const implementations = schemes.map(
      (scheme): KeyImplementation => ({
        scheme,
        schema: schema(scheme.name, { publicKey: bytes() }),
        read(object) {
          const { publicKey } = object.data;
          if (publicKey.length !== scheme.publicKeyLength)
            throw new Error(
              `a public key in ${scheme.name} is ${scheme.publicKeyLength} bytes, not ${publicKey.length}`,
            );
          return { link: object.link, scheme, bytes: publicKey, blobs: distinctBlobsOf(object) };
        },
      }),
    );
    this.#implementations = new Implementations(implementations);
    this.#byScheme = new Map(implementations.map((implementation) => [implementation.scheme, implementation]));
    this.#schemesByName = new Map(schemes.map((scheme) => [scheme.name, scheme]));
  }

  schemeNamed(name: string): Scheme | undefined {
    return this.#schemesByName.get(name);
  }

  verify(object: DataObject<KeyData>): KeyObject {
    const { link } = object.schema;
    const implementation = this.#implementations.implementationOf(link);
    if (implementation === undefined) throw new Error(`${link} is not a schema read here`);
    return implementation.read(object);
  }

  read(link: Link<unknown>, reader: Reader): Promise<KeyObject> {
    return this.#implementations.read(link, reader);
  }

  encode({ scheme, bytes: publicKey }: PublicKey): KeyObject {
    const implementation = this.#byScheme.get(scheme);
    if (implementation === undefined) throw new Error(`the ${scheme.name} scheme is not one written here`);
    return implementation.read(encodeObject(implementation.schema, { publicKey }));
  }
}
