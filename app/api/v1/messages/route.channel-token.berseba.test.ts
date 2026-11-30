/**
 * Berseba: POST /api/v1/messages with a token pinned to a number (`channel:<id>`) and the
 * send-only scope `whatsapp:send` (`lib/api/token-channel-binding.ts`).
 *
 * The conversation opener (`openSharedContactConversation`) and the contact search run for real
 * against an in-memory database that applies the PostgREST filters (`eq`/`in`/`is`/`limit`), as
 * in `route.telefone.test.ts`: what is asserted is the session that reaches `fn_service_begin`
 * (`p_session`), the channel the message actually goes out through, and not that the route
 * called a function. The send handler is a double: the subject is the door.
 *
 *   send-only token pinned to A, no channel in the body  -> opens the conversation on A
 *   send-only token pinned to A, channel B in the body   -> 403 channel_not_allowed, nothing opened
 *   send-only token pinned to A, conversation_id         -> 403 send_only_field_not_allowed
 *   send-only token without a channel scope              -> 403 channel_binding_required
 *   mcp:write token without channel scopes               -> unchanged (oldest phone channel)
 *   token pinned to a channel of ANOTHER organization     -> 422, the other org's session unused
 *   mcp:write token pinned to A, conversation on B        -> 403 channel_not_allowed
 */
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/api/auth-dual", () => ({ resolveAuthDual: vi.fn() }));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({ checkRateLimit: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/messaging/ritmo-do-envio-por-token", () => ({
  depsDoRitmo: vi.fn(async () => ({})),
  segurarEnvioPorToken: vi.fn(async () => null),
  registrarEnvioPorToken: vi.fn(async () => {}),
}));
vi.mock("./_handler", () => ({ sendMessageHandler: vi.fn() }));
// Only the browser-session case reaches it; the "conversation stays with who answered" rule is not the subject.
vi.mock("@/lib/inbox/assumir-conversa-apos-envio", () => ({
  assumirConversaAposEnvio: vi.fn(async () => {}),
}));

import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { resolveAuthDual } from "@/lib/api/auth-dual";
import { channelScope, SCOPE_WHATSAPP_SEND } from "@/lib/api/token-channel-binding";
import { getAdapter } from "@/lib/channels";
import { PROVIDERS_DE_TELEFONE } from "@/lib/channels/capabilities";
import { createAdminClient } from "@/lib/supabase/admin";

import { sendMessageHandler } from "./_handler";
import { POST } from "./route";

type Row = Record<string, unknown>;

const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER_ORG = "99999999-9999-4999-8999-999999999999";
const CHANNEL_A = "aaaaaaaa-0000-4000-8000-00000000000a";
const CHANNEL_B = "bbbbbbbb-0000-4000-8000-00000000000b";
const CHANNEL_OTHER_ORG = "cccccccc-0000-4000-8000-00000000000c";
const CONTACT = "dddddddd-1111-4111-8111-111111111111";
const CONVERSATION_ON_A = "44444444-4444-4444-8444-44444444444a";
const CONVERSATION_ON_B = "44444444-4444-4444-8444-44444444444b";
const PHONE = "+5514999990000";

const mockedAuth = vi.mocked(resolveAuthDual);
const mockedAdmin = vi.mocked(createAdminClient);
const mockedLimit = vi.mocked(checkRateLimit);
const mockedSend = vi.mocked(sendMessageHandler);

function session(id: string, change: Partial<Row> = {}): Row {
  return {
    id,
    organization_id: ORG,
    provider: PROVIDERS_DE_TELEFONE[0],
    status: "WORKING",
    metadata: null,
    archived_at: null,
    created_at: "2026-06-01T00:00:00Z",
    ...change,
  };
}

/**
 * B is the OLDEST session of the organization on purpose: without the pin, the usual choice
 * (`escolherSessaoParaEnvio`) picks B, so a route that forgets the pin goes out through B and the
 * "uses A" case turns red instead of passing by luck of ordering.
 */
