import { integer, schema } from "@estoc/schema";

export const halfCall = {
  parameters: schema("Half Parameters", { of: integer() }),
  result: schema("Half Result", { half: integer() }),
};

export const thirdCall = {
  parameters: schema("Third Parameters", { of: integer() }),
  result: schema("Third Result", { third: integer() }),
};
