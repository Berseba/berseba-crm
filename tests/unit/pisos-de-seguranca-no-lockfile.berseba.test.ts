import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Floors for packages with an open Dependabot advisory. Most of them are
// transitive, so the floor lives in package.json `pnpm.overrides`; this test
// reads the lockfile because that is what `pnpm install --frozen-lockfile`
// (the kit, the Dockerfile, CI) really installs.
const PISOS: Record<string, string> = {
  hono: "4.13.16",
  "@hono/node-server": "2.1.6",
  terser: "5.51.3",
  "@vitest/mocker": "4.1.12",
};

const lock = readFileSync(join(process.cwd(), "pnpm-lock.yaml"), "utf8");

function versoes(pacote: string): string[] {
  const achados = new Set<string>();
  const re = new RegExp(`^ {2}'?${pacote.replace("/", "\\/")}@(\\d+\\.\\d+\\.\\d+)`, "gm");
  for (const m of lock.matchAll(re)) achados.add(m[1]);
  return [...achados];
}

function menorQue(a: string, b: string): boolean {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number));
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i];
  return false;
}

describe("pisos de seguranca resolvidos no pnpm-lock.yaml", () => {
  for (const [pacote, piso] of Object.entries(PISOS)) {
    it(`${pacote} resolve para ${piso} ou mais`, () => {
      const achadas = versoes(pacote);
      expect(achadas.length).toBeGreaterThan(0);
      for (const v of achadas) expect(menorQue(v, piso), `${pacote}@${v}`).toBe(false);
    });
  }
});
