import { inject } from "vitest";
import { nodeDatabases } from "../src/node.ts";
import type { SqliteDatabases } from "../src/sqlite-backend.ts";
import { wasmDatabases } from "../src/wasm.ts";

declare module "vitest" {
  interface ProvidedContext {
    readonly sqlite: "node" | "wasm";
  }
}

/** Both in memory, on the connection of the project the test runs in. */
export const memoryDatabases: () => SqliteDatabases = { node: nodeDatabases, wasm: wasmDatabases }[inject("sqlite")];
