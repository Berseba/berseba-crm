/**
 * The patched WAHA image (issue #183) is built from docker/waha by
 * publish-waha.yml. Cheap guard: the inputs exist and the workflow names the tag,
 * both upstream bases and the anonymous check, so a bump or a rename cannot leave
 * the workflow building from a stale or missing file.
 */
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const WORKFLOW = ".github/workflows/publish-waha.yml";

describe("publish-waha: patched WAHA image", () => {
  it("ships the patch script and the Dockerfile", () => {
    expect(existsSync("docker/waha/patch-baileys.mjs")).toBe(true);
    expect(existsSync("docker/waha/Dockerfile")).toBe(true);
    const dockerfile = readFileSync("docker/waha/Dockerfile", "utf8");
    expect(dockerfile).toMatch(/^ARG BASE=/m);
    expect(dockerfile).toContain("patch-baileys.mjs");
  });

  it("keeps the Dockerfile default base on the workflow's amd64 base", () => {
    const yml = readFileSync(WORKFLOW, "utf8");
    const dockerfile = readFileSync("docker/waha/Dockerfile", "utf8");
    const base = yml.match(/^ {2}BASE_AMD64: (\S+)$/m)?.[1];
    expect(base).toBeDefined();
    expect(dockerfile).toMatch(new RegExp(`^ARG BASE=${base!.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "m"));
  });

  it("never rebuilds a tag that is already published", () => {
    const yml = readFileSync(WORKFLOW, "utf8");
    // the check runs first in build; the two steps that push are gated on it (never the job)
    expect(yml).toMatch(/^ {6}- name: Is WAHA_TAG already published\?\n {8}id: check$/m);
    expect(yml.match(/if: steps\.check\.outputs\.published != 'true'/g)).toHaveLength(1);
    expect(yml.match(/if: needs\.build\.outputs\.published != 'true'/g)).toHaveLength(1);
    expect(yml).toContain('"!docker/waha/**/*.md"');
  });

  it("keeps the tag and both bases in one place and builds both platforms", () => {
    const yml = readFileSync(WORKFLOW, "utf8");
    expect(yml).toMatch(/^ {2}WAHA_TAG: 2026\.10\.1-p1$/m);
    expect(yml).toMatch(/^ {2}BASE_AMD64: devlikeapro\/waha:latest-2026\.10\.1$/m);
    expect(yml).toMatch(/^ {2}BASE_ARM64: devlikeapro\/waha:noweb-arm-2026\.10\.1$/m);
    expect(yml).toMatch(/^ {2}IMAGE_NAME: waha-noweb$/m);
    expect(yml).toContain("linux/${{ matrix.arch }}");
    expect(yml).toContain("imagetools create");
    expect(yml).toContain("docker/waha/**");
  });

  it("checks anonymously that both platforms answer", () => {
    const yml = readFileSync(WORKFLOW, "utf8");
    expect(yml).toContain("https://ghcr.io/token?scope=repository:");
    expect(yml).toMatch(/must be public/);
  });
});
