import { describe, expect, test } from "bun:test";
import { renderChart } from "./chart";
import type { CachedRun } from "./types";

const TERMINAL = { columns: 80, rows: 24 };

function testCachedRun(runId: number, createdAt: string, durationSeconds: number): CachedRun {
  return { runId, createdAt, durationSeconds, displayTitle: `run ${runId}` };
}

describe("renderChart", () => {
  test("reports no data when there are no runs", () => {
    expect(renderChart([], { terminal: TERMINAL })).toBe("No successful runs found for this workflow.");
  });

  test("includes min/avg/max in minutes and the date range", () => {
    const runs = [
      testCachedRun(1, "2026-01-01T00:00:00Z", 60), // 1m
      testCachedRun(2, "2026-01-02T00:00:00Z", 120), // 2m
      testCachedRun(3, "2026-01-03T00:00:00Z", 180), // 3m
    ];

    const output = renderChart(runs, { terminal: TERMINAL });

    expect(output).toContain("Runs: 3");
    expect(output).toContain("2026-01-01");
    expect(output).toContain("2026-01-03");
    expect(output).toContain("Min: 1.0m");
    expect(output).toContain("Avg: 2.0m");
    expect(output).toContain("Max: 3.0m");
  });

  test("handles a single run without dividing by zero", () => {
    const output = renderChart([testCachedRun(1, "2026-01-01T00:00:00Z", 90)], { terminal: TERMINAL });
    expect(output).toContain("Runs: 1");
    expect(output).toContain("Min: 1.5m  Avg: 1.5m  Max: 1.5m");
  });

  test("does not clip a small sample even if it has a slow run", () => {
    const runs = [
      testCachedRun(1, "2026-01-01T00:00:00Z", 60),
      testCachedRun(2, "2026-01-02T00:00:00Z", 120),
      testCachedRun(3, "2026-01-03T00:00:00Z", 180),
    ];
    expect(renderChart(runs, { terminal: TERMINAL })).not.toContain("Chart capped");
  });

  test("clips a single extreme outlier out of a large sample and lists it", () => {
    const normalRuns = Array.from({ length: 12 }, (_, i) =>
      testCachedRun(i + 1, `2026-01-${String(i + 1).padStart(2, "0")}T00:00:00Z`, 5 * 60),
    );
    const outlier = testCachedRun(13, "2026-01-13T00:00:00Z", 300 * 60);
    const output = renderChart([...normalRuns, outlier], { terminal: TERMINAL });

    expect(output).toContain("Chart capped");
    expect(output).toContain("2026-01-13 (300.0m)");
    expect(output).toContain("Max: 300.0m");
  });

  test("plots discrete markers instead of connecting lines between data points", () => {
    const runs = [
      testCachedRun(1, "2026-01-01T00:00:00Z", 60),
      testCachedRun(2, "2026-01-02T00:00:00Z", 120),
      testCachedRun(3, "2026-01-03T00:00:00Z", 180),
    ];
    const output = renderChart(runs, { terminal: TERMINAL });
    const dataRows = output.split("\n").filter((line) => line.includes("┤"));

    expect(dataRows.some((line) => line.includes("•"))).toBe(true);
    for (const lineGlyph of ["─", "│", "╭", "╮", "╰", "╯"]) {
      for (const row of dataRows) {
        expect(row).not.toContain(lineGlyph);
      }
    }
  });

  test("y-axis always starts at 0 regardless of the smallest run duration", () => {
    const runs = [
      testCachedRun(1, "2026-01-01T00:00:00Z", 50 * 60),
      testCachedRun(2, "2026-01-02T00:00:00Z", 60 * 60),
    ];
    const output = renderChart(runs, { terminal: TERMINAL });

    // Data rows are built top (max) to bottom (0), so the last "┤" row is the bottom one.
    const dataRows = output.split("\n").filter((line) => line.includes("┤"));
    expect(dataRows.at(-1)).toMatch(/^\s*0\.0 ┤/);
  });

  test("adds an x-axis baseline with non-overlapping date tick labels", () => {
    const runs = Array.from({ length: 10 }, (_, i) =>
      testCachedRun(i + 1, `2026-01-${String(i + 1).padStart(2, "0")}T00:00:00Z`, 60),
    );
    const output = renderChart(runs, { terminal: TERMINAL });

    expect(output).toContain("└");
    expect(output).toContain("┬");
    expect(output).toMatch(/\d{2}-\d{2}/);
  });

  test("spaces out x-axis date labels so they never overlap", () => {
    const runs = Array.from({ length: 60 }, (_, i) =>
      testCachedRun(i + 1, `2026-01-${String((i % 28) + 1).padStart(2, "0")}T00:00:00Z`, 60),
    );
    const output = renderChart(runs, { terminal: { columns: 60, rows: 24 } });
    const labelsLine = output.split("\n").find((line) => /\d{2}-\d{2}/.test(line))!;
    const labels = [...labelsLine.matchAll(/\d{2}-\d{2}/g)];

    expect(labels.length).toBeGreaterThan(1);
    for (let i = 1; i < labels.length; i++) {
      const prevEnd = labels[i - 1]!.index! + labels[i - 1]![0].length;
      expect(labels[i]!.index!).toBeGreaterThanOrEqual(prevEnd + 1);
    }
  });

  test("plot height tracks the terminal's row count", () => {
    const runs = [
      testCachedRun(1, "2026-01-01T00:00:00Z", 60),
      testCachedRun(2, "2026-01-02T00:00:00Z", 120),
    ];

    const short = renderChart(runs, { terminal: { columns: 80, rows: 15 } });
    const tall = renderChart(runs, { terminal: { columns: 80, rows: 35 } });

    const plotRowCount = (output: string) => output.split("\n\n")[0]!.split("\n").length;
    expect(plotRowCount(tall)).toBeGreaterThan(plotRowCount(short));
  });

  test("keeps every run when it fits within the terminal width", () => {
    const runs = Array.from({ length: 20 }, (_, i) => testCachedRun(i + 1, "2026-01-01T00:00:00Z", 60));
    const output = renderChart(runs, { terminal: TERMINAL });
    expect(output).not.toContain("evenly sampled");
  });

  test("downsamples evenly when there are more runs than terminal columns allow", () => {
    const runs = Array.from({ length: 200 }, (_, i) => testCachedRun(i + 1, "2026-01-01T00:00:00Z", 60));
    const narrow = { columns: 40, rows: 24 };
    const output = renderChart(runs, { terminal: narrow });

    expect(output).toMatch(/Showing \d+ of 200 runs, evenly sampled to fit the terminal width \(40 cols\)/);

    const plotWidth = output.split("\n\n")[0]!.split("\n")[0]!.split("┤")[1]!.length;
    expect(plotWidth).toBeLessThanOrEqual(narrow.columns);
  });

  test("defaults to the 95th percentile when none is given", () => {
    const normalRuns = Array.from({ length: 12 }, (_, i) =>
      testCachedRun(i + 1, "2026-01-01T00:00:00Z", 5 * 60),
    );
    const outlier = testCachedRun(13, "2026-01-13T00:00:00Z", 300 * 60);
    const output = renderChart([...normalRuns, outlier], { terminal: TERMINAL });
    expect(output).toContain("95th percentile");
  });

  test("honors a custom clip percentile", () => {
    const normalRuns = Array.from({ length: 12 }, (_, i) =>
      testCachedRun(i + 1, "2026-01-01T00:00:00Z", 5 * 60),
    );
    const outlier = testCachedRun(13, "2026-01-13T00:00:00Z", 300 * 60);
    const output = renderChart([...normalRuns, outlier], { terminal: TERMINAL, clipPercentile: 99 });
    expect(output).toContain("99th percentile");
  });

  test("a 100th percentile disables clipping entirely", () => {
    const normalRuns = Array.from({ length: 12 }, (_, i) =>
      testCachedRun(i + 1, "2026-01-01T00:00:00Z", 5 * 60),
    );
    const outlier = testCachedRun(13, "2026-01-13T00:00:00Z", 300 * 60);
    const output = renderChart([...normalRuns, outlier], { terminal: TERMINAL, clipPercentile: 100 });
    expect(output).not.toContain("Chart capped");
  });

  test("clamps an out-of-range clip percentile instead of producing nonsense", () => {
    const normalRuns = Array.from({ length: 12 }, (_, i) =>
      testCachedRun(i + 1, "2026-01-01T00:00:00Z", 5 * 60),
    );
    const outlier = testCachedRun(13, "2026-01-13T00:00:00Z", 300 * 60);
    const output = renderChart([...normalRuns, outlier], { terminal: TERMINAL, clipPercentile: 500 });
    expect(output).toContain("100th percentile");
    expect(output).not.toContain("Chart capped");
  });

  test("reports an increasing linear regression trend", () => {
    const runs = Array.from({ length: 10 }, (_, i) =>
      testCachedRun(i + 1, `2026-01-${String(i + 1).padStart(2, "0")}T00:00:00Z`, (i + 1) * 60),
    );
    const output = renderChart(runs, { terminal: TERMINAL });

    const match = output.match(/Trend \(linear regression\): (-?\d+\.\d)m -> (-?\d+\.\d)m over 10 runs/);
    expect(match).not.toBeNull();
    expect(Number(match![2])).toBeGreaterThan(Number(match![1]));
  });

  test("reports a decreasing linear regression trend", () => {
    const runs = Array.from({ length: 10 }, (_, i) =>
      testCachedRun(i + 1, `2026-01-${String(i + 1).padStart(2, "0")}T00:00:00Z`, (10 - i) * 60),
    );
    const output = renderChart(runs, { terminal: TERMINAL });

    const match = output.match(/Trend \(linear regression\): (-?\d+\.\d)m -> (-?\d+\.\d)m over 10 runs/);
    expect(match).not.toBeNull();
    expect(Number(match![2])).toBeLessThan(Number(match![1]));
  });

  test("draws the regression line with a distinct marker from actual runs", () => {
    // Noisy zig-zag: the fitted trend is roughly flat, but individual runs
    // bounce well above/below it, so the "·" trend marker lands on its own cells.
    const runs = Array.from({ length: 20 }, (_, i) =>
      testCachedRun(i + 1, "2026-01-01T00:00:00Z", (i % 2 === 0 ? 1 : 20) * 60),
    );
    const output = renderChart(runs, { terminal: TERMINAL });

    expect(output).toContain("•");
    expect(output).toContain("·");
    expect(output).toContain("regression trend");
  });

  test("colors the regression line only when explicitly requested", () => {
    const runs = Array.from({ length: 20 }, (_, i) =>
      testCachedRun(i + 1, "2026-01-01T00:00:00Z", (i % 2 === 0 ? 1 : 20) * 60),
    );

    const plain = renderChart(runs, { terminal: TERMINAL, color: false });
    const colored = renderChart(runs, { terminal: TERMINAL, color: true });

    expect(plain).not.toContain("\x1b[");
    expect(colored).toContain("\x1b[36m·\x1b[0m");
  });
});
