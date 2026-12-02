/**
 * Berseba (#200): a WhatsApp ack that beats its row is not lost.
 *
 * The three orders measured in production, each through the real entry point
 * (`dispatchWahaEvent` for the webhook, `sendMessageHandler` for the CRM send)
 * over an in-memory database that applies the filters for real:
 *
 *   1. CRM send: ack 1 and ack 2 arrive while the adapter is still sending, so
 *      the row has no `external_id` yet; then `marcarEnviada` writes `sent`/ack 0.
 *   2. Phone send: ack 2 arrives before the `message.any` echo with ack 1.
 *   3. Replay: WAHA re-emits an old phone message carrying ack 3.
 *
 * Sabotage: drop either `applyEarlyAck` call (`app/api/v1/messages/_handler.ts`,
 * `lib/waha/ingest.ts`) and its case ends "sent" again.
 *
 * Also: a replay's ack moves the status without stamping the replay time; an ack
 * archived by another channel is ignored; a row written with the full id
 * (`true_<chat>_<bare>`, WEBJS approved reply) is found; the send handler answers
 * with the row as the ack left it.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

let adminAtual: unknown = null;
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => adminAtual }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => {}), isServiceRoleConfigured: () => false }));
vi.mock("@/lib/channels/health", () => ({ sincronizarSaudeDaConexao: vi.fn(async () => {}) }));
vi.mock("@/lib/messaging/nome-do-agente-de-ia", () => ({ nomeDoAgenteDeIA: vi.fn(async () => "Bia") }));

import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import type { SendMessageInput } from "@/lib/schemas";
import { applyEarlyAck } from "@/lib/waha/early-ack.berseba";
import { dispatchWahaEvent, type WahaEnvelope } from "@/lib/waha/ingest";
import { criarDubleDoHandler, type LinhaDoDuble } from "@/tests/helpers/duble-do-handler";

type Row = Record<string, unknown>;

const ORG = "11111111-1111-4111-8111-111111110200";
const CONV = "22222222-2222-4222-8222-222222220200";
const CONTACT = "33333333-3333-4333-8333-333333330200";
const SESSION_ID = "44444444-4444-4444-8444-444444440200";
const USER = "55555555-5555-4555-8555-555555550200";
const SESSION = { id: SESSION_ID, organization_id: ORG, is_warmup_complete: true, warmup_started_at: null };
const CHAT = "5531999998888@c.us";
const BARE = "3EB0AA11BB22CC33DD44EE";
const WAHA_BASE = "http://localhost:3030";

/** Postgres LIKE: `%` any run, `_` one char, `\_` a literal underscore. */
function likeRegex(pattern: string): RegExp {
  const body = pattern.replace(/\\_|%|_|[.*+?^${}()|[\]\\]/g, (t) =>
    t === "\\_" ? "_" : t === "%" ? ".*" : t === "_" ? "." : `\\${t}`,
  );
  return new RegExp(`^${body}$`);
}

/** `a, alias:col->x->y` projected like PostgREST; plain columns pass the whole row. */
function project(row: Row, select: string): Row {
  if (!select.includes("->")) return { ...row };
  const out: Row = {};
  for (const part of select.split(",").map((s) => s.trim()).filter(Boolean)) {
    const [alias, expr] = part.includes(":") ? part.split(":") : [part, part];
    const [col, ...path] = expr!.split("->");
    let v: unknown = row[col!];
    for (const k of path) v = v && typeof v === "object" ? (v as Row)[k] : undefined;
    out[alias!] = v ?? null;
  }
  return out;
}

/**
 * In-memory admin client: `messages` and `webhook_events_log` are real tables
 * (filters applied, writes visible to the next statement); every other table
 * answers empty. Unknown builder methods are accepted and ignored.
 */
