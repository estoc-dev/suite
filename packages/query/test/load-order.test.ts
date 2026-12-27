import { execFile } from "node:child_process";
import { readdir } from "node:fs/promises";
import { promisify } from "node:util";
import { test } from "vitest";

const sourceDirectory = new URL("../src/", import.meta.url);

test("the package loads with any of its modules imported first, but query.ts and object-query.ts", async () => {
  const names = (await readdir(sourceDirectory)).filter((name) => name !== "query.ts" && name !== "object-query.ts");
  const hrefOf = (name: string) => JSON.stringify(new URL(name, sourceDirectory).href);
  await Promise.all(
    names.map((name) =>
      promisify(execFile)(process.execPath, [
        "--input-type=module",
        "--eval",
        `await import(${hrefOf(name)}); await import(${hrefOf("index.ts")});`,
      ]),
    ),
  );
});
