import { describe, expect, it } from "vitest";
import { combineStates, HeldState, Submission } from "../src/index.ts";

describe("a combination of two states", () => {
  it("tells of a change of either, and gives one object for as long as neither changes", () => {
    const [count, unit] = [new HeldState(1), new HeldState("cup")];
    const amount = combineStates(count, unit, (count, unit) => ({ count, unit }));
    const told: unknown[] = [];
    const unsubscribe = amount.subscribe(() => told.push(amount.current));
    expect(amount.current).toBe(amount.current);
    count.current = 2;
    unit.current = "bowl";
    unsubscribe();
    count.current = 3;
    expect(told).toEqual([
      { count: 2, unit: "cup" },
      { count: 2, unit: "bowl" },
    ]);
  });
});

describe("a submission", () => {
  it("is running until its task ends, and holds why the task failed until it is run again", async () => {
    const submission = new Submission();
    const told: unknown[] = [];
    submission.subscribe(() => told.push(submission.current));
    expect(submission.current).toEqual({ isRunning: false, failure: undefined });
    const error = new Error("the disk is full");
    await submission.run(() => Promise.reject(error));
    await submission.run(async () => {});
    expect(told).toEqual([
      { isRunning: true, failure: undefined },
      { isRunning: false, failure: { error } },
      { isRunning: true, failure: undefined },
      { isRunning: false, failure: undefined },
    ]);
  });
});