function fakeAdmin(tables: Record<string, Row[]>) {
  let seq = 0;
  const query = (name: string) => {
    const rows = (tables[name] ??= []);
    const filters: Array<(r: Row) => boolean> = [];
    let mode: "select" | "update" | "delete" | "insert" = "select";
    let patch: Row = {};
    let inserted: Row | null = null;
    let columns = "";
    let max = Infinity;
    const run = (): { data: unknown; error: null } => {
      if (mode === "insert") return { data: inserted ? { ...inserted } : null, error: null };
      const hit = rows.filter((r) => filters.every((f) => f(r))).slice(0, max);
      if (mode === "update") hit.forEach((r) => Object.assign(r, patch));
      if (mode === "delete") hit.forEach((r) => rows.splice(rows.indexOf(r), 1));
      return { data: hit.map((r) => project(r, columns)), error: null };
    };
    const known: Record<string, (...a: never[]) => unknown> = {
      select: (c?: string) => ((columns = c ?? ""), chain),
      insert: (row: Row) => {
        mode = "insert";
        inserted = { id: `${name}-${++seq}`, ...row };
        rows.push(inserted);
        return chain;
      },
      update: (p: Row) => ((mode = "update"), (patch = p), chain),
      delete: () => ((mode = "delete"), chain),
      eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), chain),
      neq: (c: string, v: unknown) => (filters.push((r) => r[c] !== v), chain),
      in: (c: string, v: unknown[]) => (filters.push((r) => v.includes(r[c])), chain),
      is: (c: string, v: unknown) => (filters.push((r) => (v === null ? r[c] == null : r[c] === v)), chain),
      gte: (c: string, v: string) => (filters.push((r) => String(r[c]) >= v), chain),
      like: (c: string, p: string) => (filters.push((r) => typeof r[c] === "string" && likeRegex(p).test(r[c])), chain),
      limit: (n: number) => ((max = n), chain),
      maybeSingle: async () => {
        const { data } = run();
        return { data: Array.isArray(data) ? (data[0] ?? null) : data, error: null };
      },
      single: async () => {
        const { data } = run();
        return { data: Array.isArray(data) ? (data[0] ?? null) : data, error: null };
      },
      then: (ok: (v: unknown) => unknown, fail?: (e: unknown) => unknown) => Promise.resolve(run()).then(ok, fail),
    };
    const chain: unknown = new Proxy(known, {
      get: (target, prop: string) => target[prop] ?? (() => chain),
    });
    return chain;
  };
  return {
    from: (name: string) => query(name),
    rpc: async (fn: string) => {
      if (fn === "fn_upsert_wa_contact") return { data: CONTACT, error: null };
      if (fn === "fn_upsert_wa_conversation") return { data: CONV, error: null };
      return { data: null, error: null };
    },
    storage: { from: () => ({ createSignedUrl: async () => ({ data: null, error: { message: "n/a" } }) }) },
  };
}

/** The webhook route: archive first, then handle (both WAHA routes do this). */
async function webhook(admin: ReturnType<typeof fakeAdmin>, log: Row[], envelope: WahaEnvelope) {
  log.push({
    id: `log-${log.length + 1}`,
    organization_id: ORG,
    channel_session_id: SESSION_ID,
    provider: "waha",
    event_type: envelope.event,
    external_id: envelope.payload?.id ?? null,
    payload_parsed: envelope,
    received_at: new Date().toISOString(),
  });
  await dispatchWahaEvent(admin as never, SESSION as never, envelope, "req-200");
}

const ack = (n: number, id = `true_${CHAT}_${BARE}`): WahaEnvelope =>
  ({ event: "message.ack", session: "default", payload: { id, ack: n } }) as WahaEnvelope;

const fromPhone = (n: number, timestamp = Math.floor(Date.now() / 1000)): WahaEnvelope =>
  ({
    event: "message.any",
    session: "default",
    payload: { id: `true_${CHAT}_${BARE}`, from: CHAT, fromMe: true, body: "Oi, tudo bem?", type: "chat", ack: n, timestamp },
  }) as WahaEnvelope;

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  adminAtual = null;
});

describe("phone send: the ack beats message.any (order 2)", () => {
  it("ack 2 first, echo with ack 1 after: the row ends delivered, not sent", async () => {
    const tables: Record<string, Row[]> = { messages: [], webhook_events_log: [] };
    const admin = fakeAdmin(tables);

    await webhook(admin, tables.webhook_events_log!, ack(2));
    expect(tables.messages).toHaveLength(0); // handleAck had nothing to match
    await webhook(admin, tables.webhook_events_log!, fromPhone(1));

    const [row] = tables.messages!.filter((m) => m.sent_via === "external_device");
    expect(row).toMatchObject({ external_id: BARE, status: "delivered", ack: 2 });
    expect(row!.delivered_at).toEqual(expect.any(String));
  });

  it("an ack of another message, or one outside the window, changes nothing", async () => {
    const tables: Record<string, Row[]> = { messages: [], webhook_events_log: [] };
    const admin = fakeAdmin(tables);
    await webhook(admin, tables.webhook_events_log!, ack(3, `true_${CHAT}_X${BARE}`));
    await webhook(admin, tables.webhook_events_log!, ack(3));
    tables.webhook_events_log![1]!.received_at = new Date(Date.now() - 11 * 60 * 1000).toISOString();

    await webhook(admin, tables.webhook_events_log!, fromPhone(1));

    const [row] = tables.messages!.filter((m) => m.sent_via === "external_device");
    expect(row).toMatchObject({ status: "sent", ack: 1 });
    expect(row!.delivered_at ?? null).toBeNull();
  });
});

