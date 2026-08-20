import { Database } from "bun:sqlite";
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { CachedRun, RawRun } from "./types";

function defaultCachePath(): string {
  const base = process.env.XDG_CACHE_HOME ?? join(homedir(), ".cache");
  const dir = join(base, "gh-actions-timeline");
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  return join(dir, "cache.sqlite");
}

export class RunCache {
  private readonly db: Database;

  constructor(path: string = defaultCachePath()) {
    this.db = new Database(path, { create: true });
    this.db.run(`
      CREATE TABLE IF NOT EXISTS runs (
        repo TEXT NOT NULL,
        run_id INTEGER NOT NULL,
        workflow_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        duration_seconds INTEGER NOT NULL,
        display_title TEXT NOT NULL,
        PRIMARY KEY (repo, workflow_id, run_id)
      )
    `);
  }

  upsertRuns(repo: string, workflowId: number, runs: RawRun[]): void {
    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO runs (repo, run_id, workflow_id, created_at, duration_seconds, display_title)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    const insertAll = this.db.transaction((rows: RawRun[]) => {
      for (const r of rows) {
        const durationSeconds = Math.round(
          (new Date(r.updatedAt).getTime() - new Date(r.createdAt).getTime()) / 1000,
        );
        stmt.run(repo, r.databaseId, String(workflowId), r.createdAt, durationSeconds, r.displayTitle);
      }
    });
    insertAll(runs);
  }

  getRuns(repo: string, workflowId: number): CachedRun[] {
    const rows = this.db
      .query(
        `SELECT run_id as runId, created_at as createdAt, duration_seconds as durationSeconds, display_title as displayTitle
         FROM runs
         WHERE repo = ? AND workflow_id = ?
         ORDER BY created_at ASC`,
      )
      .all(repo, String(workflowId)) as CachedRun[];
    return rows;
  }

  close(): void {
    this.db.close();
  }
}
