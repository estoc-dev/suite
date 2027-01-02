import { describe, expect, it } from "vitest";
import { combineStates, HeldState, Submission } from "../src/index.ts";

describe("a combination of two states", () => {
  it("tells of a change of either, and gives one object for as long as neither changes", () => {
    const [count, unit] = [new HeldState(1), new HeldState("cup")];
    const amount = combineStates(count, unit, (count, unit) => ({ count, unit }));
    const notifications: unknown[] = [];
    const unsubscribe = amount.subscribe(() => notifications.push(amount.current));
    expect(amount.current).toBe(amount.current);
    count.current = 2;
    unit.current = "bowl";
    unsubscribe();
    count.current = 3;
    expect(notifications).toEqual([
      { count: 2, unit: "cup" },
      { count: 2, unit: "bowl" },
    ]);
  });
});

describe("a submission", () => {
  it("is running until its task ends, and holds why the task failed until it is run again", async () => {
    const submission = new Submission();
    const notifications: unknown[] = [];
    submission.subscribe(() => notifications.push(submission.current));
    expect(submission.current).toEqual({ isRunning: false, failure: undefined });
    const error = new Error("the disk is full");
    await submission.run(() => Promise.reject(error));
    await submission.run(async () => {});
    expect(notifications).toEqual([
      { isRunning: true, failure: undefined },
      { isRunning: false, failure: { error } },
      { isRunning: true, failure: undefined },
      { isRunning: false, failure: undefined },
    ]);
  });

  it("runs no other task before the one that is running ends", async () => {
    const submission = new Submission();
    const end = Promise.withResolvers<void>();
    const firstRun = submission.run(() => end.promise);
    let isOtherRun = false;
    const runOther = () =>
      submission.run(async () => {
        isOtherRun = true;
      });
    await expect(runOther()).rejects.toThrow("one task at a time");
    expect([submission.current.isRunning, isOtherRun]).toEqual([true, false]);
    end.resolve();
    await firstRun;
    await runOther();
    expect(isOtherRun).toBe(true);
  });
});
