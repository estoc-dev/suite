import { describe, expect, it } from "vitest";
import wabt from "wabt";
import { WasmFunction } from "../src/index.ts";

const { parseWat } = await wabt();

const compileModule = (text: string): Promise<WebAssembly.Module> =>
  WebAssembly.compile(new Uint8Array(parseWat("module.wat", text).toBinary({}).buffer));

const memoryGrownByEachAllocation = `
  (memory (export "memory") 0)
  (func (export "allocate") (param $length i32) (result i32)
    (i32.shl
      (memory.grow (i32.shr_u (i32.add (local.get $length) (i32.const 65535)) (i32.const 16)))
      (i32.const 16)))`;

const comparisonModule = await compileModule(`(module ${memoryGrownByEachAllocation}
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

const encodeText = (text: string) => new TextEncoder().encode(text);

describe("a function that compares two byte strings", () => {
  const isEqual = new WasmFunction(comparisonModule, "isEqual");

  it("gives 1 for the same bytes", () => {
    expect(isEqual.call(encodeText("estoc"), encodeText("estoc"))).toBe(1);
  });

  it("gives 0 for bytes that differ", () => {
    expect(isEqual.call(encodeText("estoc"), encodeText("estod"))).toBe(0);
    expect(isEqual.call(encodeText("estoc"), encodeText("esto"))).toBe(0);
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
    const countCalls = new WasmFunction(
      await compileModule(`(module ${memoryGrownByEachAllocation}
        (global $calls (mut i32) (i32.const 0))
        (func (export "countCalls") (result i32)
          (global.set $calls (i32.add (global.get $calls) (i32.const 1)))
          (global.get $calls)))`),
      "countCalls",
    );
    expect([countCalls.call(), countCalls.call(), countCalls.call()]).toEqual([1, 1, 1]);
  });
});

describe("a function that gives where its parameter is written", () => {
  it("is given memory that no earlier call has grown", async () => {
    const locateParameter = new WasmFunction(
      await compileModule(`(module ${memoryGrownByEachAllocation}
        (func (export "locateParameter") (param $pointer i32) (param $length i32) (result i32) (local.get $pointer)))`),
      "locateParameter",
    );
    const page = new Uint8Array(65536);
    expect([locateParameter.call(page), locateParameter.call(page)]).toEqual([0, 0]);
  });
});

describe("a function that traps", () => {
  it("gives no result", async () => {
    const trap = new WasmFunction(
      await compileModule(`(module ${memoryGrownByEachAllocation} (func (export "trap") (result i32) (unreachable)))`),
      "trap",
    );
    expect(() => trap.call()).toThrow(WebAssembly.RuntimeError);
  });
});

describe("a function whose parameter is allocated in the upper half of the address space", () => {
  it("reads what the caller gives", async () => {
    const firstByte = new WasmFunction(
      await compileModule(`(module
        (memory (export "memory") 32769)
        (global $top (mut i32) (i32.const ${32769 * 65536}))
        (func (export "allocate") (param $length i32) (result i32)
          (global.set $top (i32.sub (global.get $top) (local.get $length)))
          (global.get $top))
        (func (export "firstByte") (param $pointer i32) (param $length i32) (result i32)
          (i32.load8_u (local.get $pointer))))`),
      "firstByte",
    );
    expect(firstByte.call(Uint8Array.of(7))).toBe(7);
  });
});

describe("a call", () => {
  it.each([
    ["nothing", `(func (export "give"))`],
    ["an i64", `(func (export "give") (result i64) (i64.const 1))`],
  ])("throws when the function gives %s", async (_, functionText) => {
    const give = new WasmFunction(
      await compileModule(`(module ${memoryGrownByEachAllocation} ${functionText})`),
      "give",
    );
    expect(() => give.call()).toThrow("give gives no number");
  });
});

describe("a module", () => {
  it("is not read as a function when it declares an import", async () => {
    const importingModule = await compileModule(`(module
      (import "clock" "now" (func $now (result i32)))
      ${memoryGrownByEachAllocation}
      (func (export "now") (result i32) (call $now)))`);
    expect(() => new WasmFunction(importingModule, "now")).toThrow("imports clock.now");
  });

  it("is not read as a function it does not export", () => {
    expect(() => new WasmFunction(comparisonModule, "verify")).toThrow("no function named verify");
  });

  it("is not read as a function when the name is that of another kind of export", async () => {
    const globalModule = await compileModule(`(module ${memoryGrownByEachAllocation}
      (global (export "verify") i32 (i32.const 1)))`);
    expect(() => new WasmFunction(globalModule, "verify")).toThrow("no function named verify");
  });

  it.each([
    [
      "a function",
      `(memory (export "heap") 1)
       (func (export "allocate") (param i32) (result i32) (i32.const 0))
       (func (export "memory") (result i32) (memory.size))`,
      "no memory named memory",
    ],
    ["a memory", memoryGrownByEachAllocation, "no function named memory"],
  ])("is not read as a function named memory when its memory export is %s", async (_, fields, message) => {
    const module = await compileModule(`(module ${fields})`);
    expect(() => new WasmFunction(module, "memory")).toThrow(message);
  });

  it.each([
    ["memory", `(func (export "allocate") (param i32) (result i32) (i32.const 0))`],
    ["allocate", `(memory (export "memory") 1)`],
  ])("is not read as a function when it exports no %s", async (missing, rest) => {
    const module = await compileModule(`(module ${rest} (func (export "verify") (result i32) (i32.const 1)))`);
    expect(() => new WasmFunction(module, "verify")).toThrow(`named ${missing}`);
  });
});
