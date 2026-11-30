/**
 * Berseba: `resolveAuthDual` with an any-of scope list (`scope: ["mcp:write", "whatsapp:send"]`).
 *
 * A plain string keeps the exact previous check and message (`auth-dual.test.ts` still covers
 * it); a list accepts a token with at least one of the scopes and refuses the rest with 403.
 */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { requireRole } from "@/lib/auth/require-role";

import { resolveAuthDual } from "./auth-dual";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn(async () => ({ session: true })) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn(() => ({ admin: true })) }));
vi.mock("@/lib/mcp/auth", async () => {
  const actual = await vi.importActual<Record<string, unknown>>("@/lib/mcp/auth");
  return { ...actual, validateBearerToken: vi.fn() };
});
const { validateBearerToken } = await import("@/lib/mcp/auth");

const ORG = "22222222-2222-4222-8222-222222222222";
const ANY_OF = {
  requestId: "req-1",
  resource: "messages",
  role: "agent" as const,
  scope: ["mcp:write", "whatsapp:send"] as const,
};

function bearer() {
  return new NextRequest("http://localhost/api/v1/messages", {
    method: "POST",
    headers: { authorization: "Bearer dsk_abc" },
  });
}

function tokenWith(scopes: string[]) {
  vi.mocked(validateBearerToken).mockResolvedValue({
    organizationId: ORG,
    scopes,
    role: "agent",
    apiTokenId: "tok-1",
    actor: { type: "api_token", id: "tok-1", role: "agent" },
  } as never);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("resolveAuthDual — any-of scope list", () => {
  it.each([[["mcp:write"]], [["whatsapp:send", "channel:x"]], [["mcp:write", "whatsapp:send"]]])(
    "accepts a token with %j",
    async (scopes) => {
      tokenWith(scopes);
      const r = await resolveAuthDual(bearer(), ANY_OF);
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.organizationId).toBe(ORG);
      expect(r.scopes).toEqual(scopes);
      expect(requireRole).not.toHaveBeenCalled();
    },
  );

  it("refuses a token with none of the scopes (403 forbidden_role, both named)", async () => {
    tokenWith(["mcp:read", "contacts:write"]);
    const r = await resolveAuthDual(bearer(), ANY_OF);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.response.status).toBe(403);
    const body = (await r.response.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe("forbidden_role");
    expect(body.error.message).toContain("'mcp:write'");
    expect(body.error.message).toContain("'whatsapp:send'");
  });

  it("an empty list refuses every token (fail closed)", async () => {
    tokenWith(["mcp:write"]);
    const r = await resolveAuthDual(bearer(), { ...ANY_OF, scope: [] });
    expect(r.ok).toBe(false);
  });

  it("a plain string keeps the previous message", async () => {
    tokenWith(["whatsapp:send"]);
    const r = await resolveAuthDual(bearer(), { ...ANY_OF, scope: "mcp:write" });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    const body = (await r.response.json()) as { error: { message: string } };
    expect(body.error.message).toBe("Token missing required scope 'mcp:write'.");
  });

  it("the role bar still applies to a token that has the scope", async () => {
    vi.mocked(validateBearerToken).mockResolvedValue({
      organizationId: ORG,
      scopes: ["whatsapp:send", "role:viewer"],
      role: "viewer",
      apiTokenId: "tok-1",
      actor: { type: "api_token", id: "tok-1", role: "viewer" },
    } as never);
    const r = await resolveAuthDual(bearer(), ANY_OF);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.response.status).toBe(403);
  });
});
