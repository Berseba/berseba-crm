import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

/**
 * THE WHATSAPP WEB VERSION WAHA ANNOUNCES COMES FROM `.env`, AND EMPTY CHANGES NOTHING.
 *
 * On 30/11/2026 WhatsApp started refusing the WhatsApp Web version built into
 * the pinned WAHA image (2026.7.2, NOWEB): every session went FAILED with
 * "Connection Failure" right after "logging in". WAHA reads
 * `WAHA_NOWEB_WA_VERSION` (x.y.z) to announce another one, but the compose files
 * list waha's `environment:` explicitly, so a key that is only in `.env` never
 * reached the container, and every `update.sh` and rollback recreated waha
 * without it. Production stayed up only through an override file outside the
 * checkout.
 *
 * Guarded here:
 * 1. every compose file that defines `waha` passes the key through with an
 *    EMPTY default — WAHA 2026.7.2 treats "" as "use the built-in version", so
 *    an install that never sets it behaves exactly as before. A hardcoded
 *    version in the compose would pin every install to it;
 * 2. the key is documented where the operator looks (the kit's `.env`
 *    template, the dev `.env.example`, the kit README), commented out, so a
 *    fresh install does not announce a version by accident.
 */
const ROOT = path.resolve(__dirname, "..", "..");
const read = (file: string) => fs.readFileSync(path.join(ROOT, file), "utf8");

const COMPOSE_FILES_WITH_WAHA = [
  "docker-compose.prod.yml",
  "docker-compose.yml",
  "docker-compose.local.yml",
] as const;

const EXPECTED_LINE = "WAHA_NOWEB_WA_VERSION: ${WAHA_NOWEB_WA_VERSION:-}";

/** Block of a top-level service under `services:`, comment lines dropped. */
function serviceBlock(yaml: string, name: string): string {
  const lines = yaml.split("\n");
  const start = lines.findIndex((l) => l === `  ${name}:`);
  if (start < 0) return "";
  const body: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (/^ {0,2}\S/.test(line)) break;
    if (!/^\s*#/.test(line)) body.push(line);
  }
  return body.join("\n");
}

describe("WAHA_NOWEB_WA_VERSION reaches the waha container from .env", () => {
  for (const file of COMPOSE_FILES_WITH_WAHA) {
    it(`${file}: waha passes the key through with an empty default`, () => {
      const block = serviceBlock(read(file), "waha");
      // Instrument guard: the reader actually found the service.
      expect(block, file).toMatch(/\bimage:/);
      const lines = block.match(/^\s*WAHA_NOWEB_WA_VERSION:.*$/gm) ?? [];
      expect(lines.map((l) => l.trim())).toEqual([EXPECTED_LINE]);
    });
  }

  it("no other compose file defines a waha service that would miss the key", () => {
    const others = fs
      .readdirSync(ROOT)
      .filter((f) => /^docker-compose.*\.ya?ml$/.test(f))
      .filter((f) => !(COMPOSE_FILES_WITH_WAHA as readonly string[]).includes(f))
      .filter((f) => /^ {2}waha:$/m.test(read(f)));
    expect(others).toEqual([]);
  });
});

describe("WAHA_NOWEB_WA_VERSION is documented and off by default", () => {
  for (const file of [".env.hostgator.example", ".env.example"]) {
    it(`${file}: documents the key as a commented x.y.z example`, () => {
      const text = read(file);
      expect(text).toMatch(/^# WAHA_NOWEB_WA_VERSION=\d+\.\d+\.\d+$/m);
      // An active line with a value would make every fresh install announce it.
      expect(text).not.toMatch(/^WAHA_NOWEB_WA_VERSION=\S/m);
    });
  }

  it(".env.hostgator.example tells how to read the current version", () => {
    const text = read(".env.hostgator.example");
    expect(text).toContain("https://web.whatsapp.com/sw.js");
    expect(text).toContain("client_revision");
    expect(text).toContain("auto-web");
  });

  it("the kit README covers the outage and the key", () => {
    const text = read("hostgator-setup-kit/README.md");
    expect(text).toContain("WAHA_NOWEB_WA_VERSION=");
    expect(text).toContain("Connection Failure");
    expect(text).toContain("client_revision");
  });
});
