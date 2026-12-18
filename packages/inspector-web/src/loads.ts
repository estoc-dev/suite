import { fetchFile, Load, readFile } from "./page.ts";

export class Loads {
  readonly #loads = new Map<string, Load>();

  readFile(file: Pick<File, "name" | "arrayBuffer">): Load {
    return this.#hold(new Load({ kind: "reading", name: file.name }, readFile(file)));
  }

  fetchFile(bundleUrl: string): Load {
    return this.#hold(new Load({ kind: "fetching", name: bundleUrl }, fetchFile(bundleUrl), bundleUrl));
  }

  findLoad(key: unknown): Load | undefined {
    return typeof key === "string" ? this.#loads.get(key) : undefined;
  }

  #hold(load: Load): Load {
    this.#loads.set(load.key, load);
    return load;
  }
}
