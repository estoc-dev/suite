import { encodeMarkdownBody, markdownBodySchema } from "@estoc/blog";
import { ed25519, loadIdentity, SoftwareSigner, signatureSchema } from "@estoc/identity";
import { Blob, encodeObject, type Link, Reference, schemaRoot, setOf, type ValueMap } from "@estoc/object";
import { array, boolean, bytes, integer, link, optional, schema, set, string, unixMilliseconds } from "@estoc/schema";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { readClosureBlobs } from "../../identity/test/fixtures.ts";
import { type ExplorerSource, showApp } from "../src/app.tsx";
import {
  ascendingBy,
  entriesOf,
  entrySchema,
  type GivenAction,
  listOf,
  type ObjectPair,
  sourceHolding,
  sourceOf,
  sourceWithActions,
  sourceWithLinks,
  sourceWithSnapshots,
} from "./fixtures.ts";

function show(source: ExplorerSource, root = document.createElement("div")): HTMLElement {
  document.body.append(root);
  const reactRoot = showApp(root, source, "");
  onTestFinished(() => {
    reactRoot.unmount();
    root.remove();
  });
  return root;
}

let historyEntryCount = 0;
const historyEntry = () => ({ id: String(historyEntryCount++) });

const navigation = Object.assign(new EventTarget(), { currentEntry: historyEntry() });
vi.stubGlobal("navigation", navigation);
let loadedEntry = navigation.currentEntry;
const openedEntries = new Map<string, { id: string }>();

function navigate(url: string, sameDocument: boolean): NavigationInterceptHandler[] {
  const handlers: NavigationInterceptHandler[] = [];
  const intercept = ({ handler }: NavigationInterceptOptions) => handler && handlers.push(handler);
  navigation.dispatchEvent(Object.assign(new Event("navigate"), { destination: { url, sameDocument }, intercept }));
  return handlers;
}

/** why: the address and the entry change before the handlers run, as a browser runs them once it has changed both. */
async function showEntry(fragment: string, entry: { id: string }): Promise<void> {
  location.hash = fragment;
  navigation.currentEntry = entry;
  await Promise.all(navigate(location.href, true).map((handler) => handler()));
}

function open(fragment: string): Promise<void> {
  const entry = historyEntry();
  openedEntries.set(fragment, entry);
  return showEntry(fragment, entry);
}

const goBackTo = (fragment: string) => showEntry(fragment, openedEntries.get(fragment) ?? loadedEntry);

function gate(): { permissionToRead: Promise<void>; open: () => void } {
  let open = () => {};
  const permissionToRead = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { permissionToRead, open };
}

function finishOf(promise: Promise<void>): { promise: Promise<void>; isFinished: boolean } {
  const finish = { promise, isFinished: false };
  void promise.then(() => {
    finish.isFinished = true;
  });
  return finish;
}

/** why: one task is long enough for the page to settle on what it can show without another read. */
const turn = () => new Promise((resolve) => setTimeout(resolve));

/** why: long enough for the page to commit a place that a navigation names, which takes it more than one task. */
const pause = () => new Promise((resolve) => setTimeout(resolve, 50));

const textsOf = (root: HTMLElement, selector: string) =>
  Array.from(root.querySelectorAll(selector), (node) => node.textContent);

const cellsOf = (root: HTMLElement) =>
  Array.from(root.querySelectorAll("tbody tr"), (row) => Array.from(row.children, (cell) => cell.textContent));

const hrefsOf = (root: HTMLElement, selector: string) =>
  Array.from(root.querySelectorAll(selector), (node) => [node.textContent, node.getAttribute("href")]);

