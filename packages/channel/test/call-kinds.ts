import { integer, schema } from "@estoc/schema";

export const halfCall = {
  parameters: schema("Half Parameters", { dividend: integer() }),
  result: schema("Half Result", { half: integer() }),
};

export const thirdCall = {
  parameters: schema("Third Parameters", { dividend: integer() }),
  result: schema("Third Result", { third: integer() }),
};
