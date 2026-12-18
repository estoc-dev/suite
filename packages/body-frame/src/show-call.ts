import { integer, link, schema } from "@estoc/schema";

export const showCall = {
  parameters: schema("Show Parameters", { body: link() }),
  result: schema("Show Result", { height: integer() }),
};

export const showChannelName = "show";
