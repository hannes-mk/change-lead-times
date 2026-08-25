#!/usr/bin/env bun
import * as p from "@clack/prompts";
import { CLIP_PERCENTILE_CHOICES, DEFAULT_CLIP_PERCENTILE, renderChart } from "./chart";
import { RunCache } from "./cache";
import { GhClient, resolveWorkflow } from "./gh";
import { buildRecreateCommand } from "./recreate-command";

const DEFAULT_LIMIT = 50;

function parseArgs(argv: string[]): {
  owner?: string;
  limit?: number;
  repo?: string;
  workflow?: string;
  branch?: string;
  excludeBranch?: string;
  percentile?: number;
} {
  let owner: string | undefined;
  let repo: string | undefined;
  let workflow: string | undefined;
  let branch: string | undefined;
  let excludeBranch: string | undefined;
  let percentile: number | undefined;
  let limit: number | undefined;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--owner") owner = argv[++i];
    else if (argv[i] === "--limit") limit = Number(argv[++i]) || DEFAULT_LIMIT;
    else if (argv[i] === "--repo") repo = argv[++i];
    else if (argv[i] === "--workflow") workflow = argv[++i];
    else if (argv[i] === "--branch") branch = argv[++i];
    else if (argv[i] === "--exclude-branch") excludeBranch = argv[++i];
    else if (argv[i] === "--percentile") percentile = Number(argv[++i]);
  }
  return { owner, limit, repo, workflow, branch, excludeBranch, percentile };
}

// Each picker returns undefined once it has already told the user why via
// p.outro/p.cancel/p.log.error, so main() just needs to bail out on undefined.
async function pickRepo(gh: GhClient, owner: string | undefined): Promise<string | undefined> {
  const reposSpinner = p.spinner();
  reposSpinner.start(owner ? `Loading repositories for ${owner}` : "Loading repositories (personal + orgs)");
  const repos = owner ? await gh.listRepos(owner) : await gh.listAllRepos();
  reposSpinner.stop(`Loaded ${repos.length} repositories`);

  if (repos.length === 0) {
    p.outro("No repositories found.");
    return undefined;
  }

  const search = await p.text({
    message: "Search repositories (leave empty to show all)",
    defaultValue: "",
  });
  if (p.isCancel(search)) {
    p.cancel("Cancelled");
    return undefined;
  }

  const filterText = (search ?? "").toLowerCase();
  const sorted = repos
    .filter((r) => r.nameWithOwner.toLowerCase().includes(filterText))
    .sort((a, b) => (a.pushedAt < b.pushedAt ? 1 : -1));
  const filtered = filterText ? sorted.slice(0, 25) : sorted;

  if (filtered.length === 0) {
    p.outro("No repositories match that search.");
    return undefined;
  }

  const selected = await p.select({
    message: "Select a repository",
    options: filtered.map((r) => ({ value: r.nameWithOwner, label: r.nameWithOwner })),
  });
  if (p.isCancel(selected)) {
    p.cancel("Cancelled");
    return undefined;
  }
  return selected;
}

async function pickWorkflow(
  gh: GhClient,
  repo: string,
  workflowFlag: string | undefined,
): Promise<{ id: number; name: string } | undefined> {
  const workflowsSpinner = p.spinner();
  workflowsSpinner.start("Loading workflows");
  const workflows = await gh.listWorkflows(repo);
  workflowsSpinner.stop(`Loaded ${workflows.length} workflows`);

  if (workflows.length === 0) {
    p.outro("No active workflows found in this repository.");
    return undefined;
  }

  if (workflowFlag) {
    try {
      const resolved = resolveWorkflow(workflows, workflowFlag);
      return { id: resolved.id, name: resolved.name };
    } catch (err) {
      p.log.error((err as Error).message);
      process.exitCode = 1;
      return undefined;
    }
  }

  const selected = await p.select({
    message: "Select a workflow",
    options: workflows.map((w) => ({ value: w.id, label: w.name })),
  });
  if (p.isCancel(selected)) {
    p.cancel("Cancelled");
    return undefined;
  }
  return { id: selected, name: workflows.find((w) => w.id === selected)?.name ?? "workflow" };
}

const ALL_BRANCHES = "__all__";
const EXCLUDE_MAIN = "__exclude_main__";

interface BranchSelection {
  branch?: string;
  excludeBranch?: string;
}

