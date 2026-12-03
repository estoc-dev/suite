import { inject } from "vitest";
import { nodeDatabases } from "../src/node.ts";
import type { SqliteDatabases } from "../src/sqlite-backend.ts";
import { wasmMemoryDatabases } from "../src/wasm.ts";

declare module "vitest" {
  interface ProvidedContext {
    readonly sqlite: "node" | "wasm";
  }
}

const databases = inject("sqlite") === "node" ? nodeDatabases() : await wasmMemoryDatabases();

export const memoryDatabases = (): SqliteDatabases => databases;
