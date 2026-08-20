# gh-actions-timeline

[![CI](https://github.com/hannes-mk/change-lead-times/actions/workflows/ci.yml/badge.svg)](https://github.com/hannes-mk/change-lead-times/actions/workflows/ci.yml)

A CLI that charts how the duration of a GitHub Actions workflow has changed over time, right in your terminal.

It pulls your recent successful workflow runs via the `gh` CLI, plots run duration (in minutes) as an ASCII scatter chart with a linear regression trend line, and caches run history locally so the chart gets richer each time you run it.

```ansi
your-org/your-repo — CI

9.2 ┤                                                                   •
8.5 ┤                                                                •[36m·[0m[36m·[0m•
7.8 ┤                                                         • [36m·[0m[36m·[0m[36m·[0m[36m·[0m[36m·[0m[36m·[0m  •
7.1 ┤                                                    [36m·[0m[36m·[0m•[36m·[0m[36m·[0m[36m·[0m[36m·[0m•  •     
6.4 ┤                                             [36m·[0m[36m·[0m•[36m·[0m•[36m·[0m[36m·[0m•               
5.6 ┤                                      [36m·[0m•[36m·[0m[36m·[0m•[36m·[0m•                       
4.9 ┤                             • •[36m·[0m[36m·[0m[36m·[0m[36m·[0m[36m·[0m•                              
4.2 ┤                     •   [36m·[0m[36m·[0m[36m·[0m[36m·[0m[36m·[0m[36m·[0m   •                                 
3.5 ┤                  [36m·[0m•[36m·[0m[36m·[0m[36m·[0m[36m·[0m• •                                         
2.8 ┤           •[36m·[0m[36m·[0m•[36m·[0m•[36m·[0m                                                  
2.1 ┤    •[36m·[0m•[36m·[0m[36m·[0m•[36m·[0m                                                         
1.4 ┤ •[36m·[0m[36m·[0m                                                                
0.7 ┤                                                                    
0.0 ┤                                                                    
    └ ┬─────┬─────┬──────┬─────┬─────┬─────┬─────┬──────┬─────┬─────┬────
      06-01 06-06 06-10  06-16 06-21 06-25 06-30 07-05  07-10 07-15 07-20

Runs: 31   Range: 2026-06-01 -> 2026-07-23   Min: 1.5m  Avg: 5.6m  Max: 16.0m
Trend (linear regression): 1.5m -> 8.3m over 31 runs
Outlier clipping: 95th percentile
Chart capped at 9.2m — 2 run(s) flattened to the cap: 2026-07-29 (9.5m), 2026-07-23 (16.0m)
(y-axis: minutes, x-axis: calendar time, oldest -> newest — • run, · regression trend)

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
