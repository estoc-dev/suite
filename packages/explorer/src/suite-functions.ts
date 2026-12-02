import { mailboxServiceFunctions } from "@estoc/mailbox-service";
import { peopleFunctions } from "@estoc/people";
import { arrivalFunctions, FunctionTable } from "@estoc/store";

export const suiteFunctions = new FunctionTable([...arrivalFunctions, ...peopleFunctions, ...mailboxServiceFunctions]);
