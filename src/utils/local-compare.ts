/**
 * 本机文件对比：解析 MoDL「导出本机文件」生成的清单（# MODL-LOCAL-FILES-V1），扫描网盘后
 * 计算「网盘有、本机没有」「本机有、网盘没有」以及两边都有（含 LTX 自动映射）的文件。
 * 纯逻辑，不依赖 Vue / Naive UI，便于离线单测。
 */
import type { PikPakFile } from "@/api/types";
import { stripLtxSuffix } from "./filename-clean.ts";
import { normalizeNameKey, trailingSegmentCount } from "./recover.ts";

export interface LocalListEntry {
  /** 磁盘上的原始文件名（保留尾部 LTX 原文，不做清洗）。 */
  name: string;
  /** 绝对路径或文件清单里给出的路径原文。 */
  pathHint: string;
  size: number;
}

export interface LocalListParseResult {
  entries: LocalListEntry[];
  warnings: string[];
  /** 是否包含 # MODL-LOCAL-FILES-V1 头。 */
  hasHeader: boolean;
}

export interface LocalCompareCloudFile {
  file: PikPakFile;
  path: string;
}

export interface LocalCompareMatch {
  cloud: LocalCompareCloudFile;
  local: LocalListEntry;
  /** 两边名字仅差在尾部 LTX（例如网盘 `a.mp4 LTX` 对 本机 `a.mp4`）。 */
  ltxMapped: boolean;
  trailing: number;
}

export interface LocalCompareDiff {
  cloudOnly: LocalCompareCloudFile[];
  localOnly: LocalListEntry[];
  matched: LocalCompareMatch[];
  ltxMapped: LocalCompareMatch[];
}

export interface LocalCompareProgress {
  foldersScanned: number;
  filesScanned: number;
}

export interface LocalCompareResult extends LocalCompareDiff {
  cancelled: boolean;
  foldersScanned: number;
  filesScanned: number;
  localCount: number;
  cloudCount: number;
}

export interface LocalCompareScanOptions {
  roots: Array<{ id: string; path: string }>;
  localEntries: LocalListEntry[];
  listFiles: (parentId: string, pageToken: string) => Promise<{ files: PikPakFile[]; next_page_token?: string }>;
  onProgress?: (progress: LocalCompareProgress) => void;
  isCancelled?: () => boolean;
}

const SCAN_CONCURRENCY = 3;
const MAX_PAGES_PER_FOLDER = 100;
const LOCAL_FILES_HEADER = "# MODL-LOCAL-FILES-V1";