function database() {
  const tables: Record<string, Row[]> = {
    contacts: [
      {
        id: CONTACT,
        organization_id: ORG,
        phone_number: PHONE,
        is_merged_into: null,
        is_personal: false,
      },
    ],
    contact_phones: [],
    channel_sessions: [
      session(CHANNEL_B, { created_at: "2026-05-01T00:00:00Z" }),
      session(CHANNEL_A, { created_at: "2026-06-01T00:00:00Z" }),
      session(CHANNEL_OTHER_ORG, {
        organization_id: OTHER_ORG,
        created_at: "2026-04-01T00:00:00Z",
      }),
    ],
    conversations: [
      { id: CONVERSATION_ON_A, organization_id: ORG, channel_session_id: CHANNEL_A },
      { id: CONVERSATION_ON_B, organization_id: ORG, channel_session_id: CHANNEL_B },
    ],
    organizations: [],
    messages: [],
  };
  const reads: Array<{ table: string; column: string; value: unknown }> = [];
  const rpcs: Array<{ name: string; args: Record<string, unknown> }> = [];

  const from = (table: string) => {
    let rows = [...(tables[table] ?? [])];
    let limit: number | null = null;
    const b: Record<string, unknown> = {};
    const cut = () => (limit === null ? rows : rows.slice(0, limit));
    b.select = () => b;
    b.eq = (column: string, value: unknown) => {
      reads.push({ table, column, value });
      rows = rows.filter((r) => r[column] === value);
      return b;
    };
    b.in = (column: string, values: unknown[]) => {
      reads.push({ table, column, value: values });
      rows = rows.filter((r) => values.includes(r[column]));
      return b;
    };
    b.is = (column: string, value: unknown) => {
      rows = rows.filter((r) => (r[column] ?? null) === value);
      return b;
    };
    b.order = (column: string) => {
      rows = [...rows].sort((x, y) =>
        String(x[column] ?? "").localeCompare(String(y[column] ?? "")),
      );
      return b;
    };
    b.limit = (n: number) => {
      limit = n;
      return b;
    };
    b.maybeSingle = async () => ({ data: cut()[0] ?? null, error: null });
    b.then = (onOk: (v: unknown) => unknown, onError: (e: unknown) => unknown) =>
      Promise.resolve({ data: cut(), error: null }).then(onOk, onError);
    return b;
  };

  const rpc = async (name: string, args: Record<string, unknown> = {}) => {
    rpcs.push({ name, args });
    return {
      data: {
        organization_id: args.p_org,
        contact_id: args.p_contact,
        conversation_id: `conversation-on-${String(args.p_session)}`,
        service_revision: 1,
        demanda_id: null,
        demanda_revision: null,
        status: "open",
        demanda_fechada_em: null,
      },
      error: null,
    };
  };

  return { db: { from, rpc }, reads, rpcs };
}

let db = database();

/** The session the conversation was opened on: the `p_session` of `fn_service_begin`. */
const openedOn = () => db.rpcs.find((r) => r.name === "fn_service_begin")?.args.p_session;

function tokenWith(scopes: string[]) {
  db = database();
  mockedAdmin.mockImplementation(() => db.db as never);
  mockedAuth.mockResolvedValue({
    ok: true,
    organizationId: ORG,
    actor: { type: "api_token", id: "tok-1", role: "agent" },
    // Only the idempotency receipt uses this client, and no case here sends a key.
    supabase: { from: () => ({}) } as never,
    via: "token",
    scopes,
    apiTokenId: "tok-1",
  });
}

function request(body: Record<string, unknown>): NextRequest {
  return new NextRequest("http://localhost/api/v1/messages", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const BY_PHONE = { phone_number: PHONE, body: "Sua aula é amanhã às 7h." };
const SEND_ONLY_ON_A = [SCOPE_WHATSAPP_SEND, channelScope(CHANNEL_A)];

beforeEach(() => {
  vi.clearAllMocks();
  mockedLimit.mockResolvedValue({ allowed: true } as never);
  mockedSend.mockImplementation(
    async (_db: unknown, _ctx: unknown, input: { conversation_id: string }) =>
      ({ id: "m1", status: "sent", conversation_id: input.conversation_id }) as never,
  );
  // The number check of the provider is not the subject: every number has WhatsApp here.
  vi.spyOn(getAdapter(PROVIDERS_DE_TELEFONE[0]), "numeroTemConta").mockResolvedValue(true);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("send-only token pinned to number A", () => {
  it("without channel_session_id, opens the conversation on A (not on the oldest number B)", async () => {
    tokenWith(SEND_ONLY_ON_A);

    const res = await POST(request(BY_PHONE));

    expect(res.status).toBe(201);
    expect(openedOn()).toBe(CHANNEL_A);
    expect(mockedSend).toHaveBeenCalledTimes(1);
    expect(mockedSend.mock.calls[0]![2]).toEqual({
      conversation_id: `conversation-on-${CHANNEL_A}`,
      type: "text",
      body: BY_PHONE.body,
    });
  });

  it("with channel_session_id A, sends through A", async () => {
    tokenWith(SEND_ONLY_ON_A);

    const res = await POST(request({ ...BY_PHONE, channel_session_id: CHANNEL_A }));

    expect(res.status).toBe(201);
    expect(openedOn()).toBe(CHANNEL_A);
  });

  it("with channel_session_id B, refuses 403 channel_not_allowed before any effect", async () => {
    tokenWith(SEND_ONLY_ON_A);

    const res = await POST(request({ ...BY_PHONE, channel_session_id: CHANNEL_B }));

    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
      "channel_not_allowed",
    );
    expect(mockedSend).not.toHaveBeenCalled();
    expect(db.rpcs).toHaveLength(0);
    expect(mockedLimit).not.toHaveBeenCalled();
  });

  it("the refusal for a channel of another organization is the same, byte for byte", async () => {
    tokenWith(SEND_ONLY_ON_A);
    const ours = await POST(request({ ...BY_PHONE, channel_session_id: CHANNEL_B }));
    tokenWith(SEND_ONLY_ON_A);
    const theirs = await POST(request({ ...BY_PHONE, channel_session_id: CHANNEL_OTHER_ORG }));

    expect(theirs.status).toBe(ours.status);
    expect(await theirs.json()).toEqual(await ours.json());
  });

  it("with conversation_id, refuses 403 send_only_field_not_allowed", async () => {
    tokenWith(SEND_ONLY_ON_A);

    const res = await POST(request({ conversation_id: CONVERSATION_ON_A, body: "Oi" }));

    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: { code: string; details: { campos: string[] } } };
    expect(body.error.code).toBe("send_only_field_not_allowed");
    expect(body.error.details.campos).toEqual(["conversation_id"]);
    expect(mockedSend).not.toHaveBeenCalled();
  });

  it.each([
    ["on_behalf_of_user_id", { on_behalf_of_user_id: CONTACT }],
    ["dispatch_mode", { dispatch_mode: "institutional" }],
    ["media_url", { media_url: "https://example.com/a.jpg" }],
  ])("refuses %s", async (field, extra) => {
    tokenWith(SEND_ONLY_ON_A);

    const res = await POST(request({ ...BY_PHONE, ...extra }));

    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: { code: string; details: { campos: string[] } } };
    expect(body.error.code).toBe("send_only_field_not_allowed");
    expect(body.error.details.campos).toContain(field);
    expect(mockedSend).not.toHaveBeenCalled();
  });
});

describe("send-only token without a channel scope", () => {
  it("is refused 403 channel_binding_required, nothing opened", async () => {
    tokenWith([SCOPE_WHATSAPP_SEND]);

    const res = await POST(request(BY_PHONE));

    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
      "channel_binding_required",
    );
    expect(db.rpcs).toHaveLength(0);
    expect(mockedSend).not.toHaveBeenCalled();
  });
});

