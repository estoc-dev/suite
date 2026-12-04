import { type EncodedObject, encodeObject } from "@estoc/object";
import { type OriginData, originSchema } from "../schemas.ts";

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

export class ServiceOrigin {
  readonly #origin: string;

  constructor(origin: string) {
    const url = new URL(origin);
    if (url.origin !== origin)
      throw new Error(`${origin} is not an origin, which is a scheme, a host and a port alone`);
    // why: plain http is for the client's own machine alone, as in development: on first contact the
    // origin is what makes a Service the service's, and only TLS says that an answer came from it.
    if (url.protocol !== "https:" && !(url.protocol === "http:" && LOOPBACK.has(url.hostname))) {
      throw new Error(`a service is reached over https, or over http on this machine, not at ${origin}`);
    }
    this.#origin = origin;
  }

  get object(): EncodedObject<OriginData> {
    return encodeObject(originSchema, { origin: this.#origin });
  }

  urlAt(pathname: string): URL {
    return new URL(pathname, this.#origin);
  }

  toString(): string {
    return this.#origin;
  }
}
