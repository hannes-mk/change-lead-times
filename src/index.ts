#!/usr/bin/env bun
import * as p from "@clack/prompts";
import { CLIP_PERCENTILE_CHOICES, DEFAULT_CLIP_PERCENTILE, renderChart } from "./chart";
import { RunCache } from "./cache";
import { GhClient, resolveWorkflow } from "./gh";
import { buildRecreateCommand } from "./recreate-command";

function parseArgs(argv: string[]): {
  owner?: string;
  limit: number;
  repo?: string;
  workflow?: string;
  percentile?: number;
} {
  let owner: string | undefined;
  let repo: string | undefined;
  let workflow: string | undefined;
  let percentile: number | undefined;
  let limit = 50;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--owner") owner = argv[++i];
    else if (argv[i] === "--limit") limit = Number(argv[++i]) || 50;
    else if (argv[i] === "--repo") repo = argv[++i];
    else if (argv[i] === "--workflow") workflow = argv[++i];
    else if (argv[i] === "--percentile") percentile = Number(argv[++i]);
  }
  return { owner, limit, repo, workflow, percentile };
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

async function main(): Promise<void> {
  const {
    owner,
    limit,
    repo: repoFlag,
    workflow: workflowFlag,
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

  const clipPercentile = await pickClipPercentile(percentileFlag);
  if (clipPercentile === undefined) return;

  const runsSpinner = p.spinner();
  runsSpinner.start(`Fetching last ${limit} successful runs`);
  const runs = await gh.listSuccessfulRuns(repo, workflow.id, limit);
  cache.upsertRuns(repo, workflow.id, runs);
  const allRuns = cache.getRuns(repo, workflow.id);
  // The cache accumulates history across invocations, but --limit is a
  // display cap too — only chart the most recent `limit` cached runs.
  const displayRuns = allRuns.slice(-limit);
  runsSpinner.stop(`Fetched ${runs.length} runs (cached history: ${allRuns.length})`);
  cache.close();

  console.log(`\n${repo} — ${workflow.name}\n`);
  console.log(renderChart(displayRuns, { clipPercentile }));
  console.log(`\nRecreate with: ${buildRecreateCommand(repo, workflow.name, limit, clipPercentile)}`);

  p.outro("Done");
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
