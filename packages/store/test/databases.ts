import { inject } from "vitest";
import { nodeDatabases } from "../src/node.ts";
import type { SqliteDatabases } from "../src/sqlite-backend.ts";
import { wasmDatabases } from "../src/wasm.ts";

declare module "vitest" {
  interface ProvidedContext {
    readonly sqlite: "node" | "wasm";
  }
}

const databases = inject("sqlite") === "node" ? nodeDatabases() : await wasmDatabases();

export const memoryDatabases = (): SqliteDatabases => databases;
