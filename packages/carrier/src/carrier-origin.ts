import { type DataObject, encodeObject } from "@estoc/object";
import { type OriginData, originSchema } from "./schemas.ts";

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

export class CarrierOrigin {
  readonly #origin: string;

  constructor(origin: string) {
    const url = new URL(origin);
    if (url.origin !== origin)
      throw new Error(`${origin} is not an origin, which is a scheme, a host and a port alone`);
    // why: plain http is for the client's own machine alone, as in development: an offer is not signed, so
    // only TLS says that an answer came from the origin.
    if (url.protocol !== "https:" && !(url.protocol === "http:" && LOOPBACK.has(url.hostname))) {
      throw new Error(`a carrier is reached over https, or over http on this machine, not at ${origin}`);
    }
    this.#origin = origin;
  }

  get object(): DataObject<OriginData> {
    return encodeObject(originSchema, { origin: this.#origin });
  }

  urlAt(pathname: string): URL {
    return new URL(pathname, this.#origin);
  }

  toString(): string {
    return this.#origin;
  }
}
