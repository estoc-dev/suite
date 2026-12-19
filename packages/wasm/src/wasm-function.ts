const numberFrom = (value: unknown, source: string): number => {
  if (typeof value !== "number") throw new Error(`${source} gives no number`);
  return value;
};

/**
 * - must: the function of the module takes a pointer and a length for each byte string, in the order the caller gives
 *   them, and gives an i32. A host reads the kinds of a module's exports and not the signatures of its functions.
 * - must: the result depends on no bits of a NaN, on no relaxed SIMD instruction and on no limit of resources, which
 *   differ between hosts.
 */
export class WasmFunction {
  readonly #module: WebAssembly.Module;
  readonly #name: string;

  constructor(module: WebAssembly.Module, name: string) {
    const [imported] = WebAssembly.Module.imports(module);
    if (imported !== undefined)
      throw new Error(`the module imports ${imported.module}.${imported.name}, and a function is given no imports`);
    const kinds = new Map(WebAssembly.Module.exports(module).map((exported) => [exported.name, exported.kind]));
    for (const [exported, kind] of Object.entries({ memory: "memory", allocate: "function", [name]: "function" }))
      if (kinds.get(exported) !== kind) throw new Error(`the module exports no ${kind} named ${exported}`);
    this.#module = module;
    this.#name = name;
  }

  call(...parameters: Uint8Array[]): number {
    // why: an instance for each call, since its memory and globals would carry what one call writes into the next.
    const { memory, allocate, [this.#name]: exported } = new WebAssembly.Instance(this.#module).exports;
    // why: the constructor reads the kinds of these exports, and the type of an instance's exports does not carry them.
    if (!(memory instanceof WebAssembly.Memory) || typeof allocate !== "function" || typeof exported !== "function")
      throw new Error(`the module does not export memory, allocate and ${this.#name} as the constructor read them`);
    const result: unknown = exported(
      ...parameters.flatMap((bytes) => {
        const pointer = numberFrom(allocate(bytes.length), "allocate");
        // why: the buffer is read after each allocation, since a memory that grows detaches its earlier buffer.
        new Uint8Array(memory.buffer, pointer, bytes.length).set(bytes);
        return [pointer, bytes.length];
      }),
    );
    return numberFrom(result, this.#name);
  }
}
