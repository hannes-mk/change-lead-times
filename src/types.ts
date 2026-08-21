export interface Repo {
  nameWithOwner: string;
  pushedAt: string;
}

export interface Workflow {
  id: number;
  name: string;
  state: string;
}

export interface RawRun {
  databaseId: number;
  createdAt: string;
  updatedAt: string;
  displayTitle: string;
  headBranch: string;
}

export interface CachedRun {
  runId: number;
  createdAt: string;
  durationSeconds: number;
  displayTitle: string;
}
