import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import type { Dataset } from "../src/data/types.js";
import { CaseError, CaseSchema, type CaseSpec } from "./case.js";
import { resolveCase, type ResolvedCase } from "./truth.js";

export interface LoadedCase {
  /** `file:line`, for error messages. */
  source: string;
  spec: CaseSpec;
}

/** Parses JSONL text: one case per line, blank lines ignored. */
export function parseCases(text: string, file: string): LoadedCase[] {
  const loaded: LoadedCase[] = [];
  text.split(/\r?\n/).forEach((line, index) => {
    if (line.trim() === "") return;
    const source = `${file}:${index + 1}`;
    let json: unknown;
    try {
      json = JSON.parse(line);
    } catch (error) {
      throw new CaseError(`${source}: not valid JSON (${(error as Error).message})`);
    }
    const parsed = CaseSchema.safeParse(json);
    if (!parsed.success) {
      const issues = parsed.error.issues
        .slice(0, 3)
        .map((i) => `${i.path.length > 0 ? `${i.path.join(".")}: ` : ""}${i.message}`);
      throw new CaseError(`${source}: ${issues.join("; ")}`);
    }
    loaded.push({ source, spec: parsed.data });
  });
  return loaded;
}

/** Reads one `.jsonl` file, or every `.jsonl` file in a directory (by file name). */
export async function loadCaseFiles(path: string): Promise<LoadedCase[]> {
  let info;
  try {
    info = await stat(path);
  } catch {
    throw new CaseError(`${path} does not exist`);
  }
  const files = info.isDirectory()
    ? (await readdir(path))
        .filter((f) => f.endsWith(".jsonl"))
        .sort()
        .map((f) => join(path, f))
    : [path];
  const all: LoadedCase[] = [];
  for (const file of files) all.push(...parseCases(await readFile(file, "utf8"), file));
  return all;
}

/** Resolves every case against the dataset. Ids must be unique; the first problem stops it. */
export function resolveCases(loaded: readonly LoadedCase[], dataset: Dataset): ResolvedCase[] {
  const sources = new Map<string, string>();
  return loaded.map(({ source, spec }) => {
    const earlier = sources.get(spec.id);
    if (earlier !== undefined) {
      throw new CaseError(`${source}: case id "${spec.id}" is already used at ${earlier}`);
    }
    sources.set(spec.id, source);
    try {
      return resolveCase(spec, dataset);
    } catch (error) {
      if (error instanceof CaseError)
        throw new CaseError(`${source} (${spec.id}): ${error.message}`);
      throw error;
    }
  });
}
