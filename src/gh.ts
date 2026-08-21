import type { RawRun, Repo, Workflow } from "./types";

export type GhRunner = (args: string[]) => Promise<string>;

export const defaultGhRunner: GhRunner = async (args) => {
  const proc = Bun.spawn(["gh", ...args], { stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (exitCode !== 0) {
    throw new Error(`gh ${args.join(" ")} failed: ${stderr.trim()}`);
  }
  return stdout;
};

export class GhClient {
  constructor(private readonly run: GhRunner = defaultGhRunner) {}

  async ensureReady(): Promise<void> {
    try {
      await this.run(["auth", "status"]);
    } catch {
      throw new Error(
        "gh is not installed or not authenticated. Install it from https://cli.github.com and run `gh auth login`.",
      );
    }
  }

  async listRepos(owner?: string): Promise<Repo[]> {
    const args = ["repo", "list"];
    if (owner) args.push(owner);
    args.push(
      "--limit",
      "200",
      "--json",
      "nameWithOwner,pushedAt",
      "--no-archived",
    );
    const out = await this.run(args);
    return JSON.parse(out) as Repo[];
  }

  // Only returns orgs visible with the token's current scopes (public membership,
  // or private membership if `read:org` was granted) — private orgs the token
  // can't see won't show up here even though `gh repo list <org>` would still work.
  async listOrgs(): Promise<string[]> {
    const out = await this.run(["api", "user/orgs", "--jq", ".[].login"]);
    return out
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
  }

  async listAllRepos(): Promise<Repo[]> {
    const orgs = await this.listOrgs().catch(() => [] as string[]);
    const owners: (string | undefined)[] = [undefined, ...orgs];
    const results = await Promise.all(
      owners.map((owner) => this.listRepos(owner).catch(() => [] as Repo[])),
    );

    const merged = new Map<string, Repo>();
    for (const repos of results) {
      for (const repo of repos) merged.set(repo.nameWithOwner, repo);
    }
    return [...merged.values()];
  }

  async listWorkflows(repo: string): Promise<Workflow[]> {
    const out = await this.run([
      "workflow",
      "list",
      "--repo",
      repo,
      "--json",
      "id,name,state",
      "--limit",
      "100",
    ]);
    const all = JSON.parse(out) as Workflow[];
    return all.filter((w) => w.state === "active");
  }

  async listSuccessfulRuns(
    repo: string,
    workflowId: number,
    limit: number,
    branch?: string,
  ): Promise<RawRun[]> {
    const args = [
      "run",
      "list",
      "--repo",
      repo,
      "--workflow",
      String(workflowId),
      "--status",
      "success",
      "--json",
      "databaseId,createdAt,updatedAt,displayTitle,headBranch",
      "-L",
      String(limit),
    ];
    if (branch) args.push("--branch", branch);
    const out = await this.run(args);
    return JSON.parse(out) as RawRun[];
  }

  async listBranches(repo: string): Promise<string[]> {
    const out = await this.run([
      "api",
      `repos/${repo}/branches`,
      "--paginate",
      "--jq",
      ".[].name",
    ]);
    return out
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
  }
}

// Accepts either a numeric workflow id or a workflow name (case-insensitive) so
// --workflow can be typed by hand without looking up the id first.
export function resolveWorkflow(workflows: Workflow[], flag: string): Workflow {
  const asId = flag.trim() !== "" ? Number(flag) : Number.NaN;
  if (!Number.isNaN(asId)) {
    const byId = workflows.find((w) => w.id === asId);
    if (byId) return byId;
  }

  const matches = workflows.filter((w) => w.name.toLowerCase() === flag.toLowerCase());
  if (matches.length === 1) return matches[0]!;
  if (matches.length > 1) {
    throw new Error(
      `Multiple workflows named "${flag}" — use the numeric --workflow id instead: ${matches
        .map((w) => `${w.name} (${w.id})`)
        .join(", ")}`,
    );
  }

  throw new Error(
    `No workflow found matching "${flag}". Available: ${workflows.map((w) => w.name).join(", ")}`,
  );
}
