/**
 * 按清单找回：解析 MoDL 导出的未完成文件清单，并在 PikPak 文件夹树中按文件名匹配候选。
 * 这里只放纯逻辑，不依赖 Vue / Naive UI，方便离线单测。
 */
import type { PikPakFile } from "@/api/types";
import { stripLtxSuffix } from "./filename-clean.ts";

export interface RecoverEntry {
  name: string;
  pathHint: string;
  size: number;
}

export interface RecoverParseResult {
  entries: RecoverEntry[];
  warnings: string[];
}

export interface RecoverCandidate {
  file: PikPakFile;
  path: string;
}

export interface RecoverGroup {
  entry: RecoverEntry;
  candidates: RecoverCandidate[];
  ambiguous: boolean;
}

export interface RecoverScanProgress {
  foldersScanned: number;
  filesScanned: number;
  matchedEntries: number;
}

export interface RecoverScanResult {
  groups: RecoverGroup[];
  cancelled: boolean;
  foldersScanned: number;
  filesScanned: number;
}

export type RecoverScope = 'all' | 'current' | 'custom';

/**
 * 按扫描范围生成起点。打开子文件夹或选择文件夹扫描时，起点路径传空串，让匹配结果的
 * candidate.path 相对该起点本身，避免把当前/所选文件夹名再当作一层目录写进下载路径
 * （例如在 /xm 里扫描，保存到下载器根目录时不应再多出 xm/ 前缀）。
 */
export function recoverScanRoots(input: {
  scope: RecoverScope;
  currentFolderId: string;
  pickedFolderId?: string;
}): Array<{ id: string; path: string }> {
  if (input.scope === 'custom' && input.pickedFolderId) return [{ id: input.pickedFolderId, path: '' }];
  if (input.scope === 'current' && input.currentFolderId) return [{ id: input.currentFolderId, path: '' }];
  return [{ id: '', path: '' }];
}

export interface RecoverScanOptions {
  /** 扫描起点；path 为相对「我的文件」的文件夹路径前缀（整个网盘根传 ""） */
  roots: Array<{ id: string; path: string }>;
  entries: RecoverEntry[];
  listFiles: (parentId: string, pageToken: string) => Promise<{ files: PikPakFile[]; next_page_token?: string }>;
  onProgress?: (progress: RecoverScanProgress) => void;
  isCancelled?: () => boolean;
}

const SCAN_CONCURRENCY = 3;
const MAX_PAGES_PER_FOLDER = 100;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 路径样式文本规范化：去空白、反斜杠转 `/`、去掉开头的 `./`（不做 URL 解码）。 */
function normalizePathText(raw: string): string {
  let path = raw.trim().replace(/\\/g, "/");
  while (path.startsWith("./")) path = path.slice(2);
  return path.trim();
}

/** 路径最后一个非空段。 */
function lastPathSegment(path: string): string {
  const segments = path.split("/");
  for (let index = segments.length - 1; index >= 0; index -= 1) {
    const segment = segments[index].trim();
    if (segment) return segment;
  }
  return "";
}

/** 只有正的有限数字（或数字字符串）才算有效大小，其余一律为 0。 */
function parseEntrySize(raw: unknown): number {
  if (typeof raw === "number") return Number.isFinite(raw) && raw > 0 ? raw : 0;
  if (typeof raw === "string") {
    const text = raw.trim();
    if (!text) return 0;
    const value = Number(text);
    return Number.isFinite(value) && value > 0 ? value : 0;
  }
  return 0;
}

/** 纯路径 / 裸文件名行。 */
function entryFromPathText(raw: string): RecoverEntry | null {
  const normalized = normalizePathText(raw);
  if (!normalized) return null;
  const name = stripLtxSuffix(lastPathSegment(normalized));
  if (!name) return null;
  return {
    name,
    pathHint: normalized.includes("/") ? normalized : name,
    size: 0,
  };
}

/** 清单里的 JSON 对象条目：{ name?, path?, size? }。 */
function entryFromObject(raw: Record<string, unknown>): RecoverEntry | null {
  const nameField = typeof raw.name === "string" ? raw.name : "";
  const pathField = typeof raw.path === "string" && raw.path.trim() ? raw.path : "";
  let name = stripLtxSuffix(nameField.trim());
  if (!name && pathField) name = stripLtxSuffix(lastPathSegment(normalizePathText(pathField)));
  if (!name) return null;
  // pathHint 保持清单给出的路径原文（不剥 LTX、不改分段），缺省时退回文件名
  return { name, pathHint: pathField || name, size: parseEntrySize(raw.size) };
}

function pushUniqueEntry(entries: RecoverEntry[], seen: Set<string>, entry: RecoverEntry | null): void {
  if (!entry) return;
  const key = entry.name.toLowerCase() + "\0" + entry.pathHint.toLowerCase() + "\0" + entry.size;
  if (seen.has(key)) return;
  seen.add(key);
  entries.push(entry);
}

