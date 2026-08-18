# gh-actions-timeline

A CLI that charts how the duration of a GitHub Actions workflow has changed over time, right in your terminal.

It pulls your recent successful workflow runs via the `gh` CLI, plots run duration (in minutes) as an ASCII scatter chart with a linear regression trend line, and caches run history locally so the chart gets richer each time you run it.

```
your-org/your-repo — CI

 12.3 ┤                                    ·
  9.8 ┤              •           ·  •  ·
  7.4 ┤        •  ·     •     ·        •
  4.9 ┤   •  ·                 •
  2.5 ┤ ·
      └ ┬────┬────┬────┬────┬────┬────┬────
        06-01 06-05 06-10 06-15 06-20 06-25 06-30

Runs: 50   Range: 2026-06-01 -> 2026-06-30   Min: 2.1m  Avg: 6.8m  Max: 12.9m
Trend (linear regression): 3.2m -> 9.1m over 50 runs

Recreate with: bun run dev -- --repo your-org/your-repo --workflow CI --limit 50 --percentile 95
```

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

This walks you through picking a repository, a workflow, and an outlier-clipping percentile interactively.

All of the choices can also be passed as flags to skip the prompts:

| Flag           | Description                                                                 | Default |
| -------------- | ---------------------------------------------------------------------------- | ------- |
| `--owner`      | Limit the repository picker to one owner (user or org)                      | —       |
| `--repo`       | Repository, as `owner/name` — skips the repository prompt                   | —       |
| `--workflow`   | Workflow name or numeric id — skips the workflow prompt                     | —       |
| `--limit`      | Number of most recent successful runs to fetch and chart                    | `50`    |
| `--percentile` | Clip the chart's y-axis at this percentile (`90`, `95`, `99`, or `100`) so a single slow run doesn't flatten the rest — `100` disables clipping | prompted |

Example, fully non-interactive:

```
bun run dev -- --repo your-org/your-repo --workflow CI --limit 100 --percentile 95
```

## Run history cache

Fetched runs are cached in a local SQLite database (`$XDG_CACHE_HOME/gh-actions-timeline/cache.sqlite`, falling back to `~/.cache/gh-actions-timeline/cache.sqlite`), keyed by repo and workflow. Each run accumulates the cached history over time, while `--limit` still caps how many of the most recent runs are actually charted and how many new runs are fetched from GitHub.

## Testing

```
bun test
```
