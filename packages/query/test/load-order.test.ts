import { execFile } from "node:child_process";
import { readdir } from "node:fs/promises";
import { promisify } from "node:util";
import { test } from "vitest";

const sourceDirectory = new URL("../src/", import.meta.url);

test("the package loads with any of its modules imported first, but blobs.ts and objects.ts", async () => {
  // why: blobs.ts and objects.ts are left out, as the imports of each lead to the module that extends its class,
  // and the other modules import the classes from collection.ts.
  const names = (await readdir(sourceDirectory)).filter((name) => name !== "blobs.ts" && name !== "objects.ts");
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
