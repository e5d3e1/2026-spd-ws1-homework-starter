import { beforeEach, describe, expect, it } from "vitest";
import { openDb } from "./db";
import { createTask, listTasks, moveTask, RuleViolation } from "./tasks";
import type { DatabaseSync } from "node:sqlite";

let db: DatabaseSync;
beforeEach(() => {
  db = openDb(":memory:");
});

describe("tasks", () => {
  it("creates a task in todo", () => {
    const t = createTask(db, { title: "Write the team agreement", estimateHours: 2 });
    expect(t.status).toBe("todo");
    expect(listTasks(db)).toHaveLength(1);
  });

  it("rejects an empty title", () => {
    expect(() => createTask(db, { title: "  " })).toThrow(RuleViolation);
  });

  it("follows todo → doing → done and keeps done final", () => {
    const t = createTask(db, { title: "Add a hook" });
    moveTask(db, t.id, "doing");
    moveTask(db, t.id, "done");
    expect(() => moveTask(db, t.id, "todo")).toThrow(RuleViolation);
  });

  it("does not skip doing", () => {
    const t = createTask(db, { title: "Path rule" });
    expect(() => moveTask(db, t.id, "done")).toThrow(RuleViolation);
  });
});

describe("estimateHours (TASK-7)", () => {
  it.each([1, 40])("accepts %j", (estimateHours) => {
    expect(createTask(db, { title: "Estimate", estimateHours }).estimateHours).toBe(estimateHours);
  });

  it.each([0, 41, 1.5, "3", "abc"])("rejects %j and stores nothing", (estimateHours) => {
    expect(() => createTask(db, { title: "Estimate", estimateHours })).toThrow(
      new RuleViolation("estimateHours must be a whole number 1..40"),
    );
    expect(listTasks(db)).toHaveLength(0);
  });

  it("stores null when estimateHours is omitted", () => {
    expect(createTask(db, { title: "Estimate" }).estimateHours).toBeNull();
  });

  it("treats an explicit null as omitted", () => {
    expect(createTask(db, { title: "Estimate", estimateHours: null }).estimateHours).toBeNull();
  });
});
