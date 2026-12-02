import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Floors for packages with an open Dependabot advisory. Most of them are
// transitive, so the floor lives in package.json `pnpm.overrides`; this test
// reads the lockfile because that is what `pnpm install --frozen-lockfile`
// (the kit, the Dockerfile, CI) really installs.
const FLOORS: Record<string, string> = {
  hono: "4.13.16",
  "@hono/node-server": "2.1.6",
  terser: "5.51.3",
  "cross-spawn": "7.1.0",
  "@vitest/mocker": "4.1.12",
};

const lock = readFileSync(join(process.cwd(), "pnpm-lock.yaml"), "utf8");

function versionsOf(pkg: string): string[] {
  const found = new Set<string>();
  const re = new RegExp(`^ {2}'?${pkg.replace("/", "\\/")}@(\\d+\\.\\d+\\.\\d+)`, "gm");
  for (const m of lock.matchAll(re)) if (m[1]) found.add(m[1]);
  return [...found];
}

function isBelow(a: string, b: string): boolean {
  const x = a.split(".").map(Number);
  const y = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const xi = x[i] ?? 0;
    const yi = y[i] ?? 0;
    if (xi !== yi) return xi < yi;
  }
  return false;
}

describe("security floors resolved no pnpm-lock.yaml", () => {
  for (const [pkg, floor] of Object.entries(FLOORS)) {
    it(`${pkg} resolves to ${floor} or higher`, () => {
      const found = versionsOf(pkg);
      expect(found.length).toBeGreaterThan(0);
      for (const v of found) expect(isBelow(v, floor), `${pkg}@${v}`).toBe(false);
    });
  }
});
