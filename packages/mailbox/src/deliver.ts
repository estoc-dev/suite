import { DataObject } from "@estoc/object";
import { link, schema } from "@estoc/schema";
import { unboundActionOver } from "@estoc/task";
import type { Options } from "./mailbox.ts";
import { Post } from "./post.ts";
import { dispatchSchema, type outboundSchema, type undeliveredDispatchSchema } from "./schema.ts";

/**
 * why: performed once, as a bundle that was handed to a mailbox is not taken back. A Dispatch whose delivery
 * ended with nothing recorded is so left with its request alone, and its bundle is sent again by a Dispatch that
 * follows it.
 */
export const deliver = unboundActionOver(
  schema("Deliver", { dispatch: link<DataObject<typeof dispatchSchema>>() }),
  schema("Sent Dispatch", {
    outcome: link<DataObject<typeof outboundSchema> | DataObject<typeof undeliveredDispatchSchema>>(),
  }),
  async (request, _reading, _clock, environment: Options) => {
    const dispatch = new DataObject(await request.readLinkedObject(request.data.dispatch.link), dispatchSchema);
    const outcome = await new Post(environment).deliver(dispatch);
    return { result: { outcome }, roots: [outcome] };
  },
)
  .taking("dispatch", dispatchSchema)
  .performedOnce();
