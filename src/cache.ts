import { Database } from "bun:sqlite";
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { CachedRun, RawRun } from "./types";

export interface RunFilter {
  branch?: string;
  excludeBranch?: string;
}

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
        branch TEXT NOT NULL DEFAULT '',
        PRIMARY KEY (repo, workflow_id, run_id)
      )
    `);
    // Databases created before branch filtering was added won't have this column yet.
    const hasBranchColumn = (this.db.query("PRAGMA table_info(runs)").all() as { name: string }[]).some(
      (col) => col.name === "branch",
    );
    if (!hasBranchColumn) {
      this.db.run("ALTER TABLE runs ADD COLUMN branch TEXT NOT NULL DEFAULT ''");
    }
  }

  upsertRuns(repo: string, workflowId: number, runs: RawRun[]): void {
    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO runs (repo, run_id, workflow_id, created_at, duration_seconds, display_title, branch)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    const insertAll = this.db.transaction((rows: RawRun[]) => {
      for (const r of rows) {
        const durationSeconds = Math.round(
          (new Date(r.updatedAt).getTime() - new Date(r.createdAt).getTime()) / 1000,
        );
        stmt.run(
          repo,
          r.databaseId,
          String(workflowId),
          r.createdAt,
          durationSeconds,
          r.displayTitle,
          r.headBranch,
        );
      }
    });
    insertAll(runs);
  }

  getRuns(repo: string, workflowId: number, filter: RunFilter = {}): CachedRun[] {
    const conditions = ["repo = ?", "workflow_id = ?"];
    const params: (string | number)[] = [repo, String(workflowId)];
    if (filter.branch) {
      conditions.push("branch = ?");
      params.push(filter.branch);
    }
    if (filter.excludeBranch) {
      conditions.push("branch != ?");
      params.push(filter.excludeBranch);
    }
    const rows = this.db
      .query(
        `SELECT run_id as runId, created_at as createdAt, duration_seconds as durationSeconds, display_title as displayTitle
         FROM runs
         WHERE ${conditions.join(" AND ")}
         ORDER BY created_at ASC`,
      )
      .all(...params) as CachedRun[];
    return rows;
  }

  close(): void {
    this.db.close();
  }
}
