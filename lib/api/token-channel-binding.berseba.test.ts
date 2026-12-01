/**
 * Berseba: every branch of the channel pin and of the send-only scope (`token-channel-binding.ts`).
 *
 * The route tests (`app/api/v1/messages/route.channel-token.berseba.test.ts`) prove the wiring;
 * this suite proves the decision itself, one branch per case.
 */
import { describe, expect, it } from "vitest";

import {
  CHANNEL_PROVIDER_WACALLS,
  PROVIDERS_DE_MENSAGEM,
  PROVIDERS_DE_TELEFONE,
} from "@/lib/channels/capabilities";

import {
  CHANNEL_SCOPE_PREFIX,
  SCOPE_WHATSAPP_SEND,
  channelReachesPhone,
  channelScope,
  checkScopeShape,
  conversationChannelAllowed,
  decideTokenChannel,
  isSendOnlyToken,
  normalizeScopes,
  readChannelPin,
} from "./token-channel-binding";

const A = "aaaaaaaa-1111-4111-8111-111111111111";
const B = "bbbbbbbb-2222-4222-8222-222222222222";
const CONVERSATION = "44444444-4444-4444-8444-444444444444";
const PHONE = "+5514999990000";

const sendOnly = (...channels: string[]) => [SCOPE_WHATSAPP_SEND, ...channels.map(channelScope)];
const byPhone = (extra: Record<string, unknown> = {}) => ({
  phone_number: PHONE,
  type: "text",
  body: "Oi",
  ...extra,
});

describe("channelScope / readChannelPin", () => {
  it("builds the scope in lowercase", () => {
    expect(channelScope(` ${A.toUpperCase()} `)).toBe(`${CHANNEL_SCOPE_PREFIX}${A}`);
  });

  it("no channel scope: not pinned", () => {
    expect(readChannelPin(["mcp:write"])).toEqual({ pinned: false, channelIds: [], malformed: [] });
    expect(readChannelPin(undefined)).toEqual({ pinned: false, channelIds: [], malformed: [] });
  });

  it("valid scopes become lowercase ids without repeats; malformed ones still pin", () => {
    const pin = readChannelPin([
      `channel:${A.toUpperCase()}`,
      `channel:${A}`,
      "channel:not-a-uuid",
      "mcp:read",
    ]);
    expect(pin).toEqual({ pinned: true, channelIds: [A], malformed: ["channel:not-a-uuid"] });
  });
});

describe("isSendOnlyToken", () => {
  it("whatsapp:send without mcp:write is send-only", () => {
    expect(isSendOnlyToken([SCOPE_WHATSAPP_SEND])).toBe(true);
    expect(isSendOnlyToken([SCOPE_WHATSAPP_SEND, "mcp:write"])).toBe(false);
    expect(isSendOnlyToken(["mcp:write"])).toBe(false);
    expect(isSendOnlyToken(undefined)).toBe(false);
  });
});

