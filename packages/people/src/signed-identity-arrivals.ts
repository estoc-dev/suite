import { signedIdentitySchema } from "@estoc/identity";
import { earliestArrivalsOf } from "@estoc/store";

/** must: the function table of a store that reads this index holds the `arrivalFunctions` of `@estoc/store`. */
export const signedIdentityArrivals = earliestArrivalsOf(signedIdentitySchema);