// Returns {} for "all branches", undefined only on cancel/error.
async function pickBranch(
  gh: GhClient,
  repo: string,
  branchFlag: string | undefined,
  excludeBranchFlag: string | undefined,
): Promise<BranchSelection | undefined> {
  if (branchFlag) return { branch: branchFlag };
  if (excludeBranchFlag) return { excludeBranch: excludeBranchFlag };

  const branchesSpinner = p.spinner();
  branchesSpinner.start("Loading branches");
  const branches = await gh.listBranches(repo).catch(() => [] as string[]);
  branchesSpinner.stop(
    branches.length > 0 ? `Loaded ${branches.length} branches` : "Could not load branches",
  );

  const options = [{ value: ALL_BRANCHES, label: "All branches" }];
  // gh run list only supports filtering *to* one branch, not excluding one, so
  // this shortcut only makes sense (and is only offered) when "main" exists.
  if (branches.includes("main")) {
    options.push({ value: EXCLUDE_MAIN, label: "All branches except main" });
  }
  options.push(...branches.map((b) => ({ value: b, label: b })));

  const selected = await p.select({ message: "Select a branch", options });
  if (p.isCancel(selected)) {
    p.cancel("Cancelled");
    return undefined;
  }
  if (selected === ALL_BRANCHES) return {};
  if (selected === EXCLUDE_MAIN) return { excludeBranch: "main" };
  return { branch: selected };
}

function percentileLabel(value: number): string {
  if (value === 100) return "No clipping";
  return value === DEFAULT_CLIP_PERCENTILE ? `${value}th percentile (default)` : `${value}th percentile`;
}

async function pickClipPercentile(percentileFlag: number | undefined): Promise<number | undefined> {
  if (percentileFlag !== undefined) return percentileFlag;

  const selected = await p.select({
    message: "Outlier clipping (caps the chart so one slow run doesn't flatten the rest)",
    options: CLIP_PERCENTILE_CHOICES.map((value) => ({ value, label: percentileLabel(value) })),
    initialValue: DEFAULT_CLIP_PERCENTILE,
  });
  if (p.isCancel(selected)) {
    p.cancel("Cancelled");
    return undefined;
  }
  return selected;
}

async function pickLimit(limitFlag: number | undefined): Promise<number | undefined> {
  if (limitFlag !== undefined) return limitFlag;

  const selected = await p.text({
    message: "How many past measurements should be taken into account?",
    defaultValue: String(DEFAULT_LIMIT),
    placeholder: String(DEFAULT_LIMIT),
    validate: (value) => {
      if (value === "") return undefined;
      const parsed = Number(value);
      if (!Number.isInteger(parsed) || parsed <= 0) return "Enter a positive whole number";
      return undefined;
    },
  });
  if (p.isCancel(selected)) {
    p.cancel("Cancelled");
    return undefined;
  }
  return selected === "" ? DEFAULT_LIMIT : Number(selected);
}

async function main(): Promise<void> {
  const {
    owner,
    limit: limitFlag,
    repo: repoFlag,
    workflow: workflowFlag,
    branch: branchFlag,
    excludeBranch: excludeBranchFlag,
    percentile: percentileFlag,
  } = parseArgs(process.argv.slice(2));
  const gh = new GhClient();
  const cache = new RunCache();

  p.intro("GitHub Actions duration timeline");

  try {
    await gh.ensureReady();
  } catch (err) {
    p.log.error((err as Error).message);
    process.exitCode = 1;
    return;
  }

  const repo = repoFlag ?? (await pickRepo(gh, owner));
  if (!repo) return;

  const workflow = await pickWorkflow(gh, repo, workflowFlag);
  if (!workflow) return;

  const branchSelection = await pickBranch(gh, repo, branchFlag, excludeBranchFlag);
  if (!branchSelection) return;

  const clipPercentile = await pickClipPercentile(percentileFlag);
  if (clipPercentile === undefined) return;

  const limit = await pickLimit(limitFlag);
  if (limit === undefined) return;

  const runsSpinner = p.spinner();
  runsSpinner.start(`Fetching last ${limit} successful runs`);
  // excludeBranch has no gh CLI equivalent, so that case fetches unfiltered
  // and relies on the cache query below to drop the excluded branch's runs.
  const runs = await gh.listSuccessfulRuns(repo, workflow.id, limit, branchSelection.branch);
  cache.upsertRuns(repo, workflow.id, runs);
  const allRuns = cache.getRuns(repo, workflow.id, branchSelection);
  // The cache accumulates history across invocations, but --limit is a
  // display cap too — only chart the most recent `limit` cached runs.
  const displayRuns = allRuns.slice(-limit);
  runsSpinner.stop(`Fetched ${runs.length} runs (cached history: ${allRuns.length})`);
  cache.close();

  let branchSuffix = "";
  if (branchSelection.branch) branchSuffix = ` @ ${branchSelection.branch}`;
  else if (branchSelection.excludeBranch) branchSuffix = ` @ all branches except ${branchSelection.excludeBranch}`;

  console.log(`\n${repo} — ${workflow.name}${branchSuffix}\n`);
  console.log(renderChart(displayRuns, { clipPercentile }));
  console.log(
    `\nRecreate with: ${buildRecreateCommand(repo, workflow.name, limit, clipPercentile, branchSelection.branch, branchSelection.excludeBranch)}`,
  );

  p.outro("Done");
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
