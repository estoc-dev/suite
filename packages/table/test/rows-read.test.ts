import { beforeEach, describe, vi } from "vitest";
import { describeRowsReadOf } from "../../query/test/rows-read.ts";
import { TableQueryable } from "../src/index.ts";
import { tableOf } from "../src/node-tables.ts";
import { growingTableOfEachThatCan, noTable, rebuiltTableOfEach } from "./table-choices.ts";

vi.mock(import("../src/node-tables.ts"), { spy: true });

beforeEach(() => {
  vi.mocked(tableOf).mockReset();
});

const describeRowsRead = () => describeRowsReadOf((store, functions) => new TableQueryable(store, functions));

describeRowsRead();

describe("where no collection has a table of its rows", () => {
  beforeEach(() => {
    vi.mocked(tableOf).mockImplementation(noTable);
  });
  describeRowsRead();
});

describe("where each collection that reads no group has a table of its rows that is rebuilt", () => {
  beforeEach(() => {
    vi.mocked(tableOf).mockImplementation(rebuiltTableOfEach);
  });
  describeRowsRead();
});

describe("where each collection that reads no group has a table of its rows, which grows where it can", () => {
  beforeEach(() => {
    vi.mocked(tableOf).mockImplementation(growingTableOfEachThatCan);
  });
  describeRowsRead();
});
