import { describeRowsReadOf } from "../../query/test/rows-read.ts";
import { CollectionQueryable } from "../src/index.ts";

describeRowsReadOf((store, functions) => new CollectionQueryable(store, functions));
