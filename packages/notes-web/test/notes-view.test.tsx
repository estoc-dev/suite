import { Client, Runtime } from "@estoc/app";
import { portChannel } from "@estoc/channel";
import { composeNote } from "@estoc/notes";
import { notesApp } from "@estoc/notes/app";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { assert, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { type NotesSource, NotesView } from "../src/notes-view.tsx";

function clientOfNotes(): Client {
  const queryable = new TableQueryable(new Store(new BlobsBackend(nodeMemoryDatabase())), nodeMemoryDatabase());
  const { port1, port2 } = new MessageChannel();
  const served = Runtime.open(queryable, notesApp).then((runtime) => runtime.serve(portChannel(port2)));
  const channel = portChannel(port1);
  onTestFinished(async () => {
    channel.close();
    await served;
  });
  return new Client(channel);
}

function sourceOf(client: Client, reading: { isFailing: boolean }): NotesSource {
  return {
    snapshot: async () => {
      if (reading.isFailing) throw new Error("the store reads nothing");
      return client.snapshot();
    },
    readHeadOtherThan: (name) => client.readHeadOtherThan(name),
    writeRoot: (root) => client.writeRoot(root),
  };
}

function show(source: NotesSource): HTMLElement {
  const root = document.createElement("div");
  document.body.append(root);
  const reactRoot = createRoot(root);
  // why: the page is shown before the test looks at it, while React otherwise renders it later.
  flushSync(() => reactRoot.render(<NotesView source={source} />));
  onTestFinished(() => {
    reactRoot.unmount();
    root.remove();
  });
  return root;
}

const textsOf = (root: HTMLElement) => Array.from(root.querySelectorAll(".notes .text"), (text) => text.textContent);
const alertsOf = (root: HTMLElement) => Array.from(root.querySelectorAll("[role=alert]"), (alert) => alert.textContent);
const buttonNamed = (within: Element, name: string) =>
  Array.from(within.querySelectorAll("button")).find((button) => button.textContent === name);
const newTextOf = (root: HTMLElement) => {
  const text = root.querySelector("[aria-label='New note']");
  assert.instanceOf(text, HTMLTextAreaElement);
  return text;
};
// why: the fields of a disabled set are disabled in a browser, which the document of the test does not work out.
const newNoteFormOf = (root: HTMLElement) => ({
  text: newTextOf(root).value,
  isDisabled: newTextOf(root).closest("fieldset")?.disabled,
});
const revisedTextsOf = (root: Element) =>
  Array.from(root.querySelectorAll<HTMLTextAreaElement>("[aria-label='Text of the note']"));

async function revise(note: Element, text: string): Promise<void> {
  buttonNamed(note, "Revise")?.click();
  await expect.poll(() => revisedTextsOf(note)).toHaveLength(1);
  for (const revisedText of revisedTextsOf(note)) revisedText.value = text;
}

async function write(root: HTMLElement, text: string): Promise<void> {
  newTextOf(root).value = text;
  buttonNamed(root, "Write")?.click();
  await expect.poll(() => textsOf(root)).toContain(text);
  await expect.poll(() => newNoteFormOf(root)).toEqual({ text: "", isDisabled: false });
}

function noteShowing(root: HTMLElement, text: string): Element {
  const note = Array.from(root.querySelectorAll(".notes li")).find(
    (note) => note.querySelector(".text")?.textContent === text,
  );
  if (note === undefined) throw new Error(`the page shows no note of the text ${text}`);
  return note;
}

beforeEach(() => {
  vi.useFakeTimers({ now: 1_000, toFake: ["Date"] });
  return () => void vi.useRealTimers();
});

describe("the page of notes", () => {
  it("says that the store has no notes before one is written", async () => {
    const root = show(clientOfNotes());
    await expect.poll(() => root.textContent).toContain("The store has no notes.");
  });

  it("shows a note once it is written, with the time of that, and empties the text it was written from", async () => {
    const root = show(clientOfNotes());
    await write(root, "milk\neggs");
    expect(newTextOf(root).value).toBe("");
    expect(root.querySelector(".notes time")?.getAttribute("datetime")).toBe(new Date(1_000).toISOString());
  });

  it("shows each note at the text it was revised to last, the one that was written or revised last first", async () => {
    const root = show(clientOfNotes());
    await write(root, "milk");
    vi.setSystemTime(2_000);
    await write(root, "call Bob");
    expect(textsOf(root)).toEqual(["call Bob", "milk"]);

    vi.setSystemTime(3_000);
    await revise(noteShowing(root, "milk"), "milk, bread");
    buttonNamed(root, "Save")?.click();
    await expect.poll(() => textsOf(root)).toEqual(["milk, bread", "call Bob"]);
  });

  it("gives the text of a note to revise, and shows the note as it was once that is cancelled", async () => {
    const root = show(clientOfNotes());
    await write(root, "milk");
    buttonNamed(root, "Revise")?.click();
    await expect.poll(() => revisedTextsOf(root).map(({ value }) => value)).toEqual(["milk"]);
    buttonNamed(root, "Cancel")?.click();
    await expect.poll(() => textsOf(root)).toEqual(["milk"]);
  });

  it("shows every note of the store, and keeps the text that the first is being revised to while another is written", async () => {
    const source = clientOfNotes();
    const texts = Array.from({ length: 20 }, (_, index) => `note ${index}`);
    for (const [index, text] of texts.entries()) {
      vi.setSystemTime(1_000 + index);
      await source.writeRoot(composeNote(text, Date.now()));
    }
    const root = show(source);
    await expect.poll(() => textsOf(root)).toEqual([...texts].reverse());
    await revise(noteShowing(root, "note 0"), "note 0, unfinished");

    vi.setSystemTime(2_000);
    await write(root, "note 20");
    expect(revisedTextsOf(root).map(({ value }) => value)).toEqual(["note 0, unfinished"]);

    vi.setSystemTime(3_000);
    buttonNamed(root, "Save")?.click();
    await expect.poll(() => textsOf(root)).toEqual(["note 0, unfinished", "note 20", ...texts.slice(1).reverse()]);
  });

  it("says why a note was not written, and keeps the text it was to be written from", async () => {
    const client = clientOfNotes();
    const root = show({
      snapshot: () => client.snapshot(),
      readHeadOtherThan: (name) => client.readHeadOtherThan(name),
      writeRoot: async () => {
        throw new Error("the store is full");
      },
    });
    await expect.poll(() => root.textContent).toContain("The store has no notes.");
    newTextOf(root).value = "milk";
    buttonNamed(root, "Write")?.click();
    await expect.poll(() => alertsOf(root)).toEqual(["the store is full"]);
    expect(newTextOf(root).value).toBe("milk");
  });

  it("shows a note that the store recorded as written where the write fails all the same, and writes no other of its text", async () => {
    const client = clientOfNotes();
    const root = show({
      snapshot: () => client.snapshot(),
      readHeadOtherThan: (name) => client.readHeadOtherThan(name),
      writeRoot: async (root) => {
        await client.writeRoot(root);
        throw new Error("the answer was lost");
      },
    });
    await write(root, "milk");
    expect(textsOf(root)).toEqual(["milk"]);
    expect(alertsOf(root)).toEqual([]);
  });

  it("says that a text is not the latest of its note where the note has one of a later time, and keeps the text", async () => {
    const root = show(clientOfNotes());
    vi.setSystemTime(2_000);
    await write(root, "milk");
    await revise(root, "milk, bread");
    vi.setSystemTime(1_000);
    buttonNamed(root, "Save")?.click();
    await expect
      .poll(() => alertsOf(root))
      .toEqual(["This store was asked to record what you wrote, and does not list it as the latest text of its note."]);
    expect(revisedTextsOf(root).map(({ value }) => value)).toEqual(["milk, bread"]);
  });

  it("takes no other text of a note while it writes the note", async () => {
    const client = clientOfNotes();
    let finish = () => {};
    const completion = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const root = show({
      snapshot: () => client.snapshot(),
      readHeadOtherThan: (name) => client.readHeadOtherThan(name),
      writeRoot: async (root) => {
        await completion;
        await client.writeRoot(root);
      },
    });
    newTextOf(root).value = "milk";
    buttonNamed(root, "Write")?.click();
    await expect.poll(() => newNoteFormOf(root).isDisabled).toBe(true);
    const fields = newTextOf(root).closest("fieldset");
    expect(fields?.contains(buttonNamed(root, "Write") ?? null)).toBe(true);
    finish();
    await expect.poll(() => textsOf(root)).toEqual(["milk"]);
    await expect.poll(() => newNoteFormOf(root)).toEqual({ text: "", isDisabled: false });
  });

  it("empties the text a note was written from only once it shows the note, when the note is written before the notes are read the first time", async () => {
    const client = clientOfNotes();
    const releases: (() => void)[] = [];
    const writeEnd = Promise.withResolvers<void>();
    const root = show({
      snapshot: async () => {
        await new Promise<void>((release) => releases.push(release));
        return client.snapshot();
      },
      readHeadOtherThan: (name) => client.readHeadOtherThan(name),
      writeRoot: async (root) => {
        await client.writeRoot(root);
        writeEnd.resolve();
      },
    });
    let textsAtReset: (string | null)[] | undefined;
    newTextOf(root)
      .closest("form")
      ?.addEventListener("reset", () => {
        textsAtReset = textsOf(root);
      });
    expect(root.textContent).toContain("Reading the notes.");

    newTextOf(root).value = "milk";
    buttonNamed(root, "Write")?.click();
    await writeEnd.promise;
    for (const release of releases.splice(0)) release();
    await expect.poll(() => releases).toHaveLength(1);
    expect(newNoteFormOf(root)).toEqual({ text: "milk", isDisabled: true });

    for (const release of releases.splice(0)) release();
    await expect.poll(() => newNoteFormOf(root)).toEqual({ text: "", isDisabled: false });
    expect(textsAtReset).toEqual(["milk"]);
  });

  it("says why a note was not revised, and keeps the text it was to be revised to", async () => {
    const client = clientOfNotes();
    await client.writeRoot(composeNote("milk", Date.now()));
    const root = show({
      snapshot: () => client.snapshot(),
      readHeadOtherThan: (name) => client.readHeadOtherThan(name),
      writeRoot: async () => {
        throw new Error("the store is full");
      },
    });
    await expect.poll(() => textsOf(root)).toEqual(["milk"]);
    await revise(root, "milk, bread");
    buttonNamed(root, "Save")?.click();
    await expect.poll(() => alertsOf(root)).toEqual(["the store is full"]);
    expect(revisedTextsOf(root).map(({ value }) => value)).toEqual(["milk, bread"]);
  });

  it("keeps the notes it read, and the text that one is being revised to, when it fails to read them again", async () => {
    const reading = { isFailing: false };
    const root = show(sourceOf(clientOfNotes(), reading));
    await write(root, "milk");
    await revise(root, "milk, bread");

    reading.isFailing = true;
    vi.setSystemTime(2_000);
    newTextOf(root).value = "call Bob";
    buttonNamed(root, "Write")?.click();
    await expect.poll(() => alertsOf(root)).toEqual(["the store reads nothing"]);
    expect(revisedTextsOf(root).map(({ value }) => value)).toEqual(["milk, bread"]);

    reading.isFailing = false;
    vi.setSystemTime(3_000);
    buttonNamed(root, "Save")?.click();
    await expect.poll(() => textsOf(root)).toEqual(["milk, bread", "call Bob"]);
    expect(alertsOf(root)).toEqual([]);
  });

  it("does not say that the store has no notes when it fails to read them after the first is written, and shows that note once it reads them again", async () => {
    const reading = { isFailing: false };
    const root = show(sourceOf(clientOfNotes(), reading));
    await expect.poll(() => root.textContent).toContain("The store has no notes.");

    reading.isFailing = true;
    newTextOf(root).value = "milk";
    buttonNamed(root, "Write")?.click();
    await expect.poll(() => alertsOf(root)).toEqual(["the store reads nothing"]);
    expect(root.textContent).not.toContain("The store has no notes.");

    reading.isFailing = false;
    buttonNamed(root, "Read again")?.click();
    await expect.poll(() => textsOf(root)).toEqual(["milk"]);
    expect(alertsOf(root)).toEqual([]);
  });

  it("shows a note that is written elsewhere, with nothing done on the page", async () => {
    const client = clientOfNotes();
    const root = show(client);
    await expect.poll(() => root.textContent).toContain("The store has no notes.");
    await client.writeRoot(composeNote("milk", Date.now()));
    await expect.poll(() => textsOf(root)).toEqual(["milk"]);
  });

  it("keeps a text that was saved in its form, and gives no other note to revise, while it shows the notes as they were read before a failure, and gives each once it reads them again", async () => {
    const reading = { isFailing: false };
    const root = show(sourceOf(clientOfNotes(), reading));
    await write(root, "bread");
    vi.setSystemTime(2_000);
    await write(root, "call Bob");
    await revise(noteShowing(root, "bread"), "bread, milk");

    reading.isFailing = true;
    vi.setSystemTime(3_000);
    buttonNamed(root, "Save")?.click();
    await expect.poll(() => alertsOf(root)).toEqual(["the store reads nothing"]);
    expect(textsOf(root)).toEqual(["call Bob"]);
    expect(revisedTextsOf(root).map((field) => [field.value, field.closest("fieldset")?.disabled])).toEqual([
      ["bread, milk", true],
    ]);
    expect(buttonNamed(root, "Revise")).toBeUndefined();

    reading.isFailing = false;
    buttonNamed(root, "Read again")?.click();
    await expect.poll(() => textsOf(root)).toEqual(["bread, milk", "call Bob"]);
    expect(alertsOf(root)).toEqual([]);
    await revise(noteShowing(root, "bread, milk"), "bread, milk, eggs");
    vi.setSystemTime(4_000);
    buttonNamed(root, "Save")?.click();
    await expect.poll(() => textsOf(root)).toEqual(["bread, milk, eggs", "call Bob"]);
  });

  it("says why the notes are not read", async () => {
    const client = clientOfNotes();
    const root = show({
      snapshot: async () => {
        throw new Error("the channel is closed");
      },
      readHeadOtherThan: (name) => client.readHeadOtherThan(name),
      writeRoot: (root) => client.writeRoot(root),
    });
    await expect.poll(() => alertsOf(root)).toEqual(["the channel is closed"]);
  });
});
