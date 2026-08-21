import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RunCache } from "./cache";
import type { RawRun } from "./types";

function testRun(id: number, createdAt: string, durationSec: number, headBranch = "main"): RawRun {
  const created = new Date(createdAt);
  const updated = new Date(created.getTime() + durationSec * 1000);
  return {
    databaseId: id,
    createdAt: created.toISOString(),
    updatedAt: updated.toISOString(),
    displayTitle: `run ${id}`,
    headBranch,
  };
}

describe("RunCache", () => {
  let dir: string;
  let dbPath: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "gh-actions-timeline-test-"));
    dbPath = join(dir, "cache.sqlite");
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  test("upserts and reads runs ordered by createdAt", () => {
    const cache = new RunCache(dbPath);
    cache.upsertRuns("owner/repo", 1, [
      testRun(2, "2026-01-02T00:00:00Z", 120),
      testRun(1, "2026-01-01T00:00:00Z", 60),
    ]);

    const rows = cache.getRuns("owner/repo", 1);
    expect(rows.map((r) => r.runId)).toEqual([1, 2]);
    expect(rows[0]!.durationSeconds).toBe(60);
    expect(rows[1]!.durationSeconds).toBe(120);
    cache.close();
  });

  test("replaces existing rows on re-upsert instead of duplicating", () => {
    const cache = new RunCache(dbPath);
    cache.upsertRuns("owner/repo", 1, [testRun(1, "2026-01-01T00:00:00Z", 60)]);
    cache.upsertRuns("owner/repo", 1, [testRun(1, "2026-01-01T00:00:00Z", 90)]);

    const rows = cache.getRuns("owner/repo", 1);
    expect(rows.length).toBe(1);
    expect(rows[0]!.durationSeconds).toBe(90);
    cache.close();
  });

  test("keeps separate history per repo and per workflow", () => {
    const cache = new RunCache(dbPath);
    cache.upsertRuns("owner/repo-a", 1, [testRun(1, "2026-01-01T00:00:00Z", 60)]);
    cache.upsertRuns("owner/repo-a", 2, [testRun(1, "2026-01-01T00:00:00Z", 60)]);
    cache.upsertRuns("owner/repo-b", 1, [testRun(1, "2026-01-01T00:00:00Z", 60)]);

    expect(cache.getRuns("owner/repo-a", 1).length).toBe(1);
    expect(cache.getRuns("owner/repo-a", 2).length).toBe(1);
    expect(cache.getRuns("owner/repo-b", 1).length).toBe(1);
    expect(cache.getRuns("owner/nonexistent", 1).length).toBe(0);
    cache.close();
  });

  test("filters by branch when given, and returns all branches otherwise", () => {
    const cache = new RunCache(dbPath);
    cache.upsertRuns("owner/repo", 1, [
      testRun(1, "2026-01-01T00:00:00Z", 60, "main"),
      testRun(2, "2026-01-02T00:00:00Z", 90, "feature"),
    ]);

    expect(cache.getRuns("owner/repo", 1, { branch: "main" }).map((r) => r.runId)).toEqual([1]);
    expect(cache.getRuns("owner/repo", 1, { branch: "feature" }).map((r) => r.runId)).toEqual([2]);
    expect(cache.getRuns("owner/repo", 1).map((r) => r.runId)).toEqual([1, 2]);
    cache.close();
  });

  test("excludeBranch drops that branch's runs and keeps everything else", () => {
    const cache = new RunCache(dbPath);
    cache.upsertRuns("owner/repo", 1, [
      testRun(1, "2026-01-01T00:00:00Z", 60, "main"),
      testRun(2, "2026-01-02T00:00:00Z", 90, "feature"),
      testRun(3, "2026-01-03T00:00:00Z", 30, "another"),
    ]);

    expect(
      cache.getRuns("owner/repo", 1, { excludeBranch: "main" }).map((r) => r.runId),
    ).toEqual([2, 3]);
    cache.close();
  });

  test("creates the cache file on disk", () => {
    const cache = new RunCache(dbPath);
    cache.upsertRuns("owner/repo", 1, [testRun(1, "2026-01-01T00:00:00Z", 60)]);
    cache.close();
    expect(existsSync(dbPath)).toBe(true);
  });
});