describe("decideTokenChannel", () => {
  it("browser session is never restricted, whatever the body", () => {
    expect(
      decideTokenChannel({
        via: "session",
        scopes: undefined,
        request: byPhone({ channel_session_id: B }),
      }),
    ).toEqual({
      kind: "unrestricted",
    });
  });

  it("mcp:write token without channel scopes: unchanged (unrestricted)", () => {
    expect(
      decideTokenChannel({
        via: "token",
        scopes: ["mcp:read", "mcp:write"],
        request: byPhone({ channel_session_id: B }),
      }),
    ).toEqual({ kind: "unrestricted" });
  });

  it("whatsapp:send without a channel scope is refused (403 channel_binding_required)", () => {
    const d = decideTokenChannel({
      via: "token",
      scopes: [SCOPE_WHATSAPP_SEND],
      request: byPhone(),
    });
    expect(d).toMatchObject({ kind: "refused", status: 403, code: "channel_binding_required" });
    // Also with mcp:write: the scope itself asks for a pin.
    expect(
      decideTokenChannel({
        via: "token",
        scopes: [SCOPE_WHATSAPP_SEND, "mcp:write"],
        request: byPhone(),
      }),
    ).toMatchObject({ kind: "refused", code: "channel_binding_required" });
  });

  it("send-only token pinned to A, no channel in the body: uses A", () => {
    expect(decideTokenChannel({ via: "token", scopes: sendOnly(A), request: byPhone() })).toEqual({
      kind: "pinned",
      channelSessionId: A,
    });
  });

  it("send-only token pinned to A, asking for A (any case): uses A", () => {
    expect(
      decideTokenChannel({
        via: "token",
        scopes: sendOnly(A),
        request: byPhone({ channel_session_id: A.toUpperCase() }),
      }),
    ).toEqual({ kind: "pinned", channelSessionId: A });
  });

  it("send-only token pinned to A, asking for B: 403 channel_not_allowed", () => {
    expect(
      decideTokenChannel({
        via: "token",
        scopes: sendOnly(A),
        request: byPhone({ channel_session_id: B }),
      }),
    ).toMatchObject({
      kind: "refused",
      status: 403,
      code: "channel_not_allowed",
      details: { campo: "channel_session_id" },
    });
  });

  it.each([
    ["conversation_id", { conversation_id: CONVERSATION, phone_number: undefined }],
    ["on_behalf_of_user_id", { on_behalf_of_user_id: B }],
    ["dispatch_mode", { dispatch_mode: "institutional" }],
    ["media_url", { media_url: "https://example.com/a.jpg" }],
    ["media_storage_path", { media_storage_path: "out-1.jpg" }],
    ["metadata", { metadata: { x: 1 } }],
    ["template_name", { template_name: "lembrete" }],
    ["reply_to_message_id", { reply_to_message_id: B }],
    ["type", { type: "image" }],
  ])("send-only token refuses %s (403 send_only_field_not_allowed)", (field, extra) => {
    const d = decideTokenChannel({ via: "token", scopes: sendOnly(A), request: byPhone(extra) });
    expect(d).toMatchObject({ kind: "refused", status: 403, code: "send_only_field_not_allowed" });
    expect(d.kind === "refused" && d.details?.campos).toEqual([field]);
  });

  it("send-only token accepts dispatch_mode operational (the default meaning)", () => {
    expect(
      decideTokenChannel({
        via: "token",
        scopes: sendOnly(A),
        request: byPhone({ dispatch_mode: "operational" }),
      }),
    ).toEqual({ kind: "pinned", channelSessionId: A });
  });

  it("the refusal lists every refused field, sorted", () => {
    const d = decideTokenChannel({
      via: "token",
      scopes: sendOnly(A),
      request: byPhone({ metadata: {}, conversation_id: CONVERSATION }),
    });
    expect(d.kind === "refused" && d.details?.campos).toEqual(["conversation_id", "metadata"]);
  });

  it("pinned to A and B, no channel chosen: 422 naming channel_session_id", () => {
    expect(
      decideTokenChannel({ via: "token", scopes: sendOnly(A, B), request: byPhone() }),
    ).toMatchObject({
      kind: "refused",
      status: 422,
      code: "validation_error",
      details: { campo: "channel_session_id" },
    });
  });

  it("pinned to A and B, B chosen: uses B", () => {
    expect(
      decideTokenChannel({
        via: "token",
        scopes: sendOnly(A, B),
        request: byPhone({ channel_session_id: B }),
      }),
    ).toEqual({ kind: "pinned", channelSessionId: B });
  });

  it("only malformed channel scopes: pinned to nothing, so refused", () => {
    expect(
      decideTokenChannel({
        via: "token",
        scopes: [SCOPE_WHATSAPP_SEND, "channel:xyz"],
        request: byPhone(),
      }),
    ).toMatchObject({ kind: "refused", status: 403, code: "channel_not_allowed" });
  });

  it("mcp:write token pinned to A with conversation_id: the route checks the conversation's channel", () => {
    expect(
      decideTokenChannel({
        via: "token",
        scopes: ["mcp:write", channelScope(A)],
        request: { conversation_id: CONVERSATION, type: "text", body: "Oi" },
      }),
    ).toEqual({ kind: "conversation", allowedChannelIds: [A] });
  });

  it("mcp:write token pinned to A keeps its other fields (no send-only restriction)", () => {
    expect(
      decideTokenChannel({
        via: "token",
        scopes: ["mcp:write", channelScope(A)],
        request: byPhone({ metadata: { call_id: "x" } }),
      }),
    ).toEqual({ kind: "pinned", channelSessionId: A });
  });
});