function type(root: HTMLElement, field: string, text: string): void {
  const input = root.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[aria-label="${field}"]`);
  if (input === null) throw new Error(`the page has no input for ${field}`);
  // why: set as a browser sets what is typed, as React tells of no change where the value is set the way the page
  // sets it.
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")?.set?.call(input, text);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

const typedIn = (root: HTMLElement) =>
  Array.from(root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea"), (input) => [
    input.getAttribute("aria-label"),
    input.value,
  ]);

const perform = (root: HTMLElement) => root.querySelector("form")?.requestSubmit();

const greetingSchema = schema("Greeting", { text: string(), to: link() });

const greet: GivenAction = {
  requestSchema: schema("Greet", { words: string(), to: link(), others: array(link()) }),
  resultSchema: greetingSchema,
  targetSchemas: { to: entrySchema },
  perform: async ({ words, to }) => ({ result: { text: `${words}!`, ...(to !== undefined && { to }) }, commits: [] }),
};

const tick: GivenAction = {
  requestSchema: schema("Tick", {}),
  resultSchema: schema("Ticked", {}),
  perform: async () => ({ result: {}, commits: [] }),
};

const placeOf = ({ requestSchema }: GivenAction) => `#action=${encodeURIComponent(requestSchema.link)}`;

function closing(source: ExplorerSource): { source: ExplorerSource; close: () => void } {
  let isClosed = false;
  const whileOpen =
    <A extends unknown[], R>(call: (...given: A) => Promise<R>) =>
    async (...given: A): Promise<R> => {
      if (isClosed) throw new Error("the channel is closed");
      return call(...given);
    };
  return {
    source: sourceWithSnapshots(
      {
        get: whileOpen(source.get),
        readBlob: whileOpen(source.readBlob),
        lists: whileOpen(source.lists),
        snapshot: whileOpen(source.snapshot),
        snapshotAt: source.snapshotAt,
        actions: whileOpen(source.actions),
        performEncoded: whileOpen(source.performEncoded),
      },
      (snapshot) => ({
        ...snapshot,
        page: whileOpen(snapshot.page),
        objectsOf: whileOpen(snapshot.objectsOf),
        sourcesOf: whileOpen(snapshot.sourcesOf),
        schemas: whileOpen(snapshot.schemas),
      }),
    ),
    close: () => {
      isClosed = true;
    },
  };
}

beforeEach(() => {
  location.hash = "";
  loadedEntry = historyEntry();
  navigation.currentEntry = loadedEntry;
  openedEntries.clear();
});

describe("the page", () => {
  it("shows the first list of the runtime while the fragment names none, with a link to each list", async () => {
    const root = show(sourceOf(listOf("Entries", entriesOf(3)), listOf("Others", [])));
    await vi.waitFor(() => expect(cellsOf(root)).toHaveLength(3));
    expect(textsOf(root, "h1")).toEqual(["Entries"]);
    expect(hrefsOf(root, ".places a")).toEqual([
      ["Entries", "#list=Entries"],
      ["Others", "#list=Others"],
      ["Schemas", "#schemas"],
      ["Actions", "#actions"],
    ]);
    expect(textsOf(root, ".places [aria-current]")).toEqual(["Entries"]);
  });

  it("shows a column for each field of the row schema and a row for each row of the page, in the order of the list", async () => {
    const root = show(sourceOf(listOf("Entries", entriesOf(3))));
    await vi.waitFor(() => expect(cellsOf(root)).toHaveLength(3));
    expect(textsOf(root, "th")).toEqual(["to", "name", "count"]);
    expect(cellsOf(root)).toEqual([
      ["", "entry 0", "0"],
      ["", "entry 1", "1"],
      ["", "entry 2", "2"],
    ]);
    expect(textsOf(root, ".turns")).toEqual(["Rows 1 to 3 of 3"]);
  });

  it("shows an integer as the instant that the format of its column says it is", async () => {
    const arrivalSchema = schema("Arrival", { name: string(), at: unixMilliseconds() });
    const root = show(sourceOf(listOf("Arrivals", [{ name: "first", at: 1763078400000 }], [], arrivalSchema)));
    await vi.waitFor(() => expect(cellsOf(root)).toEqual([["2025-11-14T00:00:00.000Z", "first"]]));
  });

  it.each([
    ["an array", array],
    ["a set", set],
  ])("shows each item of %s as the instant that the format of the items says it is", async (_, holding) => {
    const visitSchema = schema("Visit", { seen: holding(unixMilliseconds()), counts: holding(integer()) });
    const root = show(sourceOf(listOf("Visits", [{ seen: [0, 1763078400000], counts: [0, 1] }], [], visitSchema)));
    await vi.waitFor(() =>
      expect(textsOf(root, "tbody li")).toEqual(["1970-01-01T00:00:00.000Z", "2025-11-14T00:00:00.000Z", "0", "1"]),
    );
  });

  it("shows the list the fragment names, from the place it names, with links to the pages beside it", async () => {
    location.hash = "#list=Others&from=120";
    const root = show(sourceOf(listOf("Entries", []), listOf("Others", entriesOf(200))));
    await vi.waitFor(() => expect(cellsOf(root)).toHaveLength(50));
    expect(textsOf(root, "h1")).toEqual(["Others"]);
    expect(cellsOf(root)[0]).toEqual(["", "entry 120", "120"]);
    expect(hrefsOf(root, ".turns a")).toEqual([
      ["Previous", "#list=Others&from=70&revision=200"],
      ["Next", "#list=Others&from=170&revision=200"],
    ]);
    expect(textsOf(root, ".turns .muted")).toEqual(["Rows 121 to 170 of 200"]);
  });

  it("shows another page once the fragment names it", async () => {
    const root = show(sourceOf(listOf("Entries", entriesOf(120)), listOf("Others", entriesOf(1))));
    await vi.waitFor(() => expect(cellsOf(root)[0]).toEqual(["", "entry 0", "0"]));
    await open("#list=Entries&from=70");
    expect(cellsOf(root)[0]).toEqual(["", "entry 70", "70"]);
    await open("#list=Others");
    expect(cellsOf(root)).toEqual([["", "entry 0", "0"]]);
    expect(textsOf(root, ".places [aria-current]")).toEqual(["Others"]);
  });

  it("says how a list is ordered", async () => {
    const root = show(
      sourceOf(
        listOf("Sorted", entriesOf(2), ascendingBy("name", "count")),
        listOf("Newest", entriesOf(2), [{ field: "count", isDescending: true }, ...ascendingBy("name")]),
        listOf("Unsorted", []),
      ),
    );
    await vi.waitFor(() => expect(cellsOf(root)[0]).toEqual(["entry 0", "0", ""]));
    expect(textsOf(root, "main > .note")).toEqual(["Sorted by name, count."]);
    await open("#list=Newest");
    expect(textsOf(root, "main > .note")).toEqual(["Sorted by count (descending), name."]);
    await open("#list=Unsorted");
    expect(textsOf(root, "main > .note")).toEqual(["Sorted by no field."]);
    expect(textsOf(root, ".card")).toEqual(["The page has no rows."]);
    expect(textsOf(root, ".turns")).toEqual(["0 rows"]);
  });

  it("shows a value of each type a field can be", async () => {
    const valuesSchema = schema("Values", {
      a: string(),
      b: boolean(),
      c: bytes(),
      d: array(string()),
      e: set(integer()),
    });
    const targetBlob = new Blob(new Uint8Array([1]));
    const target = targetBlob.link;
    const values = {
      a: "<b>text</b>",
      b: true,
      c: new Uint8Array([1, 255]),
      d: ["one", "two"],
      e: setOf([1, 2]),
    };
    const root = show(
      sourceOf(
        listOf("Values", [values], [], valuesSchema),
        listOf("Entries", [{ name: "linked", count: 1, to: Reference.fromBlob(targetBlob) }]),
      ),
    );
    await vi.waitFor(() => expect(cellsOf(root)).toEqual([["<b>text</b>", "true", "2 bytes 01ff", "onetwo", "12"]]));
    expect(textsOf(root, "td li")).toEqual(["one", "two", "1", "2"]);
    await open("#list=Entries");
    expect(cellsOf(root)).toEqual([[target, "linked", "1"]]);
    expect(root.querySelector("td [title]")?.getAttribute("title")).toBe(target);
    expect(hrefsOf(root, "td a")).toEqual([[target, `#${target}`]]);
  });

  it("shows the blob the fragment names in place of a list, and the list again once the fragment names it", async () => {
    const entry = encodeObject(entrySchema, { name: "alone", count: 7 });
    location.hash = `#${entry.link}`;
    const root = show(sourceHolding(sourceOf(listOf("Entries", entriesOf(1))), entry, entrySchema, schemaRoot));
    await vi.waitFor(() =>
      expect(textsOf(root, "tbody tr")).toEqual(['name"alone"string', "count7integer", "toleft outlink · optional"]),
    );
    expect(textsOf(root, "h1")).toEqual(["Blob"]);
    expect(textsOf(root, ".head .title")).toEqual(["Entry"]);
    expect(textsOf(root, ".places a")).toEqual(["Entries", "Schemas", "Actions"]);
    expect(textsOf(root, ".places [aria-current]")).toEqual([]);
    await open("#list=Entries");
    expect(cellsOf(root)).toEqual([["", "entry 0", "0"]]);
    expect(textsOf(root, ".places [aria-current]")).toEqual(["Entries"]);
  });

  it("shows another blob once the fragment names it", async () => {
    const [first, second] = [
      encodeObject(entrySchema, { name: "first", count: 1 }),
      new Blob(Uint8Array.of(0, 10, 255)),
    ];
    location.hash = `#${first.link}`;
    const root = show(sourceHolding(sourceOf(), first, second, entrySchema, schemaRoot));
    await vi.waitFor(() => expect(textsOf(root, ".head dd")[0]).toBe(first.link));
    await open(`#${second.link}`);
    expect(textsOf(root, ".head dd")).toEqual([second.link, "3 bytes"]);
  });

  it("keeps the place it shows, and says that it reads the store, until the place a navigation names is read", async () => {
    const entry = encodeObject(entrySchema, { name: "alone", count: 7 });
    const source = sourceHolding(sourceOf(listOf("Entries", entriesOf(1))), entry, entrySchema, schemaRoot);
    const reading = gate();
    const root = show({
      ...source,
      async readBlob(link) {
        if (link === entry.link) await reading.permissionToRead;
        return source.readBlob(link);
      },
    });
    await vi.waitFor(() => expect(textsOf(root, "h1")).toEqual(["Entries"]));
    const opened = open(`#${entry.link}`);
    await vi.waitFor(() => expect(textsOf(root, "[role=status]")).toEqual(["Reading the store."]));
    expect(textsOf(root, "h1")).toEqual(["Entries"]);
    reading.open();
    await opened;
    expect(textsOf(root, "h1")).toEqual(["Blob"]);
    expect(root.querySelector("[role=status]")).toBeNull();
  });

  it("finishes a navigation to the place it is reading only when the place is shown", async () => {
    const entry = encodeObject(entrySchema, { name: "alone", count: 7 });
    const source = sourceHolding(sourceOf(listOf("Entries", entriesOf(1))), entry, entrySchema, schemaRoot);
    const reading = gate();
    const root = show({
      ...source,
      async readBlob(link) {
        if (link === entry.link) await reading.permissionToRead;
        return source.readBlob(link);
      },
    });
    await vi.waitFor(() => expect(textsOf(root, "h1")).toEqual(["Entries"]));
    void open(`#${entry.link}`);
    await vi.waitFor(() => expect(textsOf(root, "[role=status]")).toEqual(["Reading the store."]));
    const again = finishOf(open(`#${entry.link}`));
    await turn();
    expect(again.isFinished).toBe(false);
    reading.open();
    await again.promise;
    expect(textsOf(root, "h1")).toEqual(["Blob"]);
  });

  it("finishes a navigation to the place it shows only once a frame of the place that is still reading is done", async () => {
    const body = encodeMarkdownBody("a *word*");
    const root = show(sourceHolding(sourceOf(listOf("Entries", entriesOf(1))), body, markdownBodySchema, schemaRoot));
    await vi.waitFor(() => expect(textsOf(root, "h1")).toEqual(["Entries"]));
    void open(`#${body.link}`);
    await vi.waitFor(() => expect(root.querySelectorAll("iframe")).toHaveLength(1));
    const again = finishOf(open(`#${body.link}`));
    await pause();
    expect(again.isFinished).toBe(false);
    expect(textsOf(root, ".band")).toEqual(["Being read by this page as the body of a post"]);
    await open("#list=Entries");
    await again.promise;
  });

  it("finishes a navigation made before the first place is read only when the place it names is shown", async () => {
    const entry = encodeObject(entrySchema, { name: "alone", count: 7 });
    const source = sourceHolding(sourceOf(listOf("Entries", entriesOf(3))), entry, entrySchema, schemaRoot);
    const reading = gate();
    location.hash = `#${entry.link}`;
    const root = show({
      ...source,
      async lists() {
        await reading.permissionToRead;
        return source.lists();
      },
    });
    const back = finishOf(open(""));
    await turn();
    expect(back.isFinished).toBe(false);
    expect(textsOf(root, "main")).toEqual(["Reading the store."]);
    reading.open();
    await back.promise;
    expect(cellsOf(root)).toHaveLength(3);
  });

  it("finishes a navigation made before the lists are read once it shows why they were not", async () => {
    const reading = gate();
    const root = show({
      ...sourceOf(),
      async lists() {
        await reading.permissionToRead;
        throw new Error("the channel is closed");
      },
    });
    const opened = open("#list=Entries");
    reading.open();
    await opened;
    expect(textsOf(root, "main [role=alert]")).toEqual(["the channel is closed"]);
  });

  it("shows the place of a navigation made as soon as the page says that it reads the store", async () => {
    location.hash = "#list=Others";
    const root = document.createElement("div");
    let opened: Promise<void> | undefined;
    new MutationObserver((_, observer) => {
      observer.disconnect();
      opened = open("#list=Entries");
    }).observe(root, { childList: true });
    show(sourceOf(listOf("Entries", entriesOf(3)), listOf("Others", [])), root);
    await vi.waitFor(() => expect(opened).toBeDefined());
    await opened;
    expect(textsOf(root, "h1")).toEqual(["Entries"]);
    expect(cellsOf(root)).toHaveLength(3);
  });

  it("leaves a navigation to another document to the browser", async () => {
    const root = show(sourceOf(listOf("Entries", entriesOf(1))));
    await vi.waitFor(() => expect(textsOf(root, "h1")).toEqual(["Entries"]));
    expect(navigate("https://estoc.dev/", false)).toEqual([]);
  });

  it("says that it reads the store until the first place is read", async () => {
    const root = show({ ...sourceOf(), lists: () => new Promise(() => {}) });
    expect(textsOf(root, "main")).toEqual(["Reading the store."]);
  });

  it("shows why a blob was not read", async () => {
    location.hash = `#${new Blob(Uint8Array.of(1)).link}`;
    const root = show({ ...sourceOf(), readBlob: () => Promise.reject(new Error("the channel is closed")) });
    await vi.waitFor(() => expect(textsOf(root, "main [role=alert]")).toEqual(["the channel is closed"]));
  });

  it("shows the schema that the rows of a list are written to, which the store does not hold, and why a blob that neither holds was not read", async () => {
    location.hash = `#${entrySchema.link}`;
    const root = show(sourceOf(listOf("Entries", entriesOf(1))));
    await vi.waitFor(() => expect(textsOf(root, ".head dd")[0]).toBe(entrySchema.link));
    expect(textsOf(root, "tbody tr")[0]).toBe('title"Entry"');
    const absent = new Blob(Uint8Array.of(1)).link;
    await open(`#${absent}`);
    expect(textsOf(root, "main [role=alert]")).toEqual([`no blob is given for ${absent}`]);
  });

  it("shows the schema that the rows of a list are written to where the actions are not read", async () => {
    location.hash = `#${entrySchema.link}`;
    const root = show({
      ...sourceOf(listOf("Entries", entriesOf(1))),
      actions: () => Promise.reject(new Error("database is locked")),
    });
    await vi.waitFor(() => expect(textsOf(root, "tbody tr")[0]).toBe('title"Entry"'));
    expect(textsOf(root, "main [role=alert]")).toEqual([]);
  });

  it("shows nothing where a row leaves out a field, whatever every object inherits under its name", async () => {
    const vehicleSchema = schema("Vehicle", { name: string(), constructor: optional(string()) });
    const vehicles: ValueMap[] = [{ name: "One" }, { name: "Two", constructor: "Factory" }];
    const root = show(sourceOf(listOf("Vehicles", vehicles, ascendingBy("name"), vehicleSchema)));
    await vi.waitFor(() =>
      expect(cellsOf(root)).toEqual([
        ["One", ""],
        ["Two", "Factory"],
      ]),
    );
  });

  it("shows the page a link beside a page led to as the list was on that page, once more rows are written", async () => {
    const list = listOf("Entries", entriesOf(120));
    location.hash = "#list=Entries&from=20";
    const root = show(sourceOf(list));
    const next = "#list=Entries&from=70&revision=120";
    await vi.waitFor(() => expect(hrefsOf(root, ".turns a")[1]).toEqual(["Next", next]));
    list.rows.push(...entriesOf(180).slice(120));
    await open(next);
    expect(textsOf(root, ".turns .muted")).toEqual(["Rows 71 to 120 of 120"]);
    expect(cellsOf(root)[0]).toEqual(["", "entry 70", "70"]);
    expect(hrefsOf(root, ".turns a")).toEqual([["Previous", "#list=Entries&from=20&revision=120"]]);
    await open("#list=Entries&from=70");
    expect(textsOf(root, ".turns .muted")).toEqual(["Rows 71 to 120 of 180"]);
    expect(hrefsOf(root, ".turns a")[1]).toEqual(["Next", "#list=Entries&from=120&revision=180"]);
  });

  it("says that the runtime gives no list of the name the fragment holds", async () => {
    location.hash = "#list=Nothing";
    const root = show(sourceOf(listOf("Entries", entriesOf(1))));
    await vi.waitFor(() => expect(textsOf(root, "main")).toEqual(["The runtime gives no list of that name."]));
  });

  it("shows why a page was not read, and the next page once the fragment names one that is", async () => {
    const root = show(
      sourceWithSnapshots(sourceOf(listOf("Entries", entriesOf(120))), (snapshot) => ({
        ...snapshot,
        page: (list, start, limit) =>
          start === 0 ? Promise.reject(new Error("the channel is closed")) : snapshot.page(list, start, limit),
      })),
    );
    await vi.waitFor(() => expect(textsOf(root, "main [role=alert]")).toEqual(["the channel is closed"]));
    expect(textsOf(root, ".places a")).toEqual(["Entries", "Schemas", "Actions"]);
    await open("#list=Entries&from=70");
    expect(cellsOf(root)[0]).toEqual(["", "entry 70", "70"]);
    expect(textsOf(root, "[role=alert]")).toEqual([]);
  });

  it("shows why a page was not read in place of the page shown before it", async () => {
    const root = show(
      sourceWithSnapshots(sourceOf(listOf("Entries", entriesOf(120))), (snapshot) => ({
        ...snapshot,
        page: (list, start, limit) =>
          start === 0 ? snapshot.page(list, start, limit) : Promise.reject(new Error("the channel is closed")),
      })),
    );
    await vi.waitFor(() => expect(cellsOf(root)).toHaveLength(50));
    await open("#list=Entries&from=70");
    expect(textsOf(root, "main [role=alert]")).toEqual(["the channel is closed"]);
    expect(cellsOf(root)).toEqual([]);
  });

  it("shows why the lists were not read in place of them and of the list, and leads to the schemas and the actions", async () => {
    const root = show({ ...sourceOf(), lists: () => Promise.reject(new Error("the channel is closed")) });
    await vi.waitFor(() => expect(textsOf(root, ".places [role=alert]")).toEqual(["the channel is closed"]));
    expect(textsOf(root, "main [role=alert]")).toEqual(["the channel is closed"]);
    expect(textsOf(root, ".places a")).toEqual(["Schemas", "Actions"]);
  });
});

describe("the page of the actions", () => {
  it("shows each action of the runtime with a link to its page, the fields it takes and what it gives", async () => {
    location.hash = "#actions";
    const root = show(sourceWithActions(sourceOf(listOf("Entries", entriesOf(1))), greet, tick));
    await vi.waitFor(() => expect(textsOf(root, "h1")).toEqual(["Actions"]));
    expect(cellsOf(root)).toEqual([
      ["Greet", "to, words, others", "Greeting"],
      ["Tick", "", "Ticked"],
    ]);
    expect(hrefsOf(root, "td a")).toEqual([
      ["Greet", placeOf(greet)],
      ["Tick", placeOf(tick)],
    ]);
    expect(textsOf(root, ".places [aria-current]")).toEqual(["Actions"]);
  });

  it("lists the actions again after a read of them that failed, and reads them once from then on", async () => {
    location.hash = "#actions";
    const source = sourceWithActions(sourceOf(listOf("Entries", entriesOf(1))), greet, tick);
    const actions = vi.spyOn(source, "actions").mockRejectedValueOnce(new Error("database is locked"));
    const root = show(source);
    await vi.waitFor(() => expect(textsOf(root, "[role=alert]")).toEqual(["database is locked"]));
    await open("#list=Entries");
    await vi.waitFor(() => expect(textsOf(root, "h1")).toEqual(["Entries"]));
    await open("#actions");
    await vi.waitFor(() => expect(cellsOf(root).map(([title]) => title)).toEqual(["Greet", "Tick"]));
    await open(placeOf(greet));
    await vi.waitFor(() => expect(textsOf(root, "h1")).toEqual(["Greet"]));
    expect(actions).toHaveBeenCalledTimes(2);
  });

  it("says that the runtime lists no action", async () => {
    location.hash = "#actions";
    const root = show(sourceOf());
    await vi.waitFor(() => expect(textsOf(root, ".card")).toEqual(["The runtime lists no action."]));
  });
});

describe("the page of an action", () => {
  const entry = encodeObject(entrySchema, { name: "alone", count: 7 });
  const otherBlob = new Blob(Uint8Array.of(1));
  const other = otherBlob.link;
  const fragmentFilledWith = (link: string) => `${placeOf(greet)}&field=to&link=${encodeURIComponent(link)}`;

  it("shows an input for each field of the request schema, with its type and the schema its links are to", async () => {
    location.hash = placeOf(greet);
    const root = show(sourceWithActions(sourceOf(), greet, tick));
    await vi.waitFor(() => expect(textsOf(root, "h1")).toEqual(["Greet"]));
    expect(textsOf(root, ".head .title")).toEqual(["Greet", "Greeting"]);
    expect(hrefsOf(root, ".head a")).toEqual([
      [greet.requestSchema.link, `#${greet.requestSchema.link}`],
      [greetingSchema.link, `#${greetingSchema.link}`],
    ]);
    await vi.waitFor(() =>
      expect(cellsOf(root)).toEqual([
        ["to", "The store holds no object that fits Entry.", "link · to Entry"],
        ["words", "", "string"],
        ["others", "Separate links with spaces or new lines.", "array of link"],
      ]),
    );
    expect(typedIn(root)).toEqual([
      ["to", ""],
      ["words", ""],
      ["others", ""],
    ]);
    expect(hrefsOf(root, "tbody a")).toEqual([["Entry", `#${entrySchema.link}`]]);
    expect(textsOf(root, ".places [aria-current]")).toEqual([]);
  });

  it("leads by each link of the form to the schema it names, though the store holds none of them", async () => {
    location.hash = placeOf(greet);
    const root = show(sourceWithActions(sourceOf(), greet, tick));
    await vi.waitFor(() => expect(textsOf(root, "h1")).toEqual(["Greet"]));
    const schemaLinks = hrefsOf(root, ".head a, tbody a");
    expect(schemaLinks.map(([title]) => title)).toEqual([greet.requestSchema.link, greetingSchema.link, "Entry"]);
    const shownTitles: (string | undefined)[] = [];
    for (const [, href] of schemaLinks) {
      await open(href ?? "");
      shownTitles.push(textsOf(root, "tbody tr")[0]);
    }
    expect(shownTitles).toEqual(['title"Greet"', 'title"Greeting"', 'title"Entry"']);
  });

  it("shows a schema of an action, which the store does not hold, where the page is loaded at its link, and no object that fits it", async () => {
    location.hash = `#${greetingSchema.link}`;
    const root = show(sourceWithActions(sourceOf(), greet, tick));
    await vi.waitFor(() => expect(textsOf(root, "tbody tr")[0]).toBe('title"Greeting"'));
    await open(`#objects=${encodeURIComponent(greetingSchema.link)}`);
    expect(textsOf(root, "h1")).toEqual(["Objects"]);
    expect(textsOf(root, "section .note")).toEqual(["The page has no objects."]);
  });

  it("leads to the schema of what the action gives after the source closes, and shows why what links to it was not read", async () => {
    location.hash = placeOf(greet);
    const { source, close } = closing(sourceWithActions(sourceOf(), greet, tick));
    const root = show(source);
    await vi.waitFor(() => expect(textsOf(root, "h1")).toEqual(["Greet"]));
    close();
    await open(`#${greetingSchema.link}`);
    expect(textsOf(root, "tbody tr")[0]).toBe('title"Greeting"');
    expect(textsOf(root, "section:last-of-type .problem")).toEqual(["the channel is closed"]);
  });

  it("shows the schemas of what the action gives and takes where the lists are not read", async () => {
    location.hash = `#${greetingSchema.link}`;
    const root = show({
      ...sourceWithActions(sourceOf(), greet, tick),
      lists: () => Promise.reject(new Error("database is locked")),
    });
    await vi.waitFor(() => expect(textsOf(root, "tbody tr")[0]).toBe('title"Greeting"'));
    await open(`#${greet.requestSchema.link}`);
    expect(textsOf(root, "tbody tr")[0]).toBe('title"Greet"');
    expect(textsOf(root, "main [role=alert]")).toEqual([]);
    expect(textsOf(root, ".places [role=alert]")).toEqual(["database is locked"]);
  });

  it("has the runtime perform the action on what was typed, shows the result and the commits, and leads to the object the result links to", async () => {
    location.hash = placeOf(greet);
    const commits = [entry.link, other];
    const root = show(
      sourceHolding(
        sourceWithActions(sourceOf(), {
          ...greet,
          perform: async (request) => ({ ...(await greet.perform(request)), commits }),
        }),
        entry,
        entrySchema,
        schemaRoot,
      ),
    );
    await vi.waitFor(() => expect(textsOf(root, "h1")).toEqual(["Greet"]));
    type(root, "words", "good day");
    type(root, "to", entry.link);
    perform(root);
    const result = encodeObject(greetingSchema, { text: "good day!", to: Reference.fromBlob(entry) });
    await vi.waitFor(() => expect(textsOf(root, "section .head dd")[0]).toBe(result.link));
    expect(textsOf(root, "h2")).toEqual(["Result", "Commits"]);
    expect(textsOf(root, "section tbody tr")).toEqual([`to${entry.link}link`, 'text"good day!"string']);
    expect(hrefsOf(root, "section tbody a")).toEqual([[entry.link, `#${entry.link}`]]);
    expect(hrefsOf(root, ".commits a")).toEqual([
      [entry.link, `#${entry.link}`],
      [other, `#${other}`],
    ]);
    expect(textsOf(root, "[role=alert]")).toEqual([]);
    await open(`#${entry.link}`);
    expect(textsOf(root, "h1")).toEqual(["Blob"]);
    expect(textsOf(root, ".head .title")).toEqual(["Entry"]);
  });

  it("shows the result of an action with no read of the source", async () => {
    location.hash = placeOf(greet);
    const { source, close } = closing(
      sourceHolding(
        sourceWithActions(sourceOf(), {
          ...greet,
          async perform(request) {
            close();
            return { ...(await greet.perform(request)), commits: [other] };
          },
        }),
        entry,
        entrySchema,
        schemaRoot,
      ),
    );
    const performed = vi.spyOn(source, "performEncoded");
    const root = show(source);
    await vi.waitFor(() => expect(textsOf(root, "h1")).toEqual(["Greet"]));
    type(root, "words", "good day");
    type(root, "to", entry.link);
    perform(root);
    await vi.waitFor(() => expect(textsOf(root, "section tbody tr")).toContain('text"good day!"string'));
    expect(textsOf(root, "section .head .title")).toEqual(["Greeting"]);
    expect(hrefsOf(root, ".commits a")).toEqual([[other, `#${other}`]]);
    expect(textsOf(root, "[role=alert]")).toEqual([]);
    expect(performed).toHaveBeenCalledTimes(1);
  });

  it("shows the commits while it reads the blobs that it reads the result as a signature by", async () => {
    const { identities, signatures, signedIdentities } = loadIdentity([ed25519]);
    const signer = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(1));
    const identity = identities.encode(signer.publicKey, { at: 1763078400000 });
    const signedIdentity = await signedIdentities.sign(identity, signer);
    const signature = await signatures.sign(entry, signer, signedIdentity);
    const sign: GivenAction = {
      requestSchema: schema("Sign", {}),
      resultSchema: signatureSchema,
      perform: async () => ({
        result: {
          ...signature.object.data,
          signedIdentity: new Reference(signedIdentity.link),
          object: new Reference(entry.link),
        },
        commits: [other],
      }),
    };
    location.hash = placeOf(sign);
    const reading = gate();
    let isPerformed = false;
    const held = sourceHolding(
      sourceOf(),
      ...(await readClosureBlobs(signedIdentity.object)),
      entry,
      entrySchema,
      schemaRoot,
    );
    const source = {
      ...held,
      async get(asked: Link<unknown>) {
        if (isPerformed) await reading.permissionToRead;
        return held.get(asked);
      },
    };
    const root = show(
      sourceWithActions(source, {
        ...sign,
        async perform(request) {
          isPerformed = true;
          return sign.perform(request);
        },
      }),
    );
    await vi.waitFor(() => expect(textsOf(root, "h1")).toEqual(["Sign"]));
    perform(root);
    await vi.waitFor(() => expect(textsOf(root, "h2")).toEqual(["Result", "Commits"]));
    expect(textsOf(root, "section .note")).toEqual(["Reading the result."]);
    expect(hrefsOf(root, ".commits a")).toEqual([[other, `#${other}`]]);
    reading.open();
    await vi.waitFor(() =>
      expect(textsOf(root, ".card > .reading > .band")).toEqual(["Read by this page as a signature"]),
    );
    expect(textsOf(root, "section .note")).not.toContain("Reading the result.");
  });

  it("says that an action which committed nothing did so", async () => {
    location.hash = placeOf(tick);
    const root = show(sourceWithActions(sourceOf(), tick));
    await vi.waitFor(() => expect(textsOf(root, "h1")).toEqual(["Tick"]));
    expect(root.querySelector("form table")).toBeNull();
    perform(root);
    await vi.waitFor(() => expect(textsOf(root, "section .note")).toContain("The action committed nothing."));
  });

  it("shows why the action failed in place of a result, and the result of the request after it", async () => {
    location.hash = placeOf(greet);
    const root = show(sourceHolding(sourceWithActions(sourceOf(), greet), entry, entrySchema, schemaRoot));
    await vi.waitFor(() => expect(textsOf(root, "h1")).toEqual(["Greet"]));
    type(root, "words", "good day");
    type(root, "to", "nowhere");
    perform(root);
    await vi.waitFor(() =>
      expect(textsOf(root, "[role=alert]")).toEqual(['the field to takes a link, which "nowhere" is not']),
    );
    expect(textsOf(root, "h2")).toEqual([]);
    type(root, "to", entry.link);
    perform(root);
    await vi.waitFor(() => expect(textsOf(root, "h2")).toEqual(["Result", "Commits"]));
    expect(textsOf(root, "[role=alert]")).toEqual([]);
  });

  it("says that the runtime is performing the action until it replies, and takes no other request till then", async () => {
    location.hash = placeOf(tick);
    const performing = gate();
    const performed = vi.fn(async () => {
      await performing.permissionToRead;
      return { result: {}, commits: [] };
    });
    const root = show(sourceWithActions(sourceOf(), { ...tick, perform: performed }));
    await vi.waitFor(() => expect(textsOf(root, "h1")).toEqual(["Tick"]));
    perform(root);
    await vi.waitFor(() => expect(textsOf(root, ".perform")).toEqual(["PerformThe runtime is performing it."]));
    expect(root.querySelector("button")?.disabled).toBe(true);
    performing.open();
    await vi.waitFor(() => expect(textsOf(root, "h2")).toEqual(["Result", "Commits"]));
    expect(textsOf(root, ".perform")).toEqual(["Perform"]);
    expect(root.querySelector("button")?.disabled).toBe(false);
    expect(performed).toHaveBeenCalledTimes(1);
  });

  it("keeps what was typed and the result of an action while another place is shown", async () => {
    location.hash = placeOf(greet);
    const root = show(
      sourceHolding(sourceWithActions(sourceOf(), greet, tick), entry, entrySchema, schemaRoot, otherBlob),
    );
    await vi.waitFor(() => expect(textsOf(root, "h1")).toEqual(["Greet"]));
    type(root, "words", "good day");
    type(root, "to", entry.link);
    type(root, "others", `${other}\n${entry.link}`);
    perform(root);
    await vi.waitFor(() => expect(textsOf(root, "h2")).toEqual(["Result", "Commits"]));
    await open(`#${entry.link}`);
    expect(textsOf(root, "h1")).toEqual(["Blob"]);
    await open(placeOf(greet));
    expect(typedIn(root)).toEqual([
      ["to", entry.link],
      ["words", "good day"],
      ["others", `${other}\n${entry.link}`],
    ]);
    await vi.waitFor(() => expect(textsOf(root, "section tbody tr")).toContain('text"good day!"string'));
  });

  it("shows the form, what was typed and the result again after the source closes", async () => {
    location.hash = "#actions";
    const { source, close } = closing(
      sourceHolding(sourceWithActions(sourceOf(), greet, tick), entry, entrySchema, schemaRoot),
    );
    const root = show(source);
    await vi.waitFor(() => expect(textsOf(root, "h1")).toEqual(["Actions"]));
    await open(placeOf(greet));
    type(root, "words", "good day");
    type(root, "to", entry.link);
    perform(root);
    await vi.waitFor(() => expect(textsOf(root, "section tbody tr")).toContain('text"good day!"string'));
    await open(`#${entry.link}`);
    expect(textsOf(root, "h1")).toEqual(["Blob"]);
    close();
    await open(placeOf(greet));
    expect(textsOf(root, "h1")).toEqual(["Greet"]);
    expect(typedIn(root)).toContainEqual(["words", "good day"]);
    await vi.waitFor(() => expect(textsOf(root, "section tbody tr")).toContain('text"good day!"string'));
    expect(textsOf(root, "[role=alert]")).toEqual([]);
    await open("#actions");
    expect(cellsOf(root).map(([title]) => title)).toEqual(["Greet", "Tick"]);
  });

  it("shows the form of another action once the fragment names it, with what was typed for that one", async () => {
    location.hash = placeOf(greet);
    const farewell = { ...greet, requestSchema: schema("Farewell", { words: string(), to: link() }) };
    const root = show(sourceHolding(sourceWithActions(sourceOf(), greet, farewell), entry, entrySchema, schemaRoot));
    await vi.waitFor(() => expect(textsOf(root, "h1")).toEqual(["Greet"]));
    type(root, "words", "good day");
    type(root, "to", entry.link);
    perform(root);
    await vi.waitFor(() => expect(textsOf(root, "h2")).toEqual(["Result", "Commits"]));
    await open(placeOf(farewell));
    expect(textsOf(root, "h1")).toEqual(["Farewell"]);
    expect(typedIn(root)).toEqual([
      ["to", ""],
      ["words", ""],
    ]);
    expect(textsOf(root, "h2")).toEqual([]);
    type(root, "words", "so long");
    await open(placeOf(greet));
    expect(typedIn(root)).toContainEqual(["words", "good day"]);
    await open(placeOf(farewell));
    expect(typedIn(root)).toContainEqual(["words", "so long"]);
  });

  it("says that the runtime lists no action for a request schema that none of them takes", async () => {
    location.hash = placeOf(tick);
    const root = show(sourceWithActions(sourceOf(), greet));
    await vi.waitFor(() =>
      expect(textsOf(root, "main")).toEqual([
        "The runtime lists no action that takes a request written to that schema.",
      ]),
    );
  });

  it("lists the objects held that a field takes, and sets the field to the one that is used", async () => {
    location.hash = placeOf(greet);
    const another = encodeObject(entrySchema, { name: "another", count: 8 });
    const objects = [entry.link, another.link];
    const root = show(
      sourceHolding(
        sourceWithActions(
          sourceWithLinks(sourceOf(), {
            objects: [[greetingSchema.link, other], ...objects.map((object) => [entrySchema.link, object] as const)],
          }),
          greet,
        ),
        entry,
        another,
      ),
    );
    await vi.waitFor(() => expect(hrefsOf(root, ".candidates a")).toEqual(objects.map((link) => [link, `#${link}`])));
    expect(textsOf(root, ".candidates button")).toEqual(["Use", "Use"]);
    expect(textsOf(root, ".remaining")).toEqual([]);
    type(root, "to", "somewhere");
    type(root, "words", "good day");
    root.querySelectorAll<HTMLButtonElement>(".candidates button")[1]?.click();
    await vi.waitFor(() => expect(typedIn(root)).toContainEqual(["to", another.link]));
    perform(root);
    await vi.waitFor(() => expect(textsOf(root, "section tbody tr")).toContain(`to${another.link}link`));
    expect(typedIn(root)).toContainEqual(["words", "good day"]);
  });

  it("finishes a navigation back to the form only once it shows the objects held that a field takes", async () => {
    location.hash = placeOf(greet);
    const source = sourceHolding(
      sourceWithActions(sourceWithLinks(sourceOf(), { objects: [[entrySchema.link, entry.link]] }), greet),
      entry,
      entrySchema,
      schemaRoot,
    );
    const reading = gate();
    let isHeldBack = false;
    const root = show(
      sourceWithSnapshots(source, (snapshot) => ({
        ...snapshot,
        async objectsOf(...asked) {
          if (isHeldBack) await reading.permissionToRead;
          return snapshot.objectsOf(...asked);
        },
      })),
    );
    await vi.waitFor(() => expect(textsOf(root, ".candidates a")).toEqual([entry.link]));
    await open(`#${entry.link}`);
    isHeldBack = true;
    const back = goBackTo(placeOf(greet)).then(() => textsOf(root, ".candidates a"));
    await pause();
    expect(textsOf(root, "h1")).toEqual(["Blob"]);
    reading.open();
    expect(await back).toEqual([entry.link]);
  });

  it("adds an object that is used to a field of links, after what is typed for it", async () => {
    const gather = { ...greet, targetSchemas: { others: entrySchema } };
    location.hash = placeOf(gather);
    const root = show(
      sourceWithActions(
        sourceWithLinks(sourceOf(), {
          objects: [
            [entrySchema.link, entry.link],
            [entrySchema.link, other],
          ],
        }),
        gather,
      ),
    );
    await vi.waitFor(() => expect(textsOf(root, ".candidates button")).toEqual(["Add", "Add"]));
    const [first, second] = root.querySelectorAll<HTMLButtonElement>(".candidates button");
    first?.click();
    await vi.waitFor(() => expect(typedIn(root)).toContainEqual(["others", entry.link]));
    second?.click();
    await vi.waitFor(() => expect(typedIn(root)).toContainEqual(["others", `${entry.link}\n${other}`]));
  });

  it("leads to the page of the objects it counted where more are held than it lists, whatever was written since", async () => {
    location.hash = placeOf(greet);
    const objects = Array.from({ length: 12 }, (_, at) => new Blob(Uint8Array.of(at)).link);
    const holding = (...held: readonly Link<unknown>[]) =>
      sourceWithLinks(sourceHolding(sourceOf(), entrySchema, schemaRoot), {
        objects: held.map((object): ObjectPair => [entrySchema.link, object]),
      });
    let source = holding(...objects);
    const root = show(
      sourceWithActions(
        {
          ...source,
          snapshot: () => source.snapshot(),
          snapshotAt: (revision: number) => source.snapshotAt(revision),
        },
        greet,
      ),
    );
    await vi.waitFor(() => expect(textsOf(root, ".remaining")).toEqual(["The first 10 of 12 objects."]));
    expect(textsOf(root, ".candidates a")).toEqual(objects.slice(0, 10));
    const place = `#objects=${encodeURIComponent(entrySchema.link)}&revision=12`;
    expect(hrefsOf(root, ".remaining a")).toEqual([["12 objects", place]]);
    source = holding(...objects, new Blob(Uint8Array.of(12)).link);
    await open(place);
    expect(textsOf(root, "h1")).toEqual(["Objects"]);
    expect(textsOf(root, ".sources a")).toEqual(objects);
  });

  it("shows why the objects were not read under the field, and performs on what is typed", async () => {
    location.hash = placeOf(greet);
    const source = sourceHolding(sourceWithActions(sourceOf(), greet), entry, entrySchema, schemaRoot);
    const root = show(
      sourceWithSnapshots(source, (snapshot) => ({
        ...snapshot,
        objectsOf: () => Promise.reject(new Error("database is locked")),
      })),
    );
    await vi.waitFor(() => expect(textsOf(root, "tbody .problem")).toEqual(["database is locked"]));
    expect(textsOf(root, "[role=alert]")).toEqual([]);
    type(root, "words", "good day");
    type(root, "to", entry.link);
    perform(root);
    await vi.waitFor(() => expect(textsOf(root, "section tbody tr")).toContain('text"good day!"string'));
  });

  it("fills in the field that the fragment names each time a link leads to it, and keeps what is typed for the others", async () => {
    const prefilledFragment = `${placeOf(greet)}&field=to&link=${encodeURIComponent(entry.link)}`;
    location.hash = prefilledFragment;
    const root = show(sourceHolding(sourceWithActions(sourceOf(), greet), entry, entrySchema, schemaRoot));
    await vi.waitFor(() => expect(typedIn(root)).toContainEqual(["to", entry.link]));
    type(root, "to", other);
    type(root, "words", "good day");
    await open(`#${entry.link}`);
    await open(prefilledFragment);
    await vi.waitFor(() =>
      expect(typedIn(root)).toEqual([
        ["to", entry.link],
        ["words", "good day"],
        ["others", ""],
      ]),
    );
    type(root, "to", other);
    await open(placeOf(greet));
    expect(typedIn(root)).toContainEqual(["to", other]);
  });

  it("keeps what was typed for the field that the fragment names where the browser goes back to the form", async () => {
    const second = encodeObject(entrySchema, { name: "second", count: 8 });
    const prefilledFragment = `${placeOf(greet)}&field=others&link=${encodeURIComponent(entry.link)}`;
    location.hash = `#${entry.link}`;
    const root = show(
      sourceHolding(
        sourceWithActions(
          sourceWithLinks(sourceOf(), {
            objects: [entry, second].map(({ link }) => [entrySchema.link, link] as const),
          }),
          { ...greet, targetSchemas: { others: entrySchema } },
        ),
        entry,
        second,
        entrySchema,
        schemaRoot,
      ),
    );
    await vi.waitFor(() => expect(hrefsOf(root, "h2 + section tbody a")).toEqual([["Greet", prefilledFragment]]));
    await open(prefilledFragment);
    await vi.waitFor(() => expect(typedIn(root)).toContainEqual(["others", entry.link]));
    await vi.waitFor(() => expect(textsOf(root, ".candidates a")).toEqual([entry.link, second.link]));
    root.querySelectorAll<HTMLButtonElement>(".candidates button")[1]?.click();
    const both = `${entry.link}\n${second.link}`;
    await vi.waitFor(() => expect(typedIn(root)).toContainEqual(["others", both]));
    await open(`#${second.link}`);
    await goBackTo(prefilledFragment);
    await turn();
    expect(typedIn(root)).toContainEqual(["others", both]);
    await goBackTo(`#${entry.link}`);
    await open(prefilledFragment);
    await vi.waitFor(() => expect(typedIn(root)).toContainEqual(["others", entry.link]));
  });

  it("keeps a field that was emptied where the browser goes back to the form", async () => {
    location.hash = fragmentFilledWith(entry.link);
    const root = show(sourceWithActions(sourceOf(), greet));
    await vi.waitFor(() => expect(typedIn(root)).toContainEqual(["to", entry.link]));
    type(root, "to", "");
    await open("#actions");
    await goBackTo(fragmentFilledWith(entry.link));
    await turn();
    expect(typedIn(root)).toContainEqual(["to", ""]);
  });

  it("fills in the field where the browser goes back to a form that the page has not shown since it was loaded", async () => {
    const source = sourceWithActions(sourceOf(), greet);
    await open(fragmentFilledWith(entry.link));
    await open("#actions");
    const root = show(source);
    await vi.waitFor(() => expect(textsOf(root, "h1")).toEqual(["Actions"]));
    await goBackTo(fragmentFilledWith(entry.link));
    await vi.waitFor(() => expect(typedIn(root)).toContainEqual(["to", entry.link]));
  });

  it("fills in the field where the browser goes back to a form that was not read the first time", async () => {
    location.hash = fragmentFilledWith(entry.link);
    const source = sourceWithActions(sourceOf(), greet);
    vi.spyOn(source, "actions").mockRejectedValueOnce(new Error("database is locked"));
    const root = show(source);
    await vi.waitFor(() => expect(textsOf(root, "[role=alert]")).toEqual(["database is locked"]));
    await open("#list=Entries");
    await goBackTo(fragmentFilledWith(entry.link));
    await vi.waitFor(() => expect(typedIn(root)).toContainEqual(["to", entry.link]));
    expect(textsOf(root, "[role=alert]")).toEqual([]);
  });

  it("shows the form that another link for the same action leads to, in place of why it was not read before", async () => {
    location.hash = fragmentFilledWith(entry.link);
    const source = sourceWithActions(sourceOf(), greet);
    vi.spyOn(source, "actions").mockRejectedValueOnce(new Error("database is locked"));
    const root = show(source);
    await vi.waitFor(() => expect(textsOf(root, "[role=alert]")).toEqual(["database is locked"]));
    await open(fragmentFilledWith(other));
    await vi.waitFor(() => expect(typedIn(root)).toContainEqual(["to", other]));
    expect(textsOf(root, "h1")).toEqual(["Greet"]);
    expect(textsOf(root, "[role=alert]")).toEqual([]);
  });

  it("fills in the field of the form shown where the fragment comes to name another link for it", async () => {
    location.hash = fragmentFilledWith(entry.link);
    const root = show(sourceWithActions(sourceOf(), greet));
    await vi.waitFor(() => expect(typedIn(root)).toContainEqual(["to", entry.link]));
    await open(fragmentFilledWith(other));
    await vi.waitFor(() => expect(typedIn(root)).toContainEqual(["to", other]));
  });

  it("fills in the field again where a link leads to the address of the form shown, with no other read of the source", async () => {
    location.hash = fragmentFilledWith(entry.link);
    const { source, close } = closing(sourceWithActions(sourceOf(), greet));
    const root = show(source);
    await vi.waitFor(() => expect(typedIn(root)).toContainEqual(["to", entry.link]));
    type(root, "to", other);
    close();
    await open(fragmentFilledWith(entry.link));
    expect(typedIn(root)).toContainEqual(["to", entry.link]);
    expect(textsOf(root, ".problem")).toEqual([]);
  });

  it("says where a field is of a type that the page has no input for", async () => {
    const count = { ...tick, requestSchema: schema("Count", { from: optional(boolean()) }) };
    location.hash = placeOf(count);
    const root = show(sourceWithActions(sourceOf(), count));
    await vi.waitFor(() =>
      expect(cellsOf(root)).toEqual([["from", "The page has no input for this type.", "boolean · optional"]]),
    );
    expect(typedIn(root)).toEqual([]);
  });
});

