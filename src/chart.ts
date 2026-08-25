import type { CachedRun } from "./types";

// Percentile-based clipping is only meaningful with enough samples; below this,
// a single slow run IS the 95th percentile, so skip clipping and plot as-is.
const MIN_RUNS_FOR_CLIPPING = 10;
export const DEFAULT_CLIP_PERCENTILE = 95;
// A 100th-percentile cap equals the true max, so nothing is ever clipped —
// this doubles as the "no clipping" choice without a separate code path.
export const CLIP_PERCENTILE_CHOICES = [90, 95, 99, 100] as const;

const DEFAULT_COLUMNS = 80;
const DEFAULT_ROWS = 24;
const MIN_HEIGHT = 5;
// Lines always printed below the grid: the x-axis baseline, its date labels,
// a blank separator, the stats line, the trend line, and the closing legend
// note.
const BASE_TRAILING_LINES = 6;
// "MM-DD" — full "YYYY-MM-DD" would eat too much width once ticks repeat.
const X_AXIS_LABEL_LENGTH = 5;
// A row exactly `columns` wide gets wrapped/clipped by some terminals; leave
// one column of slack so the last character always lands safely inside.
const WIDTH_SAFETY_MARGIN = 1;

const ANSI_CYAN = "\x1b[36m";
const ANSI_DIM = "\x1b[2m";
const ANSI_RESET = "\x1b[0m";

// Background reference lines, drawn at the same rows/columns as the axis
// ticks. Distinct from the "•" run marker, the "·" trend marker, and the
// solid "─"/"│" used for the axis baselines, so a grid never reads as a
// connecting line between points or gets mistaken for real data.
const GRID_HORIZONTAL = "╌";
const GRID_VERTICAL = "┊";
const GRID_INTERSECTION = "┼";
// Minimum rows between horizontal gridlines/labels — mirrors the spacing
// role X_AXIS_LABEL_LENGTH plays for x-axis ticks, just without a label-width
// constraint since a y label is only ever one row tall.
const MIN_Y_TICK_SPACING = 3;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export interface RenderChartOptions {
  terminal?: { columns: number; rows: number };
  clipPercentile?: number;
  color?: boolean;
}

