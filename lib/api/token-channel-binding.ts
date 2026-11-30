/**
 * Berseba: a server token pinned to WhatsApp numbers, and the send-only scope `whatsapp:send`.
 *
 * The need: another company's system (a gym SaaS) sends WhatsApp messages for ONE client through
 * ONE number, with a token that can do nothing else. No table and no migration: the pin lives in
 * `api_tokens.scopes` like every other token attribute (`lib/mcp/auth.ts` header).
 *
 *   `whatsapp:send`    -> may call `POST /api/v1/messages` and nothing else. Every other bearer
 *                         route asks for `mcp:*`, `contacts:*`, `config:*`… and refuses it.
 *   `channel:<uuid>`   -> a `channel_sessions.id` of the token's organization. When a token
 *                         carries any of these, `POST /api/v1/messages` sends ONLY through one of
 *                         them. Checked against the organization when the token is created
 *                         (`app/api/v1/settings/api-tokens/route.ts`) and again when the message
 *                         goes out (`openSharedContactConversation` reads the session with
 *                         `organization_id`).
 *
 * Rules on `POST /api/v1/messages` (only for bearer tokens; the browser session has no scopes and
 * is never restricted here):
 *
 *   - `whatsapp:send` without any `channel:` scope is refused: a send-only token is always pinned.
 *   - a SEND-ONLY token (`whatsapp:send` without `mcp:write`) sends text by phone number only:
 *     `phone_number`, `body`, `type: "text"`, `dispatch_mode: "operational"` and
 *     `channel_session_id`. Anything else (conversation, on-behalf-of, institutional, media,
 *     templates, metadata, reply) is refused, before any effect.
 *   - with channel scopes, `channel_session_id` in the body must be one of them; when it is
 *     absent and there is exactly one, that one is used. Several and none chosen is a 422 that
 *     names the field. The refusal for a channel outside the pin does not say whether the id
 *     exists in this or another organization.
 *   - an `mcp:write` token with channel scopes and a `conversation_id` is checked by the route
 *     against the conversation's channel (`conversation` decision below).
 *
 * The decision is a pure function so every branch is tested without a database.
 */

import { PROVIDERS_DE_TELEFONE } from "@/lib/channels/capabilities";

/** The send-only scope. Offered on the API Tokens screen as "Enviar WhatsApp por integração". */
export const SCOPE_WHATSAPP_SEND = "whatsapp:send";
/** Prefix of the scopes that pin a token to channel sessions. */
export const CHANNEL_SCOPE_PREFIX = "channel:";

const SCOPE_MCP_WRITE = "mcp:write";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The scope that pins a token to one channel session (ids are stored lowercase). */
export function channelScope(channelSessionId: string): string {
  return `${CHANNEL_SCOPE_PREFIX}${channelSessionId.trim().toLowerCase()}`;
}

export interface ChannelPin {
  /** The token carries at least one `channel:` scope, valid or not. */
  pinned: boolean;
  /** The valid channel session ids of those scopes, lowercase, without repeats. */
  channelIds: string[];
  /** `channel:` scopes whose value is not a uuid (refused when the token is created). */
  malformed: string[];
}

/**
 * Reads the pin from the scopes. A malformed `channel:` scope still PINS the token (fail closed):
 * a token that someone meant to pin never becomes a free token because of a typo.
 */
export function readChannelPin(scopes: readonly string[] | undefined): ChannelPin {
  const channelIds: string[] = [];
  const malformed: string[] = [];
  let pinned = false;
  for (const scope of scopes ?? []) {
    if (!scope.startsWith(CHANNEL_SCOPE_PREFIX)) continue;
    pinned = true;
    const id = scope.slice(CHANNEL_SCOPE_PREFIX.length).trim().toLowerCase();
    if (!UUID.test(id)) malformed.push(scope);
    else if (!channelIds.includes(id)) channelIds.push(id);
  }
  return { pinned, channelIds, malformed };
}

/** `whatsapp:send` without `mcp:write`: the token that may only send text by phone number. */
export function isSendOnlyToken(scopes: readonly string[] | undefined): boolean {
  const list = scopes ?? [];
  return list.includes(SCOPE_WHATSAPP_SEND) && !list.includes(SCOPE_MCP_WRITE);
}

/** Body fields a send-only token may use, and the only value accepted where the value matters. */
function allowedForSendOnly(field: string, value: unknown): boolean {
  if (field === "phone_number" || field === "body" || field === "channel_session_id") return true;
  if (field === "type") return value === "text";
  if (field === "dispatch_mode") return value === "operational";
  return false;
}

export type ChannelDecision =
  /** Nothing to enforce: browser session, or a token without channel scopes. */
  | { kind: "unrestricted" }
  /** Phone path of a pinned token: open the conversation on THIS channel session. */
  | { kind: "pinned"; channelSessionId: string }
  /** `conversation_id` path of a pinned `mcp:write` token: the conversation's channel must be one of these. */
  | { kind: "conversation"; allowedChannelIds: string[] }
  | {
      kind: "refused";
      status: 403 | 422;
      code:
        | "channel_binding_required"
        | "channel_not_allowed"
        | "send_only_field_not_allowed"
        | "validation_error";
      message: string;
      details?: Record<string, unknown>;
    };

export interface ChannelDecisionInput {
  via: "session" | "token";
  scopes: readonly string[] | undefined;
  /** The validated body of `POST /api/v1/messages` (`sendMessagePorTelefoneSchema`). */
  request: Readonly<Record<string, unknown>>;
}