describe("conversationChannelAllowed", () => {
  it("allows only a channel inside the pin", () => {
    expect(conversationChannelAllowed([A], A.toUpperCase())).toBe(true);
    expect(conversationChannelAllowed([A], B)).toBe(false);
    expect(conversationChannelAllowed([A], null)).toBe(false);
    expect(conversationChannelAllowed([A], undefined)).toBe(false);
  });
});

describe("checkScopeShape / normalizeScopes (token creation)", () => {
  it("accepts scopes without channel and a pinned send-only token", () => {
    expect(checkScopeShape(["mcp:read"])).toBeNull();
    expect(checkScopeShape(sendOnly(A))).toBeNull();
  });

  it("refuses a malformed channel scope", () => {
    expect(checkScopeShape([SCOPE_WHATSAPP_SEND, "channel:abc"])).toEqual({
      problem: "malformed_channel",
      scopes: ["channel:abc"],
    });
  });

  it("refuses whatsapp:send without a channel", () => {
    expect(checkScopeShape([SCOPE_WHATSAPP_SEND])).toEqual({ problem: "send_without_channel" });
  });

  it("refuses whatsapp:send next to any scope that is not channel:", () => {
    // mcp:read would read the CRM through /api/mcp; mcp:write would send through any number by
    // the MCP tools, where the pin does not apply. The send-only token must stay send-only.
    for (const extra of ["mcp:read", "mcp:write", "role:admin", "messages:on_behalf", "contacts:read"]) {
      expect(checkScopeShape([...sendOnly(A), extra])).toEqual({
        problem: "send_with_other_scopes",
        scopes: [extra],
      });
    }
    // Refused before the channel question: the combination is wrong whatever the pin.
    expect(checkScopeShape([SCOPE_WHATSAPP_SEND, "mcp:read"])).toEqual({
      problem: "send_with_other_scopes",
      scopes: ["mcp:read"],
    });
  });

  it("a channel scope without whatsapp:send is only checked for shape", () => {
    expect(checkScopeShape(["mcp:write", channelScope(A)])).toBeNull();
  });

  it("normalizes channel scopes to lowercase without repeats and keeps the rest in order", () => {
    expect(
      normalizeScopes([
        SCOPE_WHATSAPP_SEND,
        `channel:${A.toUpperCase()}`,
        "role:manager",
        `channel:${A}`,
      ]),
    ).toEqual([SCOPE_WHATSAPP_SEND, `channel:${A}`, "role:manager"]);
  });
});

describe("channelReachesPhone (which channel a send-only token may be pinned to)", () => {
  it("accepts the providers that dial a number", () => {
    expect(PROVIDERS_DE_TELEFONE.length).toBeGreaterThan(0);
    for (const provider of PROVIDERS_DE_TELEFONE) {
      expect(channelReachesPhone(provider)).toBe(true);
    }
  });

  it("refuses channels without a phone, voice, unknown and missing providers", () => {
    const withoutPhone = PROVIDERS_DE_MENSAGEM.filter(
      (p) => !(PROVIDERS_DE_TELEFONE as readonly string[]).includes(p),
    );
    // Telegram, the site chat and the social networks: guard against an empty list.
    expect(withoutPhone.length).toBeGreaterThanOrEqual(3);
    for (const provider of [...withoutPhone, CHANNEL_PROVIDER_WACALLS, "novo", "", null, undefined]) {
      expect(channelReachesPhone(provider)).toBe(false);
    }
  });
});
