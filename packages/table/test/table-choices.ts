import { growingTableOf, type NodeTable, RebuiltTable } from "../src/node-tables.ts";

type TableChoice = typeof import("../src/node-tables.ts").tableOf;

export const noTable: TableChoice = () => undefined;

export const rebuiltTableOfEach: TableChoice = (rows): NodeTable => new RebuiltTable(rows);

export const growingTableOfEachThatCan: TableChoice = (rows): NodeTable =>
  growingTableOf(rows) ?? new RebuiltTable(rows);