describe("the pinned channel must belong to the token's organization", () => {
  it("a token pinned to another organization's session gets 422 and that session is never used", async () => {
    // Cannot be created through the screen (the creation route checks the organization); this is
    // the second guard: the opener reads `channel_sessions` with the token's organization.
    tokenWith([SCOPE_WHATSAPP_SEND, channelScope(CHANNEL_OTHER_ORG)]);

    const res = await POST(request(BY_PHONE));

    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: { details: unknown } }).error.details).toEqual({
      campo: "channel_session_id",
    });
    expect(db.reads).toContainEqual({
      table: "channel_sessions",
      column: "organization_id",
      value: ORG,
    });
    expect(db.rpcs).toHaveLength(0);
    expect(mockedSend).not.toHaveBeenCalled();
  });
});

describe("mcp:write token", () => {
  it("without channel scopes, behaves as before: the usual choice (oldest phone number)", async () => {
    tokenWith(["mcp:read", "mcp:write"]);

    const res = await POST(request(BY_PHONE));

    expect(res.status).toBe(201);
    expect(openedOn()).toBe(CHANNEL_B);
  });

  it("without channel scopes, still sends by conversation_id with metadata", async () => {
    tokenWith(["mcp:write"]);

    const res = await POST(
      request({ conversation_id: CONVERSATION_ON_B, body: "Oi", metadata: { a: 1 } }),
    );

    expect(res.status).toBe(201);
    expect(mockedSend).toHaveBeenCalledTimes(1);
  });

  it("pinned to A, a conversation on A is sent", async () => {
    tokenWith(["mcp:write", channelScope(CHANNEL_A)]);

    const res = await POST(request({ conversation_id: CONVERSATION_ON_A, body: "Oi" }));

    expect(res.status).toBe(201);
    expect(db.reads).toContainEqual({
      table: "conversations",
      column: "organization_id",
      value: ORG,
    });
  });

  it("pinned to A, a conversation on B is refused 403 channel_not_allowed", async () => {
    tokenWith(["mcp:write", channelScope(CHANNEL_A)]);

    const res = await POST(request({ conversation_id: CONVERSATION_ON_B, body: "Oi" }));

    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
      "channel_not_allowed",
    );
    expect(mockedSend).not.toHaveBeenCalled();
  });
});

describe("browser session", () => {
  it("is never restricted by the pin rules", async () => {
    tokenWith([]);
    mockedAuth.mockResolvedValue({
      ok: true,
      organizationId: ORG,
      actor: { type: "user", id: CONTACT },
      supabase: { from: () => ({}) } as never,
      via: "session",
    });

    const res = await POST(request({ ...BY_PHONE, channel_session_id: CHANNEL_B }));

    expect(res.status).toBe(201);
    expect(openedOn()).toBe(CHANNEL_B);
  });
});
