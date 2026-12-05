import { mailboxSchema } from "@estoc/mailbox";
import { signaturesHonoredAsOfArrivalAmong, verifiedSignaturesOf } from "@estoc/people";
import { type Collection, linkedBlob, memberObjectOf } from "@estoc/store";
import { cardSchema } from "./card.ts";

const card = memberObjectOf(cardSchema);
const mailbox = memberObjectOf(mailboxSchema);

/**
 * - why: by the signatures honored as of when each came and not by the ones honored now, so a card
 *   stays listed after its identity takes out the key that signed it.
 * - why: a Card that another store made may link to anything under `mailbox`, and the rows joined to a
 *   Mailbox there leave out a Card that links to something else.
 * - must: the function table of a store that reads these rows holds the `peopleFunctions` of
 *   `@estoc/people` and the `arrivalFunctions` of `@estoc/store`.
 */
export function honoredCardsAmong(collection: Collection) {
  return signaturesHonoredAsOfArrivalAmong(verifiedSignaturesOf(cardSchema, collection))
    .rowsJoinedAt(
      "object",
      linkedBlob.rowsTaking(cardSchema, { name: card.field("name"), mailbox: card.field("mailbox") }),
    )
    .rowsJoinedAt(
      "mailbox",
      linkedBlob.rowsTaking(mailboxSchema, { key: mailbox.field("key"), transport: mailbox.field("transport") }),
    );
}