describe("the page of a blob", () => {
  const entry = encodeObject(entrySchema, { name: "alone", count: 7 });
  const sourceBlob = new Blob(Uint8Array.of(1));
  const source = sourceBlob.link;

  it("leads to the form of an action that takes the object, with the field filled in, and to what links to it", async () => {
    location.hash = `#${entry.link}`;
    const root = show(
      sourceHolding(
        sourceWithActions(sourceWithLinks(sourceOf(), { links: [[entry.link, source]] }), greet, tick),
        entry,
        entrySchema,
        schemaRoot,
      ),
    );
    await vi.waitFor(() => expect(textsOf(root, "h2")).toEqual(["Actions", "Linked from"]));
    const prefilledFragment = `${placeOf(greet)}&field=to&link=${encodeURIComponent(entry.link)}`;
    expect(hrefsOf(root, "h2 + section tbody a")).toEqual([["Greet", prefilledFragment]]);
    expect(hrefsOf(root, ".sources a")).toEqual([[source, `#${source}`]]);
    await open(prefilledFragment);
    expect(textsOf(root, "h1")).toEqual(["Greet"]);
    await vi.waitFor(() => expect(typedIn(root)).toContainEqual(["to", entry.link]));
  });

  it("lists the actions that take the object it comes to show, in place of those that take the one before", async () => {
    const letterSchema = schema("Letter", { text: string() });
    const letter = encodeObject(letterSchema, { text: "a word" });
    const post: GivenAction = {
      requestSchema: schema("Post", { letter: link() }),
      resultSchema: schema("Posted", {}),
      targetSchemas: { letter: letterSchema },
      perform: async () => ({ result: {}, commits: [] }),
    };
    const fragmentOf = (action: GivenAction, field: string, object: string) =>
      `${placeOf(action)}&field=${field}&link=${encodeURIComponent(object)}`;
    location.hash = `#${entry.link}`;
    const root = show(
      sourceHolding(
        sourceWithActions(sourceOf(), greet, post),
        entry,
        letter,
        entrySchema,
        schemaRoot,
        letterSchema,
        schemaRoot,
      ),
    );
    const actions = () => hrefsOf(root, "h2 + section tbody a");
    await vi.waitFor(() => expect(actions()).toEqual([["Greet", fragmentOf(greet, "to", entry.link)]]));
    await open(`#${letter.link}`);
    await vi.waitFor(() => expect(actions()).toEqual([["Post", fragmentOf(post, "letter", letter.link)]]));
    expect(textsOf(root, "h2 + section tbody .name")).toEqual(["letter"]);
    await open(`#${entry.link}`);
    await vi.waitFor(() => expect(actions()).toEqual([["Greet", fragmentOf(greet, "to", entry.link)]]));
    expect(textsOf(root, "h2 + section tbody .name")).toEqual(["to"]);
    await open(`#${letterSchema.link}`);
    await vi.waitFor(() => expect(textsOf(root, "h2")).toEqual(["Linked from"]));
  });

  it("shows what links to the blob it comes to show, in place of what links to the one before", async () => {
    location.hash = `#${entry.link}`;
    const root = show(
      sourceHolding(
        sourceWithLinks(sourceOf(), { links: [[entry.link, source]] }),
        entry,
        sourceBlob,
        entrySchema,
        schemaRoot,
      ),
    );
    await vi.waitFor(() => expect(textsOf(root, ".sources a")).toEqual([source]));
    await open(`#${source}`);
    expect(textsOf(root, ".head dd")).toEqual([source, "1 byte"]);
    await vi.waitFor(() =>
      expect(textsOf(root, "section:last-of-type .note")).toEqual(["Nothing the store holds links to it."]),
    );
    expect(textsOf(root, ".sources a")).toEqual([]);
  });

  it("finishes a navigation back to a blob only once it shows what links to it", async () => {
    location.hash = `#${entry.link}`;
    const links = sourceHolding(
      sourceWithLinks(sourceOf(), { links: [[entry.link, source]] }),
      entry,
      sourceBlob,
      entrySchema,
      schemaRoot,
    );
    const reading = gate();
    let isHeldBack = false;
    const root = show(
      sourceWithSnapshots(links, (snapshot) => ({
        ...snapshot,
        async sourcesOf(...asked) {
          if (isHeldBack) await reading.permissionToRead;
          return snapshot.sourcesOf(...asked);
        },
      })),
    );
    await vi.waitFor(() => expect(textsOf(root, ".sources a")).toEqual([source]));
    await open(`#${source}`);
    isHeldBack = true;
    const back = goBackTo(`#${entry.link}`).then(() => textsOf(root, ".sources a"));
    await pause();
    expect(textsOf(root, ".head dd")).toEqual([source, "1 byte"]);
    reading.open();
    expect(await back).toEqual([source]);
  });

  it("finishes a navigation to a blob once it shows why what links to it was not read", async () => {
    const root = show(
      sourceWithSnapshots(sourceHolding(sourceOf(), entry, entrySchema, schemaRoot), (snapshot) => ({
        ...snapshot,
        sourcesOf: () => Promise.reject(new Error("database is locked")),
      })),
    );
    await open(`#${entry.link}`);
    expect(textsOf(root, "h1")).toEqual(["Blob"]);
    expect(textsOf(root, "section:last-of-type .problem")).toEqual(["database is locked"]);
  });
});

