import { inject } from "vitest";
import { nodeMemoryDatabase } from "../src/node.ts";
import type { SqliteDatabase } from "../src/sqlite.ts";
import { wasmMemoryDatabase } from "../src/wasm.ts";

declare module "vitest" {
  interface ProvidedContext {
    readonly sqlite: "node" | "wasm";
  }
}

const database = inject("sqlite") === "node" ? nodeMemoryDatabase() : await wasmMemoryDatabase();

export const memoryDatabase = (): SqliteDatabase => database;
