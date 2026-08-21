# Get a graph of some GitHub Actions workflow over time.

> **No guarantees.** This is a personal tool, shared as-is with no warranty. It works for my purposes — it may or may not work for yours.

[![CI](https://github.com/hannes-mk/change-lead-times/actions/workflows/ci.yml/badge.svg)](https://github.com/hannes-mk/change-lead-times/actions/workflows/ci.yml)

A CLI that charts how the duration of a GitHub Actions workflow has changed over time, right in your terminal.

It pulls your recent successful workflow run son `main` via the `gh` CLI, plots run duration (in minutes) as an ASCII scatter chart with a linear regression trend line, and caches run history locally so the chart gets richer each time you run it.

![Example chart: run duration climbing from 1.6m to 8.3m over two months, with noisy day-to-day durations, a cyan regression trend line, and clipped outlier runs](assets/screenshot.svg)

## Requirements

- [Bun](https://bun.sh)
- [GitHub CLI (`gh`)](https://cli.github.com), authenticated (`gh auth login`)

## Install

```
bun install
```

## Usage

```
bun run dev
```

This walks you through picking a repository, a workflow, a branch, and an outlier-clipping percentile interactively. The branch prompt offers "All branches", "All branches except main" (when the repo has a `main` branch), and each individual branch.

All of the choices can also be passed as flags to skip the prompts:

| Flag               | Description                                                                 | Default |
| ------------------ | ---------------------------------------------------------------------------- | ------- |
| `--owner`          | Limit the repository picker to one owner (user or org)                      | —       |
| `--repo`           | Repository, as `owner/name` — skips the repository prompt                   | —       |
| `--workflow`       | Workflow name or numeric id — skips the workflow prompt                     | —       |
| `--branch`         | Branch to filter runs by — skips the branch prompt (omit for all branches)  | —       |
| `--exclude-branch` | Branch to exclude from the chart (e.g. `main`) — ignored if `--branch` is also set | —       |
| `--limit`          | Number of most recent successful runs to fetch and chart                    | `50`    |
| `--percentile`     | Clip the chart's y-axis at this percentile (`90`, `95`, `99`, or `100`) so a single slow run doesn't flatten the rest — `100` disables clipping | prompted |

Example, fully non-interactive:

```
bun run dev -- --repo your-org/your-repo --workflow CI --branch main --limit 100 --percentile 95
```

Or chart everything except `main`:

```
bun run dev -- --repo your-org/your-repo --workflow CI --exclude-branch main --limit 100 --percentile 95
```

## Run history cache

Fetched runs are cached in a local SQLite database (`$XDG_CACHE_HOME/gh-actions-timeline/cache.sqlite`, falling back to `~/.cache/gh-actions-timeline/cache.sqlite`), keyed by repo and workflow, with each run's branch recorded alongside it. Each run accumulates the cached history over time, while `--limit` still caps how many of the most recent runs are actually charted and how many new runs are fetched from GitHub. Selecting a branch filters the chart to runs on that branch; excluding a branch keeps everything else; "All branches" charts the full history regardless of which branch each run happened on.

Note: GitHub's API can only filter runs *to* one branch, not exclude one — so `--exclude-branch` fetches unfiltered and relies on the local cache to drop that branch's runs, which means the first fetch after switching to it may return fewer than `--limit` runs until the cache backfills over subsequent runs.

## Testing

```
bun test
```
