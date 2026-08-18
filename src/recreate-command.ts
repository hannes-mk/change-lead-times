export function buildRecreateCommand(
  repo: string,
  workflowName: string,
  limit: number,
  clipPercentile: number,
): string {
  // "gh-actions-timeline" only resolves if the package is installed/linked
  // globally, which this project's setup never does — `bun run dev --` is
  // the command that actually works out of the box.
  return `bun run dev -- --repo ${shellQuote(repo)} --workflow ${shellQuote(workflowName)} --limit ${limit} --percentile ${clipPercentile}`;
}

function shellQuote(value: string): string {
  if (!/\s/.test(value)) return value;
  return `"${value.replace(/"/g, '\\"')}"`;
}
