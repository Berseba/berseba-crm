import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

/**
 * Without a dashboard and swagger username and password in the environment,
 * WAHA GENERATES all four on every start and prints them in clear text in the
 * log ("Generated credentials"), even with both panels disabled (image
 * 2026.10.1: src/core/auth/config.ts prints every generated value and ignores
 * the *_ENABLED flags). Measured on the VPS on 2026-12-02.
 *
 * Reads a file only, no docker.
 */

const ROOT = path.resolve(__dirname, "..", "..");

/** Lines of the `waha` service in the production compose, comments stripped. */
function wahaEnvironment(): string[] {
  const text = fs.readFileSync(path.join(ROOT, "docker-compose.prod.yml"), "utf8");
  const lines = text.split("\n");
  const start = lines.findIndex((l) => /^ {2}waha:\s*$/.test(l));
  expect(start, "waha service not found").toBeGreaterThan(-1);
  let end = lines.findIndex((l, i) => i > start && /^ {2}[A-Za-z0-9_-]+:\s*$/.test(l));
  if (end === -1) end = lines.length;
  return lines
    .slice(start, end)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"));
}

function valueOf(lines: string[], key: string): string | undefined {
  const line = lines.find((x) => x.startsWith(`${key}:`));
  return line?.slice(key.length + 1).split(/\s#/)[0]!.trim();
}

describe("the production WAHA does not generate credentials in the log", () => {
  const env = wahaEnvironment();

  it.each(["WAHA_DASHBOARD_PASSWORD", "WHATSAPP_SWAGGER_PASSWORD"])(
    "%s comes from a secret in .env, never a fixed value",
    (key) => {
      expect(valueOf(env, key), `${key} missing: WAHA would generate and print it`).toBe("${WAHA_API_KEY_SHA512}");
    },
  );

  it.each(["WAHA_DASHBOARD_USERNAME", "WHATSAPP_SWAGGER_USERNAME"])("%s is set to a non-empty value", (key) => {
    // Without the username WAHA generates 'admin' and prints the same block.
    // An empty value counts as absent for WAHA, so strip quotes before checking.
    const value = valueOf(env, key);
    expect(value, `${key} missing`).toBeDefined();
    expect(value!.replace(/^["']|["']$/g, ""), `${key} is empty`).toMatch(/^\S+$/);
  });

  it("both panels stay disabled", () => {
    expect(valueOf(env, "WAHA_DASHBOARD_ENABLED")).toBe('"false"');
    expect(valueOf(env, "WHATSAPP_SWAGGER_ENABLED")).toBe('"false"');
  });

  it("neither password key opens access (NO_PASSWORD)", () => {
    expect(env.join("\n")).not.toMatch(/(DASHBOARD|SWAGGER)_NO_PASSWORD/);
  });
});
