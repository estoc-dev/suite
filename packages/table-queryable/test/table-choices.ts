import { growingTableOf, type NodeTable, RebuiltTable, regroupedTableOf } from "../src/node-tables.ts";

type TableChoice = typeof import("../src/node-tables.ts").tableOf;

export const noTable: TableChoice = () => undefined;

export const rebuiltTableOfEach: TableChoice = (rows): NodeTable => new RebuiltTable(rows);

export const updatedTableOfEachThatCan: TableChoice = (rows): NodeTable =>
  regroupedTableOf(rows) ?? growingTableOf(rows) ?? new RebuiltTable(rows);
