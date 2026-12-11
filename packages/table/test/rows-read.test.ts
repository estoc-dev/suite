import { describeRowsReadOf } from "../../query/test/rows-read.ts";
import { TableQueryable } from "../src/index.ts";

describeRowsReadOf((store, functions) => new TableQueryable(store, functions));