// 与 MoDL 本机扫描保持同一套忽略规则，避免隐藏/系统/控制文件被误报为网盘侧缺失。
function isIgnoredCloudFile(name: string): boolean {
  if (!name || name.startsWith(".")) return true;
  const lower = name.toLowerCase();
  return lower === "thumbs.db" || lower === "desktop.ini" || lower.endsWith(".aria2");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizePathText(raw: string): string {
  let path = raw.trim().replace(/\\/g, "/");
  while (path.startsWith("./")) path = path.slice(2);
  return path.trim();
}

function lastPathSegment(path: string): string {
  const segments = path.split("/");
  for (let index = segments.length - 1; index >= 0; index -= 1) {
    const segment = segments[index].trim();
    if (segment) return segment;
  }
  return "";
}

function parseSize(raw: unknown): number {
  if (typeof raw === "number") return Number.isFinite(raw) && raw > 0 ? raw : 0;
  if (typeof raw === "string") {
    const value = Number(raw.trim());
    return Number.isFinite(value) && value > 0 ? value : 0;
  }
  return 0;
}

function entryFromObject(raw: Record<string, unknown>): LocalListEntry | null {
  const nameField = typeof raw.name === "string" ? raw.name.trim() : "";
  const pathField = typeof raw.path === "string" ? raw.path.trim() : "";
  if (!nameField && !pathField) return null;
  const name = nameField || lastPathSegment(normalizePathText(pathField));
  if (!name) return null;
  const pathHint = pathField ? normalizePathText(pathField) : name;
  return { name, pathHint, size: parseSize(raw.size) };
}

function pushEntry(entries: LocalListEntry[], seen: Set<string>, entry: LocalListEntry | null): void {
  if (!entry) return;
  const key = entry.name.toLowerCase() + "\0" + entry.pathHint.toLowerCase() + "\0" + entry.size;
  if (seen.has(key)) return;
  seen.add(key);
  entries.push(entry);
}

function collectItems(items: unknown[], entries: LocalListEntry[], seen: Set<string>): void {
  for (const item of items) {
    if (typeof item === "string") {
      const normalized = normalizePathText(item);
      if (!normalized) continue;
      const name = lastPathSegment(normalized);
      if (!name) continue;
      pushEntry(entries, seen, { name, pathHint: normalized, size: 0 });
    } else if (isRecord(item)) {
      pushEntry(entries, seen, entryFromObject(item));
    }
  }
}

/**
 * 解析本机文件清单。支持 MoDL 的 # MODL-LOCAL-FILES-V1 行式 JSON、整体 JSON 数组 / {files:[]}、
 * 以及每行一个路径的纯文本。文件名保留原文（含尾部 LTX），LTX 映射只在对比阶段做。
 */
export function parseLocalFileList(raw: string): LocalListParseResult {
  const text = (raw || "").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const entries: LocalListEntry[] = [];
  const warnings: string[] = [];
  const seen = new Set<string>();
  const hasHeader = text.split("\n").some((line) => line.trim() === LOCAL_FILES_HEADER);
  const trimmed = text.trim();
  if (!trimmed) return { entries, warnings, hasHeader };
  const items: unknown[] = [];
  let parsedWhole = false;
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    try {
      const whole: unknown = JSON.parse(trimmed);
      if (Array.isArray(whole)) {
        items.push(...whole);
        parsedWhole = true;
      } else if (isRecord(whole)) {
        if (Array.isArray(whole.files)) {
          items.push(...whole.files);
          parsedWhole = true;
        } else if (typeof whole.name === "string" || typeof whole.path === "string") {
          items.push(whole);
          parsedWhole = true;
        }
      }
    } catch {
      // fall through to line parsing
    }
  }
  if (parsedWhole) {
    collectItems(items, entries, seen);
    return { entries, warnings, hasHeader };
  }
  for (const line of text.split("\n")) {
    const item = line.trim();
    if (!item || item.startsWith("#")) continue;
    if (item.startsWith("{") || item.startsWith("[")) {
      try {
        const value: unknown = JSON.parse(item);
        if (Array.isArray(value)) collectItems(value, entries, seen);
        else if (isRecord(value) && Array.isArray(value.files)) collectItems(value.files, entries, seen);
        else if (isRecord(value)) {
          const entry = entryFromObject(value);
          if (entry) pushEntry(entries, seen, entry);
          else warnings.push("有一行 JSON 缺少文件名或路径，已跳过");
        } else warnings.push("有一行无法识别，已跳过");
      } catch {
        warnings.push("有一行 JSON 解析失败，已跳过");
      }
      continue;
    }
    const normalized = normalizePathText(item);
    const name = lastPathSegment(normalized);
    if (!name) {
      warnings.push("有一行路径为空，已跳过");
      continue;
    }
    pushEntry(entries, seen, { name, pathHint: normalized, size: 0 });
  }
  return { entries, warnings, hasHeader };
}

function ltxMappedName(localName: string, cloudName: string): boolean {
  const local = localName.trim();
  const cloud = cloudName.trim();
  if (local.toLowerCase() === cloud.toLowerCase()) return false;
  const cleanedLocal = stripLtxSuffix(local);
  const cleanedCloud = stripLtxSuffix(cloud);
  const sideStripped = cleanedLocal !== local || cleanedCloud !== cloud;
  return sideStripped && cleanedLocal.toLowerCase() === cleanedCloud.toLowerCase();
}

/**
 * 对比本机清单与网盘文件。按「归一化文件名（去尾部 LTX、忽略大小写）」分组；同名多份时优先
 * 路径末尾连续段更多的配对，再优先大小一致的，保持一一对应。
 */
