import { peopleFunctions } from "@estoc/people";
import { FunctionTable } from "@estoc/store";

/** What a store runs to read `suiteLists` and what `suiteActions` read. */
export const suiteFunctions = new FunctionTable(peopleFunctions);
