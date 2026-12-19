const requireNumber = (value: unknown, source: string): number => {
  if (typeof value !== "number") throw new Error(`${source} gives no number`);
  return value;
};

/**
 * - must: the function of the module takes a pointer and a length for each byte string, in the order the caller gives
 *   them, and gives an i32. A host reads the kinds of a module's exports and not the signatures of its functions.
 * - must: allocate takes a length as an i32 and gives, as an i32, a pointer to that many bytes of the memory. Until the
 *   function starts, later allocations give none of those bytes again and leave what is written in them.
 * - must: the result depends on no bits of a NaN, on no relaxed SIMD instruction and on no limit of resources, which
 *   differ between hosts.
 */
export class WasmFunction {
  readonly #module: WebAssembly.Module;
  readonly #name: string;

  constructor(module: WebAssembly.Module, name: string) {
    const [firstImport] = WebAssembly.Module.imports(module);
    if (firstImport !== undefined)
      throw new Error(
        `the module imports ${firstImport.module}.${firstImport.name}, and a function is given no imports`,
      );
    const kinds = new Map(WebAssembly.Module.exports(module).map((descriptor) => [descriptor.name, descriptor.kind]));
    for (const [exportName, kind] of [
      ["memory", "memory"],
      ["allocate", "function"],
      [name, "function"],
    ] as const)
      if (kinds.get(exportName) !== kind) throw new Error(`the module exports no ${kind} named ${exportName}`);
    this.#module = module;
    this.#name = name;
  }

  call(...parameters: Uint8Array[]): number {
    // why: an instance for each call, since its memory and globals would carry what one call writes into the next.
    const { memory, allocate, [this.#name]: target } = new WebAssembly.Instance(this.#module).exports;
    // why: the constructor reads the kinds of these exports, and the type of an instance's exports does not carry them.
    if (!(memory instanceof WebAssembly.Memory) || typeof allocate !== "function" || typeof target !== "function")
      throw new Error(`the module does not export memory, allocate and ${this.#name} as the constructor read them`);
    const result: unknown = target(
      ...parameters.flatMap((bytes) => {
        // why: a module reads a pointer as an unsigned address, and an i32 reaches JavaScript as a signed number.
        const pointer = requireNumber(allocate(bytes.length), "allocate") >>> 0;
        // why: the buffer is read after each allocation, since a memory that grows detaches its earlier buffer.
        new Uint8Array(memory.buffer, pointer, bytes.length).set(bytes);
        return [pointer, bytes.length];
      }),
    );
    return requireNumber(result, this.#name);
  }
}
