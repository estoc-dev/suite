import { describe, expect, it } from "vitest";
import wabt from "wabt";
import { WasmFunction } from "../src/index.ts";

const { parseWat } = await wabt();

const compileModule = (text: string): Promise<WebAssembly.Module> =>
  WebAssembly.compile(new Uint8Array(parseWat("module.wat", text).toBinary({}).buffer));

// why: each allocation grows the memory by the pages it needs, so every parameter is written into a buffer that the
// allocation before it has not left attached.
const memoryAndAllocate = `
  (memory (export "memory") 0)
  (func (export "allocate") (param $length i32) (result i32)
    (i32.shl
      (memory.grow (i32.shr_u (i32.add (local.get $length) (i32.const 65535)) (i32.const 16)))
      (i32.const 16)))`;

const comparing = await compileModule(`(module ${memoryAndAllocate}
  (func (export "isEqual")
    (param $left i32) (param $leftLength i32) (param $right i32) (param $rightLength i32) (result i32)
    (local $index i32)
    (if (i32.ne (local.get $leftLength) (local.get $rightLength)) (then (return (i32.const 0))))
    (block $compared
      (loop $next
        (br_if $compared (i32.eq (local.get $index) (local.get $leftLength)))
        (if
          (i32.ne
            (i32.load8_u (i32.add (local.get $left) (local.get $index)))
            (i32.load8_u (i32.add (local.get $right) (local.get $index))))
          (then (return (i32.const 0))))
        (local.set $index (i32.add (local.get $index) (i32.const 1)))
        (br $next)))
    (i32.const 1)))`);

const bytesOf = (text: string) => new TextEncoder().encode(text);

describe("a function that compares two byte strings", () => {
  const isEqual = new WasmFunction(comparing, "isEqual");

  it("gives 1 for the same bytes", () => {
    expect(isEqual.call(bytesOf("estoc"), bytesOf("estoc"))).toBe(1);
  });

  it("gives 0 for bytes that differ", () => {
    expect(isEqual.call(bytesOf("estoc"), bytesOf("estod"))).toBe(0);
    expect(isEqual.call(bytesOf("estoc"), bytesOf("esto"))).toBe(0);
  });

  it("compares byte strings of no bytes", () => {
    expect(isEqual.call(new Uint8Array(), new Uint8Array())).toBe(1);
  });

  it("compares byte strings longer than a page of memory", () => {
    const long = new Uint8Array(200_000).fill(7);
    expect(isEqual.call(long, long.slice())).toBe(1);
    expect(isEqual.call(long, long.with(199_999, 8))).toBe(0);
  });
});

describe("a function that counts its calls in a global", () => {
  it("gives the same count each call", async () => {
    const counting = new WasmFunction(
      await compileModule(`(module ${memoryAndAllocate}
        (global $calls (mut i32) (i32.const 0))
        (func (export "countCalls") (result i32)
          (global.set $calls (i32.add (global.get $calls) (i32.const 1)))
          (global.get $calls)))`),
      "countCalls",
    );
    expect([counting.call(), counting.call(), counting.call()]).toEqual([1, 1, 1]);
  });
});

describe("a function that gives where its parameter is written", () => {
  it("is given memory that no earlier call has grown", async () => {
    const locating = new WasmFunction(
      await compileModule(`(module ${memoryAndAllocate}
        (func (export "pointerOf") (param $pointer i32) (param $length i32) (result i32) (local.get $pointer)))`),
      "pointerOf",
    );
    const page = new Uint8Array(65536);
    expect([locating.call(page), locating.call(page)]).toEqual([0, 0]);
  });
});

describe("a function that traps", () => {
  it("gives no result", async () => {
    const trapping = new WasmFunction(
      await compileModule(`(module ${memoryAndAllocate} (func (export "trap") (result i32) (unreachable)))`),
      "trap",
    );
    expect(() => trapping.call()).toThrow(WebAssembly.RuntimeError);
  });
});

describe("a function that gives no i32", () => {
  it.each([
    ["nothing", `(func (export "give"))`],
    ["an i64", `(func (export "give") (result i64) (i64.const 1))`],
  ])("gives no result when it gives %s", async (_, give) => {
    const giving = new WasmFunction(await compileModule(`(module ${memoryAndAllocate} ${give})`), "give");
    expect(() => giving.call()).toThrow("give gives no number");
  });
});

describe("a module", () => {
  it("is not read as a function when it declares an import", async () => {
    const importing = await compileModule(`(module
      (import "clock" "now" (func $now (result i32)))
      ${memoryAndAllocate}
      (func (export "now") (result i32) (call $now)))`);
    expect(() => new WasmFunction(importing, "now")).toThrow("imports clock.now");
  });

  it("is not read as a function it does not export", () => {
    expect(() => new WasmFunction(comparing, "verify")).toThrow("no function named verify");
  });

  it("is not read as a function when the name is that of another kind of export", async () => {
    const exportingGlobal = await compileModule(`(module ${memoryAndAllocate}
      (global (export "verify") i32 (i32.const 1)))`);
    expect(() => new WasmFunction(exportingGlobal, "verify")).toThrow("no function named verify");
  });

  it.each([
    ["memory", `(func (export "allocate") (param i32) (result i32) (i32.const 0))`],
    ["allocate", `(memory (export "memory") 1)`],
  ])("is not read as a function when it exports no %s", async (missing, rest) => {
    const module = await compileModule(`(module ${rest} (func (export "verify") (result i32) (i32.const 1)))`);
    expect(() => new WasmFunction(module, "verify")).toThrow(`named ${missing}`);
  });
});