export function renderChart(runs: CachedRun[], options: RenderChartOptions = {}): string {
  if (runs.length === 0) {
    return "No successful runs found for this workflow.";
  }

  const terminal = options.terminal ?? terminalSize();
  const clipPercentile = clamp(options.clipPercentile ?? DEFAULT_CLIP_PERCENTILE, 1, 100);
  const color = options.color ?? true;

  const minutes = runs.map((r) => r.durationSeconds / 60);

  const first = runs[0]!.createdAt.slice(0, 10);
  const last = runs[runs.length - 1]!.createdAt.slice(0, 10);

  // Cap is computed up front so the headline stats describe the same
  // percentile-clipped view that actually gets plotted, rather than the
  // unclipped raw values.
  const cap = runs.length >= MIN_RUNS_FOR_CLIPPING ? percentile(minutes, clipPercentile) : Math.max(...minutes);
  const clippedRuns = runs.filter((_, i) => minutes[i]! > cap);
  const plotted = minutes.map((m) => Math.min(m, cap));
  const plottedMax = Math.max(...plotted);

  const min = Math.min(...plotted);
  const avg = plotted.reduce((a, b) => a + b, 0) / plotted.length;
  const median = percentile(plotted, 50);

  const stats = [
    `Runs: ${runs.length}`,
    `Range: ${first} -> ${last}`,
    `Min: ${min.toFixed(1)}m  Avg: ${avg.toFixed(1)}m  Median: ${median.toFixed(1)}m  Max: ${plottedMax.toFixed(1)}m`,
  ].join("   ");

  if (runs.length === 1) {
    return `${stats}\nOnly one successful run found — need at least 2 to plot a trend.`;
  }

  const { columns, rows } = terminal;
  // Reserve exactly the lines that will actually print after the grid — a
  // clip-percentile note only when clipping is eligible, and a clipped-runs
  // detail line only when something was actually clipped — so the grid claims
  // every remaining row without pushing the full chart past the terminal.
  const trailingLines =
    BASE_TRAILING_LINES +
    (runs.length >= MIN_RUNS_FOR_CLIPPING ? 1 : 0) +
    (clippedRuns.length > 0 ? 1 : 0);
  const height = Math.max(rows - trailingLines, MIN_HEIGHT);
  const labelWidth = Math.max("0.0".length, plottedMax.toFixed(1).length);
  const availableWidth = Math.max(1, columns - labelWidth - 3 - WIDTH_SAFETY_MARGIN);

  const timesMs = runs.map((r) => new Date(r.createdAt).getTime());
  const firstMs = timesMs[0]!;
  const lastMs = timesMs[timesMs.length - 1]!;
  const spanMs = lastMs - firstMs;

  // Maps a point in time to a column stretched evenly across the full plot
  // width, so the x-axis reflects real elapsed time rather than run order —
  // a burst of runs on one day clusters together, a quiet stretch leaves a
  // gap, and multiple runs at (near) the same time simply share a column,
  // landing in whichever rows their own values put them.
  const columnOfTime = (t: number): number =>
    availableWidth <= 1 || spanMs === 0
      ? 0
      : clamp(Math.round(((t - firstMs) / spanMs) * (availableWidth - 1)), 0, availableWidth - 1);

  const pointsByColumn = new Map<number, number[]>();
  plotted.forEach((value, i) => {
    const col = columnOfTime(timesMs[i]!);
    const existing = pointsByColumn.get(col);
    if (existing) existing.push(value);
    else pointsByColumn.set(col, [value]);
  });

  // Fit against real elapsed days (not run index) so the trend reflects how
  // fast durations are actually changing over time, unaffected by how
  // bunched-up or sparse the runs happen to be.
  const daysSinceFirst = timesMs.map((t) => (t - firstMs) / MS_PER_DAY);
  const { slope, intercept } = linearRegression(daysSinceFirst, plotted);
  const spanDays = spanMs / MS_PER_DAY;
  const dayOfColumn = (c: number): number => (availableWidth <= 1 ? 0 : (c / (availableWidth - 1)) * spanDays);
  const trendValues = Array.from({ length: availableWidth }, (_, c) => slope * dayOfColumn(c) + intercept);

  // One date per column, derived directly from its position in the time
  // range — an evenly distributed calendar sequence, not the date of
  // whichever run happens to land nearest.
  const columnDates = Array.from({ length: availableWidth }, (_, c) => {
    const t = availableWidth <= 1 ? firstMs : firstMs + (c / (availableWidth - 1)) * spanMs;
    return new Date(t).toISOString().slice(0, 10);
  });

  const grid = renderScatter(pointsByColumn, trendValues, height, labelWidth, plottedMax, color, availableWidth);
  const xAxis = renderXAxis(columnDates, labelWidth);
  const lines = [`${grid}\n${xAxis}\n\n${stats}`];

  const trendStart = intercept;
  const trendEnd = slope * spanDays + intercept;
  lines.push(
    `Trend (linear regression): ${trendStart.toFixed(1)}m -> ${trendEnd.toFixed(1)}m over ${plotted.length} runs`,
  );

  // Reported unconditionally (whenever clipping is even eligible) so a
  // percentile that ends up clipping nothing — e.g. 100, or a percentile
  // above every outlier — is still visible instead of going unmentioned.
  if (runs.length >= MIN_RUNS_FOR_CLIPPING) {
    lines.push(
      clipPercentile === 100
        ? "Outlier clipping: disabled (100th percentile)"
        : `Outlier clipping: ${clipPercentile}th percentile`,
    );
  }

  if (clippedRuns.length > 0) {
    const details = clippedRuns
      .map((r) => `${r.createdAt.slice(0, 10)} (${(r.durationSeconds / 60).toFixed(1)}m)`)
      .join(", ");
    lines.push(
      `Chart capped at ${cap.toFixed(1)}m — ${clippedRuns.length} run(s) flattened to the cap: ${details}`,
    );
  }

  lines.push(
    "(y-axis: minutes, x-axis: calendar time, oldest -> newest — • run, · regression trend, ╌┊ tick grid)",
  );
  return lines.join("\n");
}

// Ordinary least squares over (x, y) pairs.
function linearRegression(xs: number[], ys: number[]): { slope: number; intercept: number } {
  const n = xs.length;
  let sumX = 0;
  let sumY = 0;
  let sumXY = 0;
  let sumXX = 0;
  for (let i = 0; i < n; i++) {
    sumX += xs[i]!;
    sumY += ys[i]!;
    sumXY += xs[i]! * ys[i]!;
    sumXX += xs[i]! * xs[i]!;
  }

  const denom = n * sumXX - sumX * sumX;
  const slope = denom === 0 ? 0 : (n * sumXY - sumX * sumY) / denom;
  const intercept = (sumY - slope * sumX) / n;
  return { slope, intercept };
}

