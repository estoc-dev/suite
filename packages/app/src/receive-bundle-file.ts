import { decodeBundle } from "@estoc/bundle";
import { Reference, type TaggedObject } from "@estoc/object";
import { bytes, link, schema } from "@estoc/schema";
import { actionOver, type InboundObject, ReceiveBundleTask } from "@estoc/task";

/**
 * must: perform this on a file that was handed over out of band, as the Inbound it records names
 * nothing that the file came by.
 */
export const receiveBundleFile = actionOver(
  schema("Receive Bundle File", { file: bytes() }),
  schema("Received Bundle File", { root: link<TaggedObject>(), inbound: link<InboundObject>() }),
  async ({ file }, tasks) => {
    const root = decodeBundle(file).rootOver(await tasks.reading());
    const inbound = await tasks.run(new ReceiveBundleTask(root));
    return { root: Reference.fromBlob(root), inbound: Reference.fromBlob(inbound) };
  },
);
