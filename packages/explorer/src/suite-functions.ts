import { mailboxServiceFunctions } from "@estoc/mailbox-service";
import { peopleFunctions } from "@estoc/people";
import { arrivalFunctions, FunctionTable } from "@estoc/store";

/** What a store runs to read `suiteLists` and what `suiteActions` read. */
export const suiteFunctions = new FunctionTable([...arrivalFunctions, ...peopleFunctions, ...mailboxServiceFunctions]);
