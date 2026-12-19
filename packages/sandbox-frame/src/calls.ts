import { integer, link, schema } from "@estoc/schema";

export const showCall = {
  parameters: schema("Show Parameters", { body: link() }),
  result: schema("Show Result", {}),
};

export const showChannelName = "show";

export const setHeightCall = {
  parameters: schema("Set Height Parameters", { height: integer() }),
  result: schema("Set Height Result", {}),
};

export const heightChannelName = "height";

export const passDragCall = {
  parameters: schema("Pass Drag Parameters", {}),
  result: schema("Pass Drag Result", {}),
};

export const dragChannelName = "drag";
