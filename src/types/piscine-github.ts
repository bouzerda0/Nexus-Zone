export interface GithubRepoConfig {
  owner: string;
  repo: string;
  branch: string;
  subjectsRoot: string;
}

export interface GithubTreeEntry {
  path: string;
  type: "blob" | "tree";
  size?: number;
}

export interface GithubSubjectsIndex {
  branch: string;
  directories: string[];
  filesByDirectory: Record<string, GithubTreeEntry[]>;
  fetchedAt: number;
  source: "git-tree" | "contents-api";
}

export type GithubSubjectFileKind =
  | "markdown"
  | "image"
  | "pdf"
  | "code"
  | "data"
  | "other";

export interface GithubSubjectFile {
  name: string;
  path: string;
  relativePath: string;
  size: number | null;
  kind: GithubSubjectFileKind;
  rawUrl: string;
  githubUrl: string;
  isAudit: boolean;
}

export type GithubSubjectMatchStrategy =
  | "attrs-subject"
  | "explicit-map"
  | "exact-normalized"
  | "unmatched";

export interface GithubSubjectMatchResult {
  matched: boolean;
  subjectDir: string | null;
  matchStrategy: GithubSubjectMatchStrategy;
  confidence: "exact" | "normalized" | "none";
  debugInfo: {
    itemName: string;
    itemType: string;
    trackKey: string;
    triedCandidates: string[];
    reason: string;
  };
}

export interface MarkdownHeading {
  id: string;
  text: string;
  level: number;
}

export interface GithubSubjectContent {
  match: GithubSubjectMatchResult;
  subjectDir: string | null;
  branch: string;
  githubDirectoryUrl: string;
  files: GithubSubjectFile[];
  readmeFile: GithubSubjectFile | null;
  markdownFiles: GithubSubjectFile[];
  assets: GithubSubjectFile[];
  activeFilePath: string | null;
  activeMarkdown: string | null;
  headings: MarkdownHeading[];
  fetchedAt: number;
}
