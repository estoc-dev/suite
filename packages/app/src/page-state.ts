export interface PageState<T> {
  /** must: give the same object for as long as nothing changed, as what shows a state takes another object for a change. */
  readonly current: T;
  readonly subscribe: (onChange: () => void) => () => void;
}

export class HeldState<T> implements PageState<T> {
  readonly #listeners = new Set<() => void>();
  #current: T;

  constructor(current: T) {
    this.#current = current;
  }

  get current(): T {
    return this.#current;
  }

  set current(next: T) {
    this.#current = next;
    for (const onChange of this.#listeners) onChange();
  }

  get isObserved(): boolean {
    return this.#listeners.size > 0;
  }

  readonly subscribe = (onChange: () => void): (() => void) => {
    this.#listeners.add(onChange);
    return () => {
      this.#listeners.delete(onChange);
    };
  };
}

export function combineStates<A, B, C>(
  first: PageState<A>,
  second: PageState<B>,
  combine: (first: A, second: B) => C,
): PageState<C> {
  let combination: { readonly first: A; readonly second: B; readonly value: C } | undefined;
  return {
    get current() {
      const parts = { first: first.current, second: second.current };
      if (combination === undefined || combination.first !== parts.first || combination.second !== parts.second)
        combination = { ...parts, value: combine(parts.first, parts.second) };
      return combination.value;
    },
    subscribe(onChange) {
      const endings = [first.subscribe(onChange), second.subscribe(onChange)];
      return () => {
        for (const end of endings) end();
      };
    },
  };
}
