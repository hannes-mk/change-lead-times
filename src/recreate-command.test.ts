import { describe, expect, test } from "bun:test";
import { buildRecreateCommand } from "./recreate-command";

describe("buildRecreateCommand", () => {
  test("does not quote values without whitespace", () => {
    expect(buildRecreateCommand("owner/repo", "CI", 50, 95)).toBe(
      "bun run dev -- --repo owner/repo --workflow CI --limit 50 --percentile 95",
    );
  });

  test("quotes values containing whitespace", () => {
    expect(buildRecreateCommand("owner/repo", "CI Pipeline", 100, 99)).toBe(
      'bun run dev -- --repo owner/repo --workflow "CI Pipeline" --limit 100 --percentile 99',
    );
  });

  test("escapes embedded double quotes", () => {
    expect(buildRecreateCommand("owner/repo", 'Build "prod"', 50, 95)).toBe(
      'bun run dev -- --repo owner/repo --workflow "Build \\"prod\\"" --limit 50 --percentile 95',
    );
  });
});
