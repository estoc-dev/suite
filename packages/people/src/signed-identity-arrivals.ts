import { signedIdentitySchema } from "@estoc/identity";
import { earliestArrivalsOf } from "@estoc/store";

export const signedIdentityArrivals = earliestArrivalsOf(signedIdentitySchema);