export function diffLocalWithCloud(
  localEntries: LocalListEntry[],
  cloudFiles: LocalCompareCloudFile[],
): LocalCompareDiff {
  const localGroups = new Map<string, LocalListEntry[]>();
  for (const entry of localEntries) {
    const key = normalizeNameKey(entry.name);
    if (!key) continue;
    const list = localGroups.get(key);
    if (list) list.push(entry);
    else localGroups.set(key, [entry]);
  }
  const cloudGroups = new Map<string, LocalCompareCloudFile[]>();
  const cloudOnly: LocalCompareCloudFile[] = [];
  for (const cloud of cloudFiles) {
    const key = normalizeNameKey(cloud.file.name || "");
    if (!key) continue;
    if (!localGroups.has(key)) {
      cloudOnly.push(cloud);
      continue;
    }
    const list = cloudGroups.get(key);
    if (list) list.push(cloud);
    else cloudGroups.set(key, [cloud]);
  }
  const localOnly: LocalListEntry[] = [];
  const matched: LocalCompareMatch[] = [];
  for (const [key, locals] of localGroups) {
    const clouds = cloudGroups.get(key);
    if (!clouds || clouds.length === 0) {
      localOnly.push(...locals);
      continue;
    }
    const pairs: Array<{ localIndex: number; cloudIndex: number; trailing: number; sizeMatch: boolean }> = [];
    locals.forEach((local, localIndex) => {
      clouds.forEach((cloud, cloudIndex) => {
        const trailing = trailingSegmentCount(local.pathHint, cloud.path);
        const cloudSize = Number(cloud.file.size || 0);
        const sizeMatch = local.size > 0 && cloudSize > 0 && local.size === cloudSize;
        pairs.push({ localIndex, cloudIndex, trailing, sizeMatch });
      });
    });
    pairs.sort((left, right) => {
      if (right.trailing !== left.trailing) return right.trailing - left.trailing;
      if (left.sizeMatch !== right.sizeMatch) return left.sizeMatch ? -1 : 1;
      const cloudOrder = clouds[left.cloudIndex].path.localeCompare(clouds[right.cloudIndex].path);
      return cloudOrder || locals[left.localIndex].pathHint.localeCompare(locals[right.localIndex].pathHint);
    });
    const usedLocal = new Set<number>();
    const usedCloud = new Set<number>();
    for (const pair of pairs) {
      if (usedLocal.has(pair.localIndex) || usedCloud.has(pair.cloudIndex)) continue;
      usedLocal.add(pair.localIndex);
      usedCloud.add(pair.cloudIndex);
      const local = locals[pair.localIndex];
      const cloud = clouds[pair.cloudIndex];
      matched.push({
        cloud,
        local,
        ltxMapped: ltxMappedName(local.name, cloud.file.name || ""),
        trailing: pair.trailing,
      });
    }
    locals.forEach((local, index) => {
      if (!usedLocal.has(index)) localOnly.push(local);
    });
    clouds.forEach((cloud, index) => {
      if (!usedCloud.has(index)) cloudOnly.push(cloud);
    });
  }
  cloudOnly.sort((left, right) => left.path.localeCompare(right.path));
  localOnly.sort((left, right) => left.pathHint.localeCompare(right.pathHint));
  matched.sort((left, right) => left.cloud.path.localeCompare(right.cloud.path));
  return {
    cloudOnly,
    localOnly,
    matched,
    ltxMapped: matched.filter((pair) => pair.ltxMapped),
  };
}

/** 遍历网盘文件夹，收集全部非文件夹文件后与本机清单对比。 */
export async function scanLocalCompare(options: LocalCompareScanOptions): Promise<LocalCompareResult> {
  const { roots, localEntries, listFiles, onProgress, isCancelled } = options;
  const cloudFiles: LocalCompareCloudFile[] = [];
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
  const reportProgress = (): void => {
    if (onProgress) onProgress({ foldersScanned, filesScanned });
  };
  interface FolderNode { id: string; path: string }
  const collectFile = (file: PikPakFile, folderPath: string, nextLevel: FolderNode[]): void => {
    if (file.kind === "drive#folder") {
      nextLevel.push({ id: file.id, path: (folderPath ? folderPath + "/" : "") + file.name });
      return;
    }
    filesScanned += 1;
    if (isIgnoredCloudFile(file.name || "")) return;
    cloudFiles.push({ file, path: folderPath ? folderPath + "/" + file.name : file.name });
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
  reportProgress();
  const diff = diffLocalWithCloud(localEntries, cloudFiles);
  return {
    ...diff,
    cancelled,
    foldersScanned,
    filesScanned,
    localCount: localEntries.length,
    cloudCount: cloudFiles.length,
  };
}
