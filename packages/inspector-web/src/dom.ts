export type Child = Node | string | false | undefined | readonly Child[];
type Attribute = string | boolean | undefined | ((event: Event) => void);

/**
 * - why: a string child is appended as text, so what a file holds is shown and not read as markup.
 * - must: pass a list as long as a file makes it as one array and not spread, since an engine takes
 *   only so many arguments in one call.
 */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attributes: Record<string, Attribute> | null = null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes ?? {})) {
    if (value === undefined || value === false) continue;
    if (typeof value === "function") node.addEventListener(name.slice(2).toLowerCase(), value);
    else node.setAttribute(name, value === true ? "" : value);
  }
  append(node, children);
  return node;
}

/**
 * must: give this only markup the page wrote itself, as it does to render a body; what a file holds
 * goes through `h`, which shows it as text.
 */
export function markup<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attributes: Record<string, Attribute> | null,
  html: string,
): HTMLElementTagNameMap[K] {
  const node = h(tag, attributes);
  node.innerHTML = html;
  return node;
}

/**
 * - why: what a view shows may yet be to read, so its place is in the page at once and is filled once that
 *   is read.
 * - must: give a task that does not reject.
 */
export function awaitedView(attributes: Record<string, Attribute> | null, childTask: Promise<Child>): HTMLElement {
  const node = h("div", attributes);
  void childTask.then((child) => append(node, child));
  return node;
}

function append(node: HTMLElement, child: Child): void {
  if (child === false || child === undefined) return;
  if (typeof child === "string" || child instanceof Node) node.append(child);
  else for (const each of child) append(node, each);
}

export const mono = (text: string, className = "") => h("span", { class: `mono ${className}`.trimEnd() }, text);

export const muted = (text: string) => h("span", { class: "muted" }, text);