function collectJsonItems(items: unknown[], entries: RecoverEntry[], seen: Set<string>): void {
  for (const item of items) {
    if (typeof item === "string") pushUniqueEntry(entries, seen, entryFromPathText(item));
    else if (isRecord(item)) pushUniqueEntry(entries, seen, entryFromObject(item));
  }
}

/**
 * 解析 MoDL 未完成清单（或普通路径 / 文件名列表）。
 * 先尝试把整段当成单个 JSON 文档（{ files: [...] } 或顶层数组）；失败则回退逐行解析。
 */
export function parseRecoverList(text: string): RecoverParseResult {
  const entries: RecoverEntry[] = [];
  const warnings: string[] = [];
  const seen = new Set<string>();
  const source = typeof text === "string" ? text : "";
  const rawLines = source.replace(/^\uFEFF+/, "").split(/\r?\n/);

  const lines: Array<{ lineNumber: number; text: string }> = [];
  for (let index = 0; index < rawLines.length; index += 1) {
    const trimmed = rawLines[index].trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    lines.push({ lineNumber: index + 1, text: trimmed });
  }
  if (lines.length === 0) return { entries, warnings };

  // 1) 整段尝试按单个 JSON 文档解析；形状不符或解析失败都静默回退到行模式
  let wholeParsed = false;
  let whole: unknown = null;
  try {
    whole = JSON.parse(lines.map((line) => line.text).join("\n"));
    wholeParsed = true;
  } catch {
    wholeParsed = false;
  }
  if (wholeParsed) {
    let items: unknown[] | null = null;
    if (Array.isArray(whole)) items = whole;
    else if (isRecord(whole) && Array.isArray(whole.files)) items = whole.files;
    if (items) {
      collectJsonItems(items, entries, seen);
      return { entries, warnings };
    }
  }

  // 2) 行模式：以 `{` 开头的行按单个 JSON 对象解析，其余按路径 / 文件名处理
  for (const line of lines) {
    if (line.text.startsWith("{")) {
      let parsed: unknown = null;
      let ok = false;
      try {
        parsed = JSON.parse(line.text);
        ok = isRecord(parsed);
      } catch {
        ok = false;
      }
      if (!ok) {
        warnings.push("第 " + line.lineNumber + " 行不是有效的 JSON 对象，已忽略");
        continue;
      }
      pushUniqueEntry(entries, seen, entryFromObject(parsed as Record<string, unknown>));
    } else {
      pushUniqueEntry(entries, seen, entryFromPathText(line.text));
    }
  }
  return { entries, warnings };
}

/** 文件名归一化键：去掉 LTX 后缀、去空白、忽略大小写。 */
export function normalizeNameKey(name: string): string {
  return stripLtxSuffix((name || "").trim()).toLowerCase();
}

function splitPathSegments(path: string): string[] {
  return path
    .replace(/\\/g, "/")
    .split("/")
    .filter((segment) => segment.trim() !== "");
}

/**
 * 清单路径与候选路径从末尾起连续相等的段数。
 * 两边最后一段都先剥掉 LTX 附注再比较；其余段只 trim + 小写。
 */
export function trailingSegmentCount(entryPathHint: string, candidatePath: string): number {
  const left = splitPathSegments(entryPathHint);
  const right = splitPathSegments(candidatePath);
  let matched = 0;
  let leftIndex = left.length - 1;
  let rightIndex = right.length - 1;
  while (leftIndex >= 0 && rightIndex >= 0) {
    const leftRaw = left[leftIndex].trim();
    const rightRaw = right[rightIndex].trim();
    const leftSegment = leftIndex === left.length - 1 ? stripLtxSuffix(leftRaw).toLowerCase() : leftRaw.toLowerCase();
    const rightSegment = rightIndex === right.length - 1 ? stripLtxSuffix(rightRaw).toLowerCase() : rightRaw.toLowerCase();
    if (leftSegment !== rightSegment) break;
    matched += 1;
    leftIndex -= 1;
    rightIndex -= 1;
  }
  return matched;
}

interface FolderNode {
  id: string;
  path: string;
}

interface ScoredCandidate {
  candidate: RecoverCandidate;
  trailing: number;
  sizeMatch: boolean;
}

/**
 * 从 roots 起按广度优先（每层最多 3 个文件夹并发）扫描文件夹，
 * 按文件名匹配 entries，并按「路径末尾连续段数 → 大小一致 → 路径字典序」排序候选。
 */
