import { describe, expect, test } from "bun:test";
import { GhClient, resolveWorkflow, type GhRunner } from "./gh";
import type { Workflow } from "./types";

describe("GhClient", () => {
  test("ensureReady throws a friendly error when gh auth fails", async () => {
    const runner: GhRunner = async () => {
      throw new Error("not logged in");
    };
    const client = new GhClient(runner);
    await expect(client.ensureReady()).rejects.toThrow(/gh auth login/);
  });

  test("listOrgs parses newline-separated org logins and drops blanks", async () => {
    const runner: GhRunner = async () => "acme\n\nbeta\n";
    const client = new GhClient(runner);
    expect(await client.listOrgs()).toEqual(["acme", "beta"]);
  });

  test("listAllRepos merges personal and org repos, deduping and tolerating a failing org", async () => {
    const runner: GhRunner = async (args) => {
      const key = args.join(" ");
      if (key.startsWith("api user/orgs")) return "acme\nbroken-org\n";
      if (key.startsWith("repo list acme")) {
        return JSON.stringify([{ nameWithOwner: "acme/shared", pushedAt: "2025-01-01T00:00:00Z" }]);
      }
      if (key.startsWith("repo list broken-org")) {
        throw new Error("403 Forbidden");
      }
      if (key.startsWith("repo list --limit")) {
        return JSON.stringify([
          { nameWithOwner: "me/personal", pushedAt: "2026-01-02T00:00:00Z" },
          { nameWithOwner: "acme/shared", pushedAt: "2026-01-01T00:00:00Z" },
        ]);
      }
      throw new Error(`unexpected gh call: ${key}`);
    };

    const client = new GhClient(runner);
    const repos = await client.listAllRepos();

    expect(repos.map((r) => r.nameWithOwner).sort()).toEqual(["acme/shared", "me/personal"]);
  });

  test("listBranches parses newline-separated branch names and drops blanks", async () => {
    const runner: GhRunner = async () => "main\n\nfeature\n";
    const client = new GhClient(runner);
    expect(await client.listBranches("owner/repo")).toEqual(["main", "feature"]);
  });

  test("listSuccessfulRuns passes --branch only when a branch is given", async () => {
    let lastArgs: string[] = [];
    const runner: GhRunner = async (args) => {
      lastArgs = args;
      return "[]";
    };
    const client = new GhClient(runner);

    await client.listSuccessfulRuns("owner/repo", 1, 50);
    expect(lastArgs).not.toContain("--branch");

    await client.listSuccessfulRuns("owner/repo", 1, 50, "main");
    expect(lastArgs).toContain("--branch");
    expect(lastArgs[lastArgs.indexOf("--branch") + 1]).toBe("main");
  });
});

describe("resolveWorkflow", () => {
  const workflows: Workflow[] = [
    { id: 1, name: "CI Pipeline", state: "active" },
    { id: 2, name: "Deploy", state: "active" },
  ];

  test("matches by numeric id", () => {
    expect(resolveWorkflow(workflows, "2")).toEqual(workflows[1]);
  });

  test("matches by name, case-insensitively", () => {
    expect(resolveWorkflow(workflows, "ci pipeline")).toEqual(workflows[0]);
  });

  test("throws with the available names when nothing matches", () => {
    expect(() => resolveWorkflow(workflows, "nope")).toThrow(/CI Pipeline, Deploy/);
  });

  test("throws and suggests using the numeric id when multiple workflows share a name", () => {
    const duplicates: Workflow[] = [
      { id: 1, name: "CI", state: "active" },
      { id: 2, name: "CI", state: "active" },
    ];
    expect(() => resolveWorkflow(duplicates, "CI")).toThrow(/numeric --workflow id/);
  });
});
