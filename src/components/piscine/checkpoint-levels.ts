import type { PiscineProgramNode } from "@/types/piscine";

export interface CheckpointLevelSlice {
  key: string;
  levelNumber: number;
  label: string;
  difficulty: number | null;
  exercises: PiscineProgramNode[];
  validatedCount: number;
  totalCount: number;
  status: "completed" | "in_progress" | "not_started";
  orderOffset: number;
}

export function isCheckpointNodeType(rawType: string | null | undefined): boolean {
  if (!rawType) return false;
  const lower = rawType.toLowerCase().trim();
  return lower === "exam" || lower.includes("checkpoint");
}

function parseFiniteNumericTag(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return raw;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (/^-?\d+(\.\d+)?$/.test(trimmed)) {
      const n = Number(trimmed);
      return Number.isFinite(n) ? n : null;
    }
    const match = trimmed.match(/(?:level|lvl|diff|difficulty|stage|step)\s*[:#_-]?\s*(\d+)/i);
    if (match) {
      const n = Number(match[1]);
      return Number.isFinite(n) ? n : null;
    }
  }
  return null;
}

function normalizeIdentifier(raw: string): string {
  return raw
    .toLowerCase()
    .trim()
    .replace(/[-_\s]+/g, "");
}

export function extractLevelAndDifficulty(node: {
  name?: string | null;
  attrs?: Record<string, any> | null;
  relationAttrs?: Record<string, any> | null;
}): { level: number | null; difficulty: number | null } {
  const rel = node.relationAttrs ?? null;
  const attrs = node.attrs ?? null;

  const difficultyCandidates = [
    rel?.difficulty,
    rel?.diff,
    attrs?.difficulty,
    attrs?.diff,
    rel?.weight,
    attrs?.weight,
  ];
  let difficulty: number | null = null;
  for (const candidate of difficultyCandidates) {
    const parsed = parseFiniteNumericTag(candidate);
    if (parsed !== null) {
      difficulty = parsed;
      break;
    }
  }

  const levelCandidates = [
    rel?.level,
    rel?.examLevel,
    rel?.stage,
    rel?.step,
    rel?.group,
    attrs?.level,
    attrs?.examLevel,
    attrs?.stage,
    attrs?.step,
    attrs?.group,
  ];
  let level: number | null = null;
  for (const candidate of levelCandidates) {
    const parsed = parseFiniteNumericTag(candidate);
    if (parsed !== null) {
      level = parsed;
      break;
    }
  }

  if (level === null && node.name) {
    const nameMatch = node.name.match(/^(?:level|lvl|stage)\s*[-_#\s]*(\d+)$/i);
    if (nameMatch) {
      level = Number(nameMatch[1]);
    }
  }

  return { level, difficulty };
}

function buildLevelSlice(
  key: string,
  levelNumber: number,
  difficulty: number | null,
  exercises: PiscineProgramNode[],
  orderOffset: number,
  customLabel?: string
): CheckpointLevelSlice {
  const validatedCount = exercises.filter((e) => e.userStatus === "validated").length;
  const totalCount = exercises.length;
  const hasAnyActivity = exercises.some(
    (e) =>
      e.userStatus === "validated" ||
      e.userStatus === "in_progress" ||
      e.userStatus === "failed"
  );

  const status: CheckpointLevelSlice["status"] =
    totalCount > 0 && validatedCount === totalCount
      ? "completed"
      : hasAnyActivity
      ? "in_progress"
      : "not_started";

  return {
    key,
    levelNumber,
    label: customLabel || `Level ${levelNumber}`,
    difficulty,
    exercises,
    validatedCount,
    totalCount,
    status,
    orderOffset,
  };
}

function finalizeSlices(
  rawGroups: Array<{
    key: string;
    levelNumber: number;
    difficulty: number | null;
    exercises: PiscineProgramNode[];
    customLabel?: string;
  }>
): CheckpointLevelSlice[] {
  let offset = 0;
  return rawGroups
    .filter((g) => g.exercises.length > 0)
    .map((group) => {
      const slice = buildLevelSlice(
        group.key,
        group.levelNumber,
        group.difficulty,
        group.exercises,
        offset,
        group.customLabel
      );
      offset += group.exercises.length;
      return slice;
    });
}

function trySliceFromParentConfig(
  children: PiscineProgramNode[],
  parentAttrs: Record<string, any> | null | undefined
): CheckpointLevelSlice[] | null {
  if (!parentAttrs) return null;
  const rawLevels = parentAttrs.levels ?? parentAttrs.groups ?? parentAttrs.examLevels;
  if (!rawLevels) return null;

  const matchedIds = new Set<number>();
  const rawGroups: Array<{
    key: string;
    levelNumber: number;
    difficulty: number | null;
    exercises: PiscineProgramNode[];
  }> = [];

  const matchTokensToExercises = (tokens: unknown[]): PiscineProgramNode[] => {
    const matched: PiscineProgramNode[] = [];
    for (const token of tokens) {
      if (typeof token === "number") {
        const found = children.find((c) => c.id === token && !matchedIds.has(c.id));
        if (found) {
          matchedIds.add(found.id);
          matched.push(found);
        }
      } else if (typeof token === "string") {
        const norm = normalizeIdentifier(token);
        const found = children.find(
          (c) => !matchedIds.has(c.id) && normalizeIdentifier(c.name) === norm
        );
        if (found) {
          matchedIds.add(found.id);
          matched.push(found);
        }
      } else if (token && typeof token === "object") {
        const t = token as Record<string, any>;
        const idNum = parseFiniteNumericTag(t.id ?? t.objectId);
        const nameStr = typeof t.name === "string" ? normalizeIdentifier(t.name) : null;
        const found = children.find(
          (c) =>
            !matchedIds.has(c.id) &&
            ((idNum !== null && c.id === idNum) ||
              (nameStr !== null && normalizeIdentifier(c.name) === nameStr))
        );
        if (found) {
          matchedIds.add(found.id);
          matched.push(found);
        }
      }
    }
    return matched;
  };

  if (Array.isArray(rawLevels) && rawLevels.length > 0) {
    rawLevels.forEach((entry: any, idx: number) => {
      if (!entry || typeof entry !== "object") return;
      const tokens = Array.isArray(entry.exercises)
        ? entry.exercises
        : Array.isArray(entry.items)
        ? entry.items
        : Array.isArray(entry.children)
        ? entry.children
        : [];
      const exercises = matchTokensToExercises(tokens);
      if (exercises.length > 0) {
        const levelNum =
          parseFiniteNumericTag(entry.level ?? entry.stage ?? entry.index) ?? idx + 1;
        const diffNum = parseFiniteNumericTag(entry.difficulty ?? entry.diff);
        rawGroups.push({
          key: `cfg-level-${levelNum}-${idx}`,
          levelNumber: levelNum,
          difficulty: diffNum,
          exercises,
        });
      }
    });
  } else if (typeof rawLevels === "object" && !Array.isArray(rawLevels)) {
    const entries = Object.entries(rawLevels);
    entries.forEach(([keyLabel, entry], idx) => {
      const tokens = Array.isArray(entry)
        ? entry
        : entry && typeof entry === "object" && Array.isArray((entry as any).exercises)
        ? (entry as any).exercises
        : [];
      const exercises = matchTokensToExercises(tokens);
      if (exercises.length > 0) {
        const levelNum = parseFiniteNumericTag(keyLabel) ?? idx + 1;
        const diffNum =
          entry && typeof entry === "object" && !Array.isArray(entry)
            ? parseFiniteNumericTag((entry as any).difficulty ?? (entry as any).diff)
            : null;
        rawGroups.push({
          key: `cfg-map-${levelNum}-${idx}`,
          levelNumber: levelNum,
          difficulty: diffNum,
          exercises,
        });
      }
    });
  }

  if (rawGroups.length === 0) return null;

  rawGroups.sort((a, b) => a.levelNumber - b.levelNumber);
  const renumbered = rawGroups.map((g, idx) => ({
    ...g,
    levelNumber: idx + 1,
  }));

  const unmatched = children.filter((c) => !matchedIds.has(c.id));
  if (unmatched.length > 0) {
    renumbered.push({
      key: `cfg-level-extra`,
      levelNumber: renumbered.length + 1,
      difficulty: null,
      exercises: unmatched,
    });
  }

  return finalizeSlices(renumbered);
}

/**
 * Slices a Checkpoint / Exam's children into ordered Level groups matching Zone 01 checkpoints.
 * Never fabricates difficulty numbers when Zone 01 metadata omits them.
 */
export function sliceCheckpointIntoLevels(
  children: PiscineProgramNode[],
  parentAttrs?: Record<string, any> | null
): CheckpointLevelSlice[] {
  if (!Array.isArray(children) || children.length === 0) {
    return [];
  }

  // Strategy 1: Nested container nodes (e.g. Level 1 sub-nodes containing exercises)
  const hasNestedExerciseContainers = children.some((c) => c.children.length > 0);
  if (hasNestedExerciseContainers) {
    const nestedGroups = children.map((container, idx) => {
      const meta = extractLevelAndDifficulty(container);
      const childDifficulties = container.children
        .map((c) => extractLevelAndDifficulty(c).difficulty)
        .filter((d): d is number => d !== null);
      const difficulty = meta.difficulty ?? childDifficulties[0] ?? null;
      const exercises = container.children.length > 0 ? container.children : [container];
      return {
        key: `nested-${container.key}-${idx}`,
        levelNumber: meta.level ?? idx + 1,
        difficulty,
        exercises,
      };
    });
    nestedGroups.sort((a, b) => a.levelNumber - b.levelNumber);
    return finalizeSlices(
      nestedGroups.map((g, idx) => ({
        ...g,
        levelNumber: idx + 1,
      }))
    );
  }

  // Strategy 2: Parent checkpoint attrs defining explicit levels / groups
  const parentConfigured = trySliceFromParentConfig(children, parentAttrs);
  if (parentConfigured && parentConfigured.length > 0) {
    return parentConfigured;
  }

  // Strategy 3: Node / Relation difficulty or explicit level metadata
  const annotated = children.map((child, idx) => ({
    child,
    originalOrder: idx,
    ...extractLevelAndDifficulty(child),
  }));
  const hasExplicitLevel = annotated.some((item) => item.level !== null);
  const hasDifficulty = annotated.some((item) => item.difficulty !== null);

  if (hasExplicitLevel || hasDifficulty) {
    const groupsMap = new Map<
      string,
      {
        sortKey: number;
        difficulty: number | null;
        exercises: PiscineProgramNode[];
      }
    >();
    const unannotated: PiscineProgramNode[] = [];

    for (const item of annotated) {
      const primaryKey = item.level ?? item.difficulty;
      if (primaryKey === null) {
        unannotated.push(item.child);
        continue;
      }
      const bucketId = item.level !== null ? `lvl-${item.level}` : `diff-${item.difficulty}`;
      const existing = groupsMap.get(bucketId);
      if (existing) {
        existing.exercises.push(item.child);
        if (existing.difficulty === null && item.difficulty !== null) {
          existing.difficulty = item.difficulty;
        }
      } else {
        groupsMap.set(bucketId, {
          sortKey: primaryKey,
          difficulty: item.difficulty,
          exercises: [item.child],
        });
      }
    }

    const sortedBuckets = Array.from(groupsMap.entries())
      .sort((a, b) => a[1].sortKey - b[1].sortKey)
      .map(([bucketKey, bucket], idx) => ({
        key: `meta-${bucketKey}-${idx}`,
        levelNumber: idx + 1,
        difficulty: bucket.difficulty,
        exercises: bucket.exercises,
      }));

    if (unannotated.length > 0) {
      sortedBuckets.push({
        key: `meta-remaining`,
        levelNumber: sortedBuckets.length + 1,
        difficulty: null,
        exercises: unannotated,
      });
    }

    return finalizeSlices(sortedBuckets);
  }

  // Strategy 4: Shared object_child.index pooling (multiple exercises sharing the same index)
  const indexGroups = new Map<number, PiscineProgramNode[]>();
  for (const child of children) {
    const idx = Number.isFinite(child.index) ? child.index : 0;
    const list = indexGroups.get(idx);
    if (list) {
      list.push(child);
    } else {
      indexGroups.set(idx, [child]);
    }
  }

  const hasSharedIndexPools =
    indexGroups.size > 1 &&
    Array.from(indexGroups.values()).some((list) => list.length > 1);

  if (hasSharedIndexPools) {
    const sortedIndexGroups = Array.from(indexGroups.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([poolIdx, exercises], idx) => ({
        key: `pool-${poolIdx}-${idx}`,
        levelNumber: idx + 1,
        difficulty: null,
        exercises,
      }));
    return finalizeSlices(sortedIndexGroups);
  }

  // Strategy 5: Sequential fallback slicing for flat unannotated exercise lists
  if (children.length <= 4) {
    return finalizeSlices([
      {
        key: "seq-level-1",
        levelNumber: 1,
        difficulty: null,
        exercises: children,
      },
    ]);
  }

  const chunkSize = 3;
  const sequentialGroups: Array<{
    key: string;
    levelNumber: number;
    difficulty: number | null;
    exercises: PiscineProgramNode[];
  }> = [];

  for (let i = 0; i < children.length; i += chunkSize) {
    const levelNumber = sequentialGroups.length + 1;
    sequentialGroups.push({
      key: `seq-level-${levelNumber}`,
      levelNumber,
      difficulty: null,
      exercises: children.slice(i, i + chunkSize),
    });
  }

  return finalizeSlices(sequentialGroups);
}