const heldSchema = schema("Held", {});

describe("the page of a set of links", () => {
  const targetBlob = new Blob(Uint8Array.of(1));
  const target = targetBlob.link;
  const schema = heldSchema.link;
  const held = Array.from({ length: 120 }, (_, at) => new Blob(Uint8Array.of(2, at)).link);
  const other = new Blob(Uint8Array.of(0)).link;
  const source = sourceWithLinks(sourceHolding(sourceOf(listOf("Entries", entriesOf(1))), targetBlob, heldSchema), {
    objects: [[other, target], ...held.map((object) => [schema, object] as const)],
    links: [[other, target], ...held.map((source) => [target, source] as const)],
  });
  const sourcesPlace = `#sources=${encodeURIComponent(target)}`;

  it("shows the first of what links to a blob, each as a link to it, and says which blob", async () => {
    location.hash = sourcesPlace;
    const root = show(source);
    await vi.waitFor(() => expect(textsOf(root, ".sources a")).toHaveLength(50));
    expect(hrefsOf(root, ".sources a")).toEqual(held.slice(0, 50).map((link) => [link, `#${link}`]));
    expect(textsOf(root, "h1")).toEqual(["Linked from"]);
    expect(textsOf(root, "main > .note")).toEqual([
      `The objects the store holds that link to ${target}. Read from every blob the store holds, so one may be an object that a stranger sent.`,
    ]);
    expect(textsOf(root, ".turns")).toEqual(["Objects 1 to 50 of 120Next"]);
    expect(textsOf(root, ".places [aria-current]")).toEqual([]);
  });

  it("shows the objects that fit a schema, and says which schema", async () => {
    location.hash = `#objects=${encodeURIComponent(schema)}`;
    const root = show(source);
    await vi.waitFor(() => expect(textsOf(root, ".sources a")).toEqual(held.slice(0, 50)));
    expect(textsOf(root, "h1")).toEqual(["Objects"]);
    expect(textsOf(root, "main > .note")).toEqual([
      `The objects the store holds that fit ${schema}. Read from every blob the store holds, so one may be an object that a stranger sent.`,
    ]);
  });

  it("shows the schemas held, and marks the link to them in the header", async () => {
    location.hash = "#schemas";
    const root = show(sourceWithLinks(sourceOf(), { objects: [[schemaRoot.link, schema]] }));
    await vi.waitFor(() => expect(textsOf(root, ".sources a")).toEqual([schema]));
    expect(textsOf(root, "h1")).toEqual(["Schemas"]);
    expect(textsOf(root, ".places [aria-current]")).toEqual(["Schemas"]);
    expect(textsOf(root, "main > .note")).toEqual([
      "The objects the store holds whose kind is the schema root. Read from every blob the store holds, so one may be an object that a stranger sent.",
    ]);
  });

  it("turns to the pages before and after it of the same set", async () => {
    location.hash = `${sourcesPlace}&from=50`;
    const root = show(source);
    await vi.waitFor(() => expect(textsOf(root, ".sources a")).toHaveLength(50));
    expect(hrefsOf(root, ".turns a")).toEqual([
      ["Previous", `${sourcesPlace}&from=0&revision=121`],
      ["Next", `${sourcesPlace}&from=100&revision=121`],
    ]);
    await open(`${sourcesPlace}&from=100&revision=121`);
    expect(textsOf(root, ".sources a")).toEqual(held.slice(100));
    expect(textsOf(root, ".turns")).toEqual(["PreviousObjects 101 to 120 of 120"]);
  });

  it("says that the page has no objects where the set has none", async () => {
    location.hash = `#sources=${encodeURIComponent(schema)}`;
    const root = show(source);
    await vi.waitFor(() => expect(textsOf(root, "section .note")).toEqual(["The page has no objects."]));
    expect(textsOf(root, ".turns")).toEqual(["0 objects"]);
  });

  it("shows why the set was not read", async () => {
    location.hash = sourcesPlace;
    const root = show(
      sourceWithSnapshots(source, (snapshot) => ({
        ...snapshot,
        sourcesOf: () => Promise.reject(new Error("the channel is closed")),
      })),
    );
    await vi.waitFor(() => expect(textsOf(root, "main [role=alert]")).toEqual(["the channel is closed"]));
  });
});
