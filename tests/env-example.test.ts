import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config/index.js";
import { envSchema } from "../src/config/schema.js";

// A phase 2 exit criterion: `.env.example` is complete. Complete means it names every
// variable the app reads, and that copying it to `.env` gives a configuration that loads.
const example = readFileSync(new URL("../.env.example", import.meta.url), "utf8");
/** Settings that were removed (ADR-023): setting one is an error, so they are not documented as settings. */
const REMOVED = ["DATA_STORE", "SCHOOL_ID"];

let dir: string | undefined;
afterEach(() => {
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

describe(".env.example", () => {
  it("names every variable the config schema reads, as a setting or a commented example", () => {
    const names = Object.keys(envSchema.in.shape).filter((name) => !REMOVED.includes(name));
    expect(names).toContain("DATABASE_URL");
    expect(names).toContain("SCHOOL_TOKEN");

    const missing = names.filter((name) => !new RegExp(`^#?\\s*${name}=`, "m").test(example));
    // NODE_ENV is chosen by the command that runs the app, so the file explains it in words.
    expect(missing.filter((name) => name !== "NODE_ENV")).toEqual([]);
    expect(example).toContain("NODE_ENV");
  });

  it("sets none of the removed settings, which would be a configuration error", () => {
    for (const name of REMOVED) {
      expect(example, name).not.toMatch(new RegExp(`^${name}=`, "m"));
    }
  });

  it("loads as a valid configuration when copied to .env", () => {
    dir = mkdtempSync(path.join(tmpdir(), "rezen-env-example-"));
    writeFileSync(path.join(dir, ".env"), example);
    const config = loadConfig({ cwd: dir, env: {} });
    expect(config.DB_PROVIDER).toBe("docker");
    expect(config.DATABASE_URL).toMatch(/^postgres(ql)?:\/\//);
    // The token is left empty on purpose: it is made by `pnpm db:token issue`.
    expect(config.SCHOOL_TOKEN).toBeUndefined();
  });

  it("holds no real secret: the only URL credentials are the throwaway ones", () => {
    const urls = example.match(/postgres(?:ql)?:\/\/[^\s'"]+/g) ?? [];
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) expect(url).toMatch(/\/\/(rezen:rezen|postgres:postgres)@localhost:/);
    expect(example).not.toMatch(/rzn_[A-Za-z0-9_-]{20,}/);
  });
});