function terminalSize(): { columns: number; rows: number } {
  return {
    columns: process.stdout.columns ?? DEFAULT_COLUMNS,
    rows: process.stdout.rows ?? DEFAULT_ROWS,
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

// Evenly spaced tick positions across [0, maxPos], at least minSpacing apart.
// Below that spacing there's only room for one tick, anchored at 0.
function evenTicks(maxPos: number, minSpacing: number, count: number): number[] {
  const tickCount = clamp(Math.floor(maxPos / minSpacing) + 1, 1, count);
  if (tickCount <= 1) return [0];
  return [...new Set(Array.from({ length: tickCount }, (_, i) => Math.round((i * maxPos) / (tickCount - 1))))];
}

// Column ticks for the x-axis: anchored so a full "MM-DD" label never runs
// past the right edge, shared between the baseline/labels and the vertical
// gridlines so both line up exactly.
function computeXTickColumns(width: number): number[] {
  const maxStart = Math.max(0, width - X_AXIS_LABEL_LENGTH);
  return evenTicks(maxStart, X_AXIS_LABEL_LENGTH + 1, width);
}

// Row ticks for the y-axis: no label-width constraint (a number is only ever
// one row tall), so — unlike the x-axis — the bottom row (value 0) is always
// included, even when the plot is too short for more than one other tick.
function computeYTickRows(height: number): number[] {
  const ticks = evenTicks(height - 1, MIN_Y_TICK_SPACING, height);
  const bottom = height - 1;
  return ticks.includes(bottom) ? ticks : [...ticks, bottom];
}

function renderScatter(
  pointsByColumn: Map<number, number[]>,
  trendValues: number[],
  height: number,
  labelWidth: number,
  max: number,
  color: boolean,
  width: number,
): string {
  const min = 0;
  const range = max - min;

  const rowOf = (v: number): number =>
    range === 0 ? height - 1 : Math.round((height - 1) * (1 - (clamp(v, min, max) - min) / range));

  const dim = (glyph: string): string => (color ? `${ANSI_DIM}${glyph}${ANSI_RESET}` : glyph);
  const trendMarker = color ? `${ANSI_CYAN}·${ANSI_RESET}` : "·";
  const grid: string[][] = Array.from({ length: height }, () => new Array(width).fill(" "));

  // Drawn in ascending priority — grid, then trend, then real runs — so each
  // layer only ever wins a cell over the one before it.
  const yTicks = computeYTickRows(height);
  const xTicks = computeXTickColumns(width);
  const yTickSet = new Set(yTicks);
  const xTickSet = new Set(xTicks);
  for (let row = 0; row < height; row++) {
    const isRowTick = yTickSet.has(row);
    for (let col = 0; col < width; col++) {
      const isColTick = xTickSet.has(col);
      if (isRowTick && isColTick) grid[row]![col] = dim(GRID_INTERSECTION);
      else if (isRowTick) grid[row]![col] = dim(GRID_HORIZONTAL);
      else if (isColTick) grid[row]![col] = dim(GRID_VERTICAL);
    }
  }
  trendValues.forEach((v, col) => {
    grid[rowOf(v)]![col] = trendMarker;
  });
  for (const [col, values] of pointsByColumn) {
    for (const v of values) {
      grid[rowOf(v)]![col] = "•";
    }
  }

  return grid
    .map((row, i) => {
      const rowValue = range === 0 ? min : max - (i / (height - 1)) * range;
      // Only tick rows get a number, mirroring the x-axis's sparse date labels.
      const label = yTickSet.has(i) ? rowValue.toFixed(1).padStart(labelWidth) : " ".repeat(labelWidth);
      return `${label} ┤ ${row.join("")}`;
    })
    .join("\n");
}

// Baseline + tick marks under the plot, with the ("MM-DD") date labels spaced
// far enough apart that they never overlap, however many points are plotted.
function renderXAxis(dates: string[], yAxisLabelWidth: number): string {
  const width = dates.length;
  const gutter = " ".repeat(yAxisLabelWidth);
  // Ticks always stay anchored within the plotted columns (never float into
  // unused terminal space to their right); a label is truncated rather than
  // dropped if the plot is narrower than a full "MM-DD" label. Shared with
  // renderScatter so the vertical gridlines land on exactly these columns.
  const tickStarts = computeXTickColumns(width);

  const baseline = new Array(width).fill("─");
  const labelsRow = new Array(width).fill(" ");
  for (const start of tickStarts) {
    baseline[start] = "┬";
    const label = dates[start]!.slice(5); // "YYYY-MM-DD" -> "MM-DD"
    for (let k = 0; k < label.length && start + k < width; k++) {
      labelsRow[start + k] = label[k]!;
    }
  }

  return [`${gutter} └ ${baseline.join("")}`, `${" ".repeat(yAxisLabelWidth + 3)}${labelsRow.join("")}`].join(
    "\n",
  );
}

function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 1) return sorted[0]!;
  const idx = (p / 100) * (sorted.length - 1);
  const lower = Math.floor(idx);
  const upper = Math.ceil(idx);
  if (lower === upper) return sorted[lower]!;
  const weight = idx - lower;
  return sorted[lower]! * (1 - weight) + sorted[upper]! * weight;
}
