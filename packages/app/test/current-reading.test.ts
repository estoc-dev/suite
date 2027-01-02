import { encodeObject } from "@estoc/object";
import { describe, expect, it, onTestFinished } from "vitest";
import { type Client, CurrentReading, type ReadingState, selectLastValue } from "../src/index.ts";
import { appListing, clientOf, emptyQueryable, noteSchema } from "./fixtures.ts";

const app = appListing([], [], [], [], [noteSchema]);

const write = (client: Pick<Client, "writeRoot">, text: string) => client.writeRoot(encodeObject(noteSchema, { text }));

type Source = Pick<Client, "snapshot" | "readHeadOtherThan">;

const rootCountReading = (source: Source) =>
  new CurrentReading(source, async (snapshot) => (await snapshot.page("Roots", 0)).rowCount);

function sourceFailingWhile(client: Client, isFailing: { snapshot: boolean; head: boolean }): Source {
  return {
    snapshot: async () => {
      if (isFailing.snapshot) throw new Error("the store reads nothing");
      return client.snapshot();
    },
    readHeadOtherThan: async (name) => {
      if (isFailing.head) throw new Error("the store gives no head");
      return client.readHeadOtherThan(name);
    },
  };
}

function watch<V>(reading: CurrentReading<V>): ReadingState<V>[] {
  const states: ReadingState<V>[] = [];
  onTestFinished(reading.subscribe(() => states.push(reading.current)));
  return states;
}

describe("a current reading", () => {
  it("is unread before something shows it, and then read, and read again once the store is written to", async () => {
    const client = clientOf(emptyQueryable(), app);
    const reading = rootCountReading(client);
    expect(reading.current).toEqual({ kind: "unread" });
    watch(reading);
    await expect.poll(() => reading.current).toEqual({ kind: "read", value: 0 });
    await write(client, "one");
    await expect.poll(() => reading.current).toEqual({ kind: "read", value: 1 });
    await write(client, "two");
    await expect.poll(() => reading.current).toEqual({ kind: "read", value: 2 });
  });

  it("starts one reading after the other has ended, and shows the one that was asked for last in the end", async () => {
    const client = clientOf(emptyQueryable(), app);
    const firstReading = Promise.withResolvers<void>();
    let snapshotCount = 0;
    const reading = rootCountReading({
      readHeadOtherThan: (name) => client.readHeadOtherThan(name),
      snapshot: async () => {
        snapshotCount += 1;
        const snapshot = await client.snapshot();
        if (snapshotCount === 1) await firstReading.promise;
        return snapshot;
      },
    });
    const first = reading.readAgain();
    const second = reading.readAfter(() => write(client, "one"));
    await write(client, "two");
    expect(snapshotCount).toBe(1);
    firstReading.resolve();
    expect(await first).toBe(0);
    expect(await second).toBe(2);
    expect(reading.current).toEqual({ kind: "read", value: 2 });
  });

  it("keeps what it read where a later head fails to be read, and reads no other head before that is asked for", async () => {
    const client = clientOf(emptyQueryable(), app);
    const isFailing = { snapshot: false, head: false };
    const reading = rootCountReading(sourceFailingWhile(client, isFailing));
    const states = watch(reading);
    await expect.poll(() => reading.current).toEqual({ kind: "read", value: 0 });
    isFailing.snapshot = true;
    await write(client, "one");
    await expect.poll(() => reading.current.kind).toBe("failed");
    expect(reading.current).toEqual({
      kind: "failed",
      failure: { error: new Error("the store reads nothing") },
      earlierValue: 0,
    });
    expect(selectLastValue(reading.current)).toBe(0);

    isFailing.snapshot = false;
    await write(client, "two");
    expect(states.map(({ kind }) => kind)).toEqual(["read", "failed"]);
    expect(await reading.readAgain()).toBe(2);
    await write(client, "three");
    await expect.poll(() => reading.current).toEqual({ kind: "read", value: 3 });
  });

  it("fails where the store gives no later head, and follows the heads again once it is read again", async () => {
    const client = clientOf(emptyQueryable(), app);
    const isFailing = { snapshot: false, head: true };
    const reading = rootCountReading(sourceFailingWhile(client, isFailing));
    watch(reading);
    await expect
      .poll(() => reading.current)
      .toEqual({ kind: "failed", failure: { error: new Error("the store gives no head") }, earlierValue: 0 });
    isFailing.head = false;
    await reading.readAgain();
    await write(client, "one");
    await expect.poll(() => reading.current).toEqual({ kind: "read", value: 1 });
  });
});

describe("a write that a reading is to come after", () => {
  it("ends once a reading that started after it succeeds, and not with one that fails", async () => {
    const client = clientOf(emptyQueryable(), app);
    const isFailing = { snapshot: true, head: false };
    const reading = rootCountReading(sourceFailingWhile(client, isFailing));
    let value: number | undefined;
    const end = reading
      .readAfter(() => write(client, "one"))
      .then((rootCount) => {
        value = rootCount;
      });
    await expect.poll(() => reading.current.kind).toBe("failed");
    expect(value).toBeUndefined();
    isFailing.snapshot = false;
    await reading.readAgain();
    await end;
    expect(value).toBe(1);
  });

  it("fails as the write does, once what the write committed before it failed is read", async () => {
    const client = clientOf(emptyQueryable(), app);
    const reading = rootCountReading(client);
    const failure = new Error("the second commit failed");
    await expect(
      reading.readAfter(async () => {
        await write(client, "one");
        throw failure;
      }),
    ).rejects.toBe(failure);
    expect(reading.current).toEqual({ kind: "read", value: 1 });
  });

  it("fails as the write does once the store is read again, where it failed to be read as well", async () => {
    const client = clientOf(emptyQueryable(), app);
    const isFailing = { snapshot: true, head: false };
    const reading = rootCountReading(sourceFailingWhile(client, isFailing));
    const failure = new Error("the disk is full");
    const end = reading.readAfter(() => Promise.reject(failure));
    await expect
      .poll(() => reading.current)
      .toEqual({
        kind: "failed",
        failure: { error: new Error("the store reads nothing") },
        earlierValue: undefined,
      });
    isFailing.snapshot = false;
    await reading.readAgain();
    await expect(end).rejects.toBe(failure);
  });
});

describe("what a write is to leave in the store", () => {
  const findFirst = (rootCount: number) => (rootCount === 0 ? undefined : "the first");

  it("is found where the write fails after it is committed", async () => {
    const client = clientOf(emptyQueryable(), app);
    const result = rootCountReading(client).findAfter(
      async () => {
        await write(client, "one");
        throw new Error("the answer is lost");
      },
      findFirst,
      "the store lists nothing",
    );
    expect(await result).toBe("the first");
  });

  it("is told to be absent by the failure of the write, or as the page says it where the write succeeds", async () => {
    const reading = rootCountReading(clientOf(emptyQueryable(), app));
    const failure = new Error("the disk is full");
    await expect(reading.findAfter(() => Promise.reject(failure), findFirst, "the store lists nothing")).rejects.toBe(
      failure,
    );
    await expect(reading.findAfter(async () => {}, findFirst, "the store lists nothing")).rejects.toThrow(
      "the store lists nothing",
    );
  });
});
