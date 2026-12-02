import { beforeEach, describe, expect, it, vi } from "vitest";

/** The cron tells the adapter whether the session keeps the store (issue #199). */

let metadata: unknown;
const selects: string[] = [];
const updates: Record<string, unknown>[] = [];
const recebido: Record<string, unknown>[] = [];

function chain(tabela: string, op: string): Record<string, unknown> {
  const proxy: Record<string, unknown> = new Proxy(
    {},
    {
      get(_t, prop) {
        if (prop === "then") {
          return (okFn: (v: unknown) => unknown) =>
            okFn(
              tabela === "contacts" && op === "select"
                ? {
                    data: [
                      {
                        id: "c1",
                        organization_id: "org",
                        phone_number: "+5562984480025",
                        wa_lid: null,
                        wa_identity: null,
                        name: null,
                        display_name: null,
                        address_book_name: null,
                        organizations: { status: "active" },
                      },
                    ],
                    error: null,
                  }
                : { data: [{ id: "x" }], error: null },
            );
        }
        if (prop === "maybeSingle") {
          return async () => ({
            data: {
              channel_sessions: {
                provider: "waha",
                waha_session_name: "sess",
                status: "WORKING",
                archived_at: null,
                metadata,
              },
            },
            error: null,
          });
        }
        return () => proxy;
      },
    },
  ) as Record<string, unknown>;
  return proxy;
}

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (tabela: string) => ({
      select: (cols?: string) => {
        if (tabela === "conversations") selects.push(String(cols ?? ""));
        return chain(tabela, "select");
      },
      update: (patch: Record<string, unknown>) => {
        if (tabela === "contacts") updates.push(patch);
        return chain(tabela, "update");
      },
    }),
  }),
}));
vi.mock("@/lib/channels", async (orig) => ({
  ...(await orig<typeof import("@/lib/channels")>()),
  getAdapter: () => ({
    provider: "waha",
    resolveAddressBookName: async (input: Record<string, unknown>) => {
      recebido.push(input);
      return null;
    },
  }),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/env", () => ({ env: { INTERNAL_SECRET: "s3cr3t", INTERNAL_CRON_SECRET: "" } }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), error: vi.fn() } }));

const { GET } = await import("@/app/api/v1/cron/contact-names/route");
const chamar = () =>
  GET(new Request("http://localhost/api/v1/cron/contact-names", { headers: { authorization: "Bearer s3cr3t" } }) as never);

beforeEach(() => {
  recebido.length = 0;
  selects.length = 0;
  updates.length = 0;
});

describe("contact-names and the session store", () => {
  it.each([
    ["key absent", {}],
    ["null metadata", null],
    ["guardar_historico false", { guardar_historico: false }],
    ["guardar_historico as text", { guardar_historico: "true" }],
  ])("%s: acervoLigado false", async (_n, m) => {
    metadata = m;
    await chamar();
    expect(recebido).toHaveLength(1);
    expect(recebido[0]!.acervoLigado).toBe(false);
    expect(selects.some((s) => s.includes("metadata"))).toBe(true);
    expect(updates.some((u) => "name_lookup_at" in u)).toBe(true);
  });

  it("guardar_historico true: acervoLigado true", async () => {
    metadata = { guardar_historico: true };
    await chamar();
    expect(recebido[0]!.acervoLigado).toBe(true);
  });
});
