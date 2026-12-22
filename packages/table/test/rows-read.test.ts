import { beforeEach, describe, vi } from "vitest";
import { describeRowsReadOf } from "../../query/test/rows-read.ts";
import { memoryDatabase } from "../../store/test/databases.ts";
import { TableQueryable } from "../src/index.ts";
import { tableOf } from "../src/node-tables.ts";
import { noTable, rebuiltTableOfEach, updatedTableOfEachThatCan } from "./table-choices.ts";

vi.mock(import("../src/node-tables.ts"), { spy: true });

beforeEach(() => {
  vi.mocked(tableOf).mockReset();
});

const describeRowsRead = () =>
  describeRowsReadOf((store, functions) => new TableQueryable(store, memoryDatabase(), functions));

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

describe("where each collection that reads no group has a table of its rows, which is not rebuilt where it need not be", () => {
  beforeEach(() => {
    vi.mocked(tableOf).mockImplementation(updatedTableOfEachThatCan);
  });
  describeRowsRead();
});
