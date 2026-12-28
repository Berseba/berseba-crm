/**
 * Berseba: creating a token pinned to a number (`channel:<id>`) and the send-only `whatsapp:send`.
 *
 * The channel must be a `channel_sessions` row of the ADMIN's active organization: the read
 * filters by `organization_id` (and runs on the session client, under RLS). The in-memory table
 * holds a channel of another organization, so dropping the filter turns the refusal red.
 */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CHANNEL_PROVIDER_TELEGRAM, PROVIDERS_DE_TELEFONE } from "@/lib/channels/capabilities";

const deps = vi.hoisted(() => ({
  support: vi.fn(),
  role: vi.fn(),
  audit: vi.fn(),
  inserted: [] as Array<Record<string, unknown>>,
  reads: [] as Array<{ column: string; value: unknown }>,
}));

const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER_ORG = "99999999-9999-4999-8999-999999999999";
const OURS = "aaaaaaaa-0000-4000-8000-00000000000a";
const THEIRS = "cccccccc-0000-4000-8000-00000000000c";
const TELEGRAM = "dddddddd-0000-4000-8000-00000000000d";
const ARCHIVED = "eeeeeeee-0000-4000-8000-00000000000e";
const PHONE_PROVIDER = PROVIDERS_DE_TELEFONE[0];

vi.mock("@/lib/impersonate/support", () => ({
  requireSupportWrite: deps.support,
  permanentAccessError: () => null,
}));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: deps.role }));
vi.mock("@/lib/audit", () => ({ audit: deps.audit }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => {
      if (table === "channel_sessions") {
        let rows = [
          { id: OURS, organization_id: ORG, provider: PHONE_PROVIDER, archived_at: null },
          { id: THEIRS, organization_id: OTHER_ORG, provider: PHONE_PROVIDER, archived_at: null },
          { id: TELEGRAM, organization_id: ORG, provider: CHANNEL_PROVIDER_TELEGRAM, archived_at: null },
          { id: ARCHIVED, organization_id: ORG, provider: PHONE_PROVIDER, archived_at: "2026-11-01T00:00:00Z" },
        ];
        const b: Record<string, unknown> = {};
        b.select = () => b;
        b.eq = (column: string, value: unknown) => {
          deps.reads.push({ column, value });
          rows = rows.filter((r) => (r as Record<string, unknown>)[column] === value);
          return b;
        };
        b.in = (column: string, values: unknown[]) => {
          deps.reads.push({ column, value: values });
          rows = rows.filter((r) => values.includes((r as Record<string, unknown>)[column]));
          return b;
        };
        b.is = (column: string, value: unknown) => {
          deps.reads.push({ column, value });
          rows = rows.filter((r) => (r as Record<string, unknown>)[column] === value);
          return b;
        };
        b.then = (onOk: (v: unknown) => unknown) =>
          Promise.resolve({ data: rows, error: null }).then(onOk);
        return b;
      }
      throw new Error(`unexpected session table: ${table}`);
    },
  }),
}));
// The token row is written by the server only (upstream migration 9794).
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => {
      return {
        insert: (row: Record<string, unknown>) => {
          deps.inserted.push(row);
          return {
            select: () => ({
              single: async () => ({
                data: { id: "tok-1", name: row.name, scopes: row.scopes },
                error: null,
              }),
            }),
          };
        },
      };
    },
  }),
}));

import { POST } from "./route";

const create = (scopes: string[]) =>
  POST(
    new NextRequest("http://localhost/api/v1/settings/api-tokens", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Admin Fit — Studio", scopes }),
    }),
  );

beforeEach(() => {
  vi.resetAllMocks();
  deps.inserted.length = 0;
  deps.reads.length = 0;
  deps.support.mockResolvedValue(null);
  deps.role.mockResolvedValue({
    ok: true,
    user: { id: "admin-1", idioma: "pt-BR" },
    org: { orgId: ORG },
  });
});

describe("POST /api/v1/settings/api-tokens — channel pin", () => {
  it("creates a send-only token pinned to a channel of this organization (stored lowercase)", async () => {
    const res = await create(["whatsapp:send", `channel:${OURS.toUpperCase()}`]);

    expect(res.status).toBe(201);
    expect(deps.inserted[0]!.scopes).toEqual(["whatsapp:send", `channel:${OURS}`]);
    expect(deps.reads).toContainEqual({ column: "organization_id", value: ORG });
    expect(deps.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "token.created",
        metadata: expect.objectContaining({ scopes: ["whatsapp:send", `channel:${OURS}`] }),
      }),
    );
  });

  it("refuses a channel of another organization (422), and nothing is stored", async () => {
    const res = await create(["whatsapp:send", `channel:${THEIRS}`]);

    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe("validation_failed");
    expect(body.error.message).toBe("Canal não encontrado nesta organização.");
    expect(deps.inserted).toHaveLength(0);
    expect(deps.audit).not.toHaveBeenCalled();
  });

  it("refuses when one of several channels is not of this organization", async () => {
    const res = await create(["whatsapp:send", `channel:${OURS}`, `channel:${THEIRS}`]);
    expect(res.status).toBe(422);
    expect(deps.inserted).toHaveLength(0);
  });

  it("refuses whatsapp:send without a channel (422)", async () => {
    const res = await create(["whatsapp:send"]);
    expect(res.status).toBe(422);
    expect(deps.inserted).toHaveLength(0);
  });

  it("refuses a malformed channel scope (422)", async () => {
    const res = await create(["whatsapp:send", "channel:2910"]);
    expect(res.status).toBe(422);
    expect(deps.inserted).toHaveLength(0);
  });

  it("refuses whatsapp:send combined with any other scope (422): send-only stays send-only", async () => {
    for (const extra of ["mcp:read", "mcp:write", "role:admin", "messages:on_behalf"]) {
      const res = await create(["whatsapp:send", `channel:${OURS}`, extra]);
      expect(res.status, extra).toBe(422);
      const body = (await res.json()) as { error: { message: string } };
      expect(body.error.message).toBe(
        "O escopo whatsapp:send não pode ser combinado com outros escopos. Crie um token só para o envio.",
      );
    }
    expect(deps.inserted).toHaveLength(0);
    expect(deps.reads).toHaveLength(0);
  });

  it("refuses a pin to a channel that cannot dial a number (Telegram), and nothing is stored", async () => {
    const res = await create(["whatsapp:send", `channel:${TELEGRAM}`]);
    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: { message: string } };
    expect(body.error.message).toBe(
      "Este canal não envia por número de telefone. Escolha um número de WhatsApp.",
    );
    expect(deps.inserted).toHaveLength(0);
  });

  it("refuses a pin to an archived channel, with the same answer as a missing one", async () => {
    const res = await create(["whatsapp:send", `channel:${ARCHIVED}`]);
    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: { message: string } };
    expect(body.error.message).toBe("Canal não encontrado nesta organização.");
    expect(deps.reads).toContainEqual({ column: "archived_at", value: null });
    expect(deps.inserted).toHaveLength(0);
  });

  it("a token without channel scopes is stored exactly as before, without reading channels", async () => {
    const res = await create(["mcp:read", "mcp:write"]);
    expect(res.status).toBe(201);
    expect(deps.inserted[0]!.scopes).toEqual(["mcp:read", "mcp:write"]);
    expect(deps.reads).toHaveLength(0);
  });
});