export function decideTokenChannel({
  via,
  scopes,
  request,
}: ChannelDecisionInput): ChannelDecision {
  if (via !== "token") return { kind: "unrestricted" };

  const pin = readChannelPin(scopes);
  if ((scopes ?? []).includes(SCOPE_WHATSAPP_SEND) && !pin.pinned) {
    return {
      kind: "refused",
      status: 403,
      code: "channel_binding_required",
      message:
        "Token com whatsapp:send precisa estar ligado a um número (escopo channel:<id>). Gere outro token escolhendo o número.",
    };
  }

  if (isSendOnlyToken(scopes)) {
    const refusedFields = Object.entries(request)
      .filter(([field, value]) => value !== undefined && !allowedForSendOnly(field, value))
      .map(([field]) => field)
      .sort();
    if (refusedFields.length > 0) {
      return {
        kind: "refused",
        status: 403,
        code: "send_only_field_not_allowed",
        message:
          "Este token só envia texto por phone_number. Campos não permitidos: " +
          refusedFields.join(", ") +
          ".",
        details: { campos: refusedFields },
      };
    }
  }

  if (!pin.pinned) return { kind: "unrestricted" };

  const requested =
    typeof request.channel_session_id === "string"
      ? request.channel_session_id.trim().toLowerCase()
      : null;
  if (requested !== null && !pin.channelIds.includes(requested)) {
    return {
      kind: "refused",
      status: 403,
      code: "channel_not_allowed",
      message: "Este token não pode enviar por este canal.",
      details: { campo: "channel_session_id" },
    };
  }

  if (typeof request.conversation_id === "string") {
    return { kind: "conversation", allowedChannelIds: pin.channelIds };
  }

  if (requested !== null) return { kind: "pinned", channelSessionId: requested };
  const [only, ...others] = pin.channelIds;
  if (only === undefined) {
    // Only malformed channel scopes: pinned to nothing, so nothing goes out.
    return {
      kind: "refused",
      status: 403,
      code: "channel_not_allowed",
      message: "Este token não pode enviar por este canal.",
    };
  }
  if (others.length > 0) {
    return {
      kind: "refused",
      status: 422,
      code: "validation_error",
      message: "Este token está ligado a mais de um número: informe channel_session_id.",
      details: { campo: "channel_session_id" },
    };
  }
  return { kind: "pinned", channelSessionId: only };
}

/** The conversation's channel is inside the pin. Ids compare in lowercase, like the scopes. */
export function conversationChannelAllowed(
  allowedChannelIds: readonly string[],
  conversationChannelId: string | null | undefined,
): boolean {
  return (
    typeof conversationChannelId === "string" &&
    allowedChannelIds.includes(conversationChannelId.trim().toLowerCase())
  );
}

export type ScopeShapeProblem =
  | { problem: "malformed_channel"; scopes: string[] }
  | { problem: "send_without_channel" }
  | { problem: "send_with_other_scopes"; scopes: string[] };

/**
 * What the token creation route refuses before touching the database: a `channel:` scope that is
 * not a uuid, `whatsapp:send` without any channel, and `whatsapp:send` next to any scope that is
 * not `channel:`. The last one is what makes "send-only" true: `whatsapp:send` + `mcp:read` would
 * read the whole CRM through `/api/mcp`, and `whatsapp:send` + `mcp:write` would send through any
 * number by the MCP tools, `open-with-contact` and the media route, where the pin does not apply.
 * Whether each channel belongs to the organization is the route's question (it needs the database).
 */
export function checkScopeShape(scopes: readonly string[]): ScopeShapeProblem | null {
  const pin = readChannelPin(scopes);
  if (pin.malformed.length > 0) return { problem: "malformed_channel", scopes: pin.malformed };
  if (!scopes.includes(SCOPE_WHATSAPP_SEND)) return null;
  const others = scopes.filter(
    (s) => s !== SCOPE_WHATSAPP_SEND && !s.startsWith(CHANNEL_SCOPE_PREFIX),
  );
  if (others.length > 0) return { problem: "send_with_other_scopes", scopes: others };
  if (pin.channelIds.length === 0) return { problem: "send_without_channel" };
  return null;
}

/**
 * The channel reaches a phone number (`PROVIDERS_DE_TELEFONE`: the WhatsApp connections that
 * dial a number). Telegram, the site chat and Instagram/Facebook carry messages
 * but cannot dial a number, so a token pinned to one of them could never deliver. Unknown or
 * missing provider answers `false` (fail closed: the pin is refused, nothing is sent).
 */
export function channelReachesPhone(provider: string | null | undefined): boolean {
  return (PROVIDERS_DE_TELEFONE as readonly string[]).includes(provider ?? "");
}

/**
 * The scopes as they are stored: `channel:` values lowercased and repeats removed, everything
 * else untouched and in the same order (the order of `role:` scopes does not matter since
 * `scopesRole` takes the highest, but nothing here reorders it anyway).
 */
export function normalizeScopes(scopes: readonly string[]): string[] {
  const out: string[] = [];
  for (const scope of scopes) {
    const value = scope.startsWith(CHANNEL_SCOPE_PREFIX)
      ? channelScope(scope.slice(CHANNEL_SCOPE_PREFIX.length))
      : scope;
    if (!out.includes(value)) out.push(value);
  }
  return out;
}