describe("replayed phone message (order 3)", () => {
  it("a message re-emitted with ack 3 is read, without stamping the replay time", async () => {
    const tables: Record<string, Row[]> = { messages: [], webhook_events_log: [] };
    const admin = fakeAdmin(tables);

    await webhook(admin, tables.webhook_events_log!, fromPhone(3, Math.floor(Date.now() / 1000) - 3 * 3600));

    const [row] = tables.messages!.filter((m) => m.sent_via === "external_device");
    expect(row).toMatchObject({ status: "read", ack: 3 });
    // Read 3 h ago or a minute ago: the payload does not say, so no time is invented.
    expect(row!.delivered_at ?? null).toBeNull();
    expect(row!.read_at ?? null).toBeNull();
  });

  it("an archived ack 2 keeps its time; the payload's ack 3 moves the status only", async () => {
    const tables: Record<string, Row[]> = { messages: [], webhook_events_log: [] };
    const admin = fakeAdmin(tables);

    await webhook(admin, tables.webhook_events_log!, ack(2));
    await webhook(admin, tables.webhook_events_log!, fromPhone(3));

    const [row] = tables.messages!.filter((m) => m.sent_via === "external_device");
    expect(row).toMatchObject({ status: "read", ack: 3 });
    expect(row!.delivered_at).toEqual(expect.any(String));
    expect(row!.read_at ?? null).toBeNull();
  });
});

describe("applyEarlyAck on its own", () => {
  const archived = (n: number, channel = SESSION_ID): Row => ({
    id: `log-${n}-${channel}`,
    organization_id: ORG,
    channel_session_id: channel,
    provider: "waha",
    event_type: "message.ack",
    external_id: `true_${CHAT}_${BARE}`,
    payload_parsed: { event: "message.ack", payload: { id: `true_${CHAT}_${BARE}`, ack: n } },
    received_at: new Date().toISOString(),
  });
  const sentRow = (externalId: string): Row => ({
    id: "msg-1",
    organization_id: ORG,
    external_id: externalId,
    status: "sent",
    ack: 0,
    delivered_at: null,
    read_at: null,
  });

  it("ignores an ack archived by another channel of the organization", async () => {
    const other = "66666666-6666-4666-8666-666666660200";
    const tables: Record<string, Row[]> = { messages: [sentRow(BARE)], webhook_events_log: [archived(2, other)] };

    expect(await applyEarlyAck(fakeAdmin(tables) as never, SESSION, BARE)).toBeNull();
    expect(tables.messages![0]).toMatchObject({ status: "sent", ack: 0, delivered_at: null });
  });

  it("finds a row written with the full id (WEBJS approved reply)", async () => {
    const full = `true_${CHAT}_${BARE}`;
    const tables: Record<string, Row[]> = { messages: [sentRow(full)], webhook_events_log: [archived(2)] };

    expect(await applyEarlyAck(fakeAdmin(tables) as never, SESSION, full)).toBe(2);
    expect(tables.messages![0]).toMatchObject({ status: "delivered", ack: 2 });
    expect(tables.messages![0]!.delivered_at).toEqual(expect.any(String));
  });
});

describe("CRM send: the acks arrive before the id is written (order 1)", () => {
  const conversation = {
    id: CONV,
    organization_id: ORG,
    contact_id: CONTACT,
    channel_session_id: SESSION_ID,
    is_group: false,
    group_chat_id: null,
    bot_silenced_until: null,
    provider_conversation_id: null,
    last_inbound_at: null,
    contacts: { phone_number: "+5531999998888", wa_identity: null, is_blocked: false },
    channel_sessions: { provider: "waha", waha_session_name: "default", status: "WORKING", archived_at: null },
  };
  const ctx: HandlerCtx = { organization_id: ORG, actor: { type: "user", id: USER }, requestId: "req-200" };

  it("ack 1 and ack 2 during the send: the row ends delivered, not sent with ack 0", async () => {
    vi.stubEnv("WAHA_API_BASE_URL", WAHA_BASE);
    vi.stubEnv("WAHA_API_KEY", "hash123");
    const duble = criarDubleDoHandler({ conversation });
    const tables: Record<string, Row[]> = { messages: duble.mensagens as Row[], webhook_events_log: [] };
    const admin = fakeAdmin(tables);
    adminAtual = admin;

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: unknown) => {
        if (String(url) === `${WAHA_BASE}/api/sendText`) {
          // The row exists, `queued`, with no id: NOWEB acks it right now.
          await webhook(admin, tables.webhook_events_log!, ack(1));
          await webhook(admin, tables.webhook_events_log!, ack(2));
          expect((duble.mensagens as LinhaDoDuble[])[0]).toMatchObject({ status: "queued", external_id: null });
        }
        return Response.json({ key: { id: BARE } });
      }),
    );

    const answered = await sendMessageHandler(duble.supabase, ctx, {
      conversation_id: CONV,
      type: "text",
      body: "oi",
    } as SendMessageInput);

    expect(duble.mensagens).toHaveLength(1);
    // The API caller gets the row as the ack left it, not the stale "sent"/ack 0.
    expect(answered).toMatchObject({ status: "delivered", ack: 2 });
    expect(duble.mensagens[0]).toMatchObject({ external_id: BARE, status: "delivered", ack: 2 });
    expect(duble.mensagens[0]!.delivered_at).toEqual(expect.any(String));
  });
});