export async function scanRecoverMatches(options: RecoverScanOptions): Promise<RecoverScanResult> {
  const { roots, entries, listFiles, onProgress, isCancelled } = options;

  const candidatesByEntry: RecoverCandidate[][] = entries.map(() => []);
  const seenIdsByEntry: Array<Set<string>> = entries.map(() => new Set<string>());

  const entryIndicesByName = new Map<string, number[]>();
  entries.forEach((entry, index) => {
    const key = normalizeNameKey(entry.name);
    if (!key) return;
    const list = entryIndicesByName.get(key);
    if (list) list.push(index);
    else entryIndicesByName.set(key, [index]);
  });

  let foldersScanned = 0;
  let filesScanned = 0;
  let cancelled = false;
  let hasError = false;
  let firstError: unknown = null;

  const checkCancelled = (): boolean => {
    if (cancelled || hasError) return true;
    if (isCancelled && isCancelled()) {
      cancelled = true;
      return true;
    }
    return false;
  };

  const countMatchedEntries = (): number => {
    let count = 0;
    for (const candidates of candidatesByEntry) {
      if (candidates.length > 0) count += 1;
    }
    return count;
  };

  const reportProgress = (): void => {
    if (!onProgress) return;
    onProgress({ foldersScanned, filesScanned, matchedEntries: countMatchedEntries() });
  };

  const collectFile = (file: PikPakFile, folderPath: string, nextLevel: FolderNode[]): void => {
    if (file.kind === "drive#folder") {
      nextLevel.push({ id: file.id, path: (folderPath ? folderPath + "/" : "") + file.name });
      return;
    }
    filesScanned += 1;
    const key = normalizeNameKey(file.name);
    if (!key) return;
    const entryIndices = entryIndicesByName.get(key);
    if (!entryIndices || entryIndices.length === 0) return;
    const candidatePath = folderPath ? folderPath + "/" + file.name : file.name;
    for (const entryIndex of entryIndices) {
      const seenIds = seenIdsByEntry[entryIndex];
      if (seenIds.has(file.id)) continue;
      seenIds.add(file.id);
      candidatesByEntry[entryIndex].push({ file, path: candidatePath });
    }
  };

  const processFolder = async (folder: FolderNode, nextLevel: FolderNode[]): Promise<void> => {
    let pageToken = "";
    let pageCount = 0;
    let firstPage = true;
    while (pageCount < MAX_PAGES_PER_FOLDER) {
      if (checkCancelled()) return;
      let response: { files: PikPakFile[]; next_page_token?: string };
      try {
        response = await listFiles(folder.id, pageToken);
      } catch (error) {
        if (!hasError) {
          hasError = true;
          firstError = error;
        }
        return;
      }
      // 请求已经发出并成功返回：即使此刻其它分支已触发取消 / 失败，这一页仍计入本次扫描
      if (firstPage) {
        foldersScanned += 1;
        firstPage = false;
      }
      const files = response && Array.isArray(response.files) ? response.files : [];
      for (const file of files) {
        if (file) collectFile(file, folder.path, nextLevel);
      }
      pageCount += 1;
      reportProgress();
      const nextToken = response && typeof response.next_page_token === "string" ? response.next_page_token : "";
      if (!nextToken) break;
      pageToken = nextToken;
    }
  };

  let currentLevel: FolderNode[] = roots.map((root) => ({ id: root.id, path: root.path }));

  if (!checkCancelled()) {
    while (currentLevel.length > 0) {
      if (checkCancelled()) break;
      const level = currentLevel;
      const nextLevel: FolderNode[] = [];
      let cursor = 0;
      const runWorker = async (): Promise<void> => {
        while (!hasError && !cancelled) {
          const index = cursor;
          cursor += 1;
          if (index >= level.length) return;
          await processFolder(level[index], nextLevel);
        }
      };
      const workerCount = Math.min(SCAN_CONCURRENCY, level.length);
      const workers: Array<Promise<void>> = [];
      for (let index = 0; index < workerCount; index += 1) workers.push(runWorker());
      await Promise.all(workers);
      if (hasError) break;
      currentLevel = nextLevel;
    }
  }

  if (hasError) throw firstError;

  const groups: RecoverGroup[] = entries.map((entry, index) => {
    const scored: ScoredCandidate[] = candidatesByEntry[index].map((candidate) => ({
      candidate,
      trailing: trailingSegmentCount(entry.pathHint, candidate.path),
      sizeMatch: entry.size > 0 && Number(candidate.file.size) === entry.size,
    }));
    scored.sort((left, right) => {
      if (right.trailing !== left.trailing) return right.trailing - left.trailing;
      if (left.sizeMatch !== right.sizeMatch) return left.sizeMatch ? -1 : 1;
      return left.candidate.path.localeCompare(right.candidate.path);
    });
    const ambiguous =
      scored.length > 1 &&
      scored[0].trailing === scored[1].trailing &&
      scored[0].sizeMatch === scored[1].sizeMatch;
    return {
      entry,
      candidates: scored.map((item) => item.candidate),
      ambiguous,
    };
  });

  reportProgress();
  return { groups, cancelled, foldersScanned, filesScanned };
}
