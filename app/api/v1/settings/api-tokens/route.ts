import { permanentAccessError, requireSupportWrite } from "@/lib/impersonate/support";
/**
 * GET  /api/v1/settings/api-tokens — list tokens for the active org (no plaintext).
 * POST /api/v1/settings/api-tokens — create token. Plaintext returned UMA VEZ.
 *
 * Token format: `dsk_<8-hex-prefix>_<32-byte-random-base64url>`.
 * Stored as: prefix + sha256(plaintext) bytea — no reversible storage.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { ApiError } from "@/lib/api/types";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { ESCOPO_SO_MCP, PREFIXO_DE_INTEGRACAO } from "@/lib/mcp/auth";
import { createApiTokenSchema, validateRequest } from "@/lib/schemas";
import {
  SCOPE_WHATSAPP_SEND,
  channelReachesPhone,
  checkScopeShape,
  normalizeScopes,
  readChannelPin,
} from "@/lib/api/token-channel-binding";
import { ARCHIVED_AT, queryTolerantToMissingArchived } from "@/lib/channels/archived";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

const SELECT_COLS =
  "id, name, prefix, scopes, last_used_at, expires_at, revoked_at, created_at, extension_installation_id, module_slug";

export async function GET(_req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "api_tokens" });
  if (!authz.ok) return authz.response;
  const { org: activeOrg } = authz;

  const supabase = await createClient();
  const tokens: Array<Record<string, unknown>> = [];
  const tamanhoDaFatia = 1000;
  for (let inicio = 0; ;) {
    const { data, error } = await supabase
      .from("api_tokens")
      .select(SELECT_COLS)
      .eq("organization_id", activeOrg.orgId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: true })
      .range(inicio, inicio + tamanhoDaFatia - 1);
    if (error) return fail("internal_error", error.message, 500, { requestId });
    const fatia = data ?? [];
    tokens.push(...fatia);
    if (fatia.length === 0) break;
    inicio += fatia.length;
  }
  return ok(tokens, { requestId });
}

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "api_tokens" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const { user: authUser, org: activeOrg } = authz;
  // O token sobrevive ao acompanhamento: quem cria é administrador direto da empresa.
  const acessoPermanente = permanentAccessError(authUser.support);
  if (acessoPermanente) return fail("forbidden", acessoPermanente, 403, { requestId });

  let input;
  try {
    input = await validateRequest(createApiTokenSchema, req);
  } catch (err) {
    if (err instanceof ApiError) {
      return fail(err.code, err.message, err.status, {
        details: err.details as Record<string, unknown> | undefined,
        requestId,
      });
    }
    throw err;
  }

  // `actor:module:…` é a identidade de um token de MÓDULO (spec 33, F2): só o banco o emite, na ativação.
  // Um token de pessoa com esse escopo se passaria por módulo no audit.
  if (input.scopes.some((s) => s.startsWith("actor:module:"))) {
    return fail(
      "validation_failed",
      t("O escopo actor:module é reservado aos módulos conectados."),
      422,
      { requestId },
    );
  }

  // `integration:…` é a marca da chave de integração, emitida só no provisionamento (`lib/tenants/api-key.ts`).
  if (input.scopes.some((s) => s.startsWith(PREFIXO_DE_INTEGRACAO))) {
    return fail(
      "validation_failed",
      t("O escopo integration é reservado às chaves de integração."),
      422,
      { requestId },
    );
  }

  // `aud:mcp` é a marca da conexão por autorização: só o banco a emite, na troca do código do OAuth do MCP.
  if (input.scopes.includes(ESCOPO_SO_MCP)) {
    return fail(
      "validation_failed",
      t("O escopo aud:mcp é reservado às conexões por autorização."),
      422,
      { requestId },
    );
  }

  // Berseba: `channel:<id>` pins the token to numbers of THIS organization, and `whatsapp:send`
  // (send-only) must be pinned and travel alone (`lib/api/token-channel-binding.ts`). Scopes
  // without `channel:` and without `whatsapp:send` are stored exactly as before.
  const supabase = await createClient();
  let scopes = input.scopes;
  const pin = readChannelPin(scopes);
  const shape = checkScopeShape(scopes);
  if (shape) {
    return fail(
      "validation_failed",
      shape.problem === "send_without_channel"
        ? t("Escolha o número que vai enviar: o escopo whatsapp:send precisa estar ligado a um canal.")
        : shape.problem === "send_with_other_scopes"
          ? t("O escopo whatsapp:send não pode ser combinado com outros escopos. Crie um token só para o envio.")
          : t("Escopo de canal inválido: use channel:<id do canal>."),
      422,
      { requestId, details: { campo: "scopes" } },
    );
  }
  if (pin.pinned) {
    // RLS of the session client AND the explicit organization filter: a channel of another
    // organization is never found, and the answer does not say whether it exists elsewhere.
    // An archived channel is gone for the product (`lib/channels/archived.ts`), so it is not
    // found either.
    const base = () =>
      supabase
        .from("channel_sessions")
        .select("id, provider")
        .eq("organization_id", activeOrg.orgId)
        .in("id", pin.channelIds);
    const { data: canais, error: erroDosCanais } = await queryTolerantToMissingArchived(
      () => base().is(ARCHIVED_AT, null),
      () => base(),
    );
    if (erroDosCanais) return fail("internal_error", erroDosCanais.message, 500, { requestId });
    const encontrados = new Map(
      ((canais ?? []) as { id: string; provider: string | null }[]).map((c) => [
        c.id.toLowerCase(),
        c.provider,
      ]),
    );
    if (pin.channelIds.some((id) => !encontrados.has(id))) {
      return fail("validation_failed", t("Canal não encontrado nesta organização."), 422, {
        requestId,
        details: { campo: "scopes" },
      });
    }
    // The send-only token sends by phone number: Telegram, the site chat and Instagram/Facebook
    // cannot dial one, so a pin to them would never deliver. The channel is of this organization,
    // so naming the reason reveals nothing.
    if (
      scopes.includes(SCOPE_WHATSAPP_SEND) &&
      pin.channelIds.some((id) => !channelReachesPhone(encontrados.get(id)))
    ) {
      return fail(
        "validation_failed",
        t("Este canal não envia por número de telefone. Escolha um número de WhatsApp."),
        422,
        { requestId, details: { campo: "scopes" } },
      );
    }
    scopes = normalizeScopes(scopes);
  }

  const prefix = `dsk_${randomBytes(4).toString("hex")}`;
  const secret = randomBytes(32).toString("base64url");
  const plaintext = `${prefix}_${secret}`;
  const tokenHash = createHash("sha256").update(plaintext).digest();

  const expiresAt = input.expires_in_days
    ? new Date(Date.now() + input.expires_in_days * 24 * 60 * 60 * 1000).toISOString()
    : null;

  // `api_tokens` é escrita só pelo servidor (migration 9794). Organização e autoria vêm da
  // sessão conferida acima, nunca do corpo.
  const { data: created, error: insErr } = await createAdminClient()
    .from("api_tokens")
    .insert({
      organization_id: activeOrg.orgId,
      created_by: authUser.id,
      name: input.name,
      prefix,
      // bytea: pass as `\x<hex>` literal so PostgREST encodes correctly.
      token_hash: `\\x${tokenHash.toString("hex")}`,
      scopes,
      expires_at: expiresAt,
    })
    .select(SELECT_COLS)
    .single();

  if (insErr) {
    // O teto de tokens ATIVOS por organização é do BANCO (migration 0415): quem
    // conta é o gatilho `trg_teto_de_tokens_ativos`, e a mensagem — com o limite
    // e o caminho para liberar espaço (revogar um token) — vem de lá, porque é
    // ele quem sabe o número. Sem este ramo a pessoa veria "internal_error" no
    // lugar da instrução que o erro já traz, e o toast da tela propagaria o 500.
    if (insErr.code === "PT409") {
      return fail("api_token_teto_atingido", insErr.message, 409, { requestId });
    }
    return fail("internal_error", insErr.message, 500, { requestId });
  }

  await audit({
    action: "token.created",
    actorUserId: authUser.id,
    organizationId: activeOrg.orgId,
    resourceType: "api_token",
    resourceId: created.id,
    requestId,
    metadata: { name: input.name, prefix, scopes, expires_at: expiresAt },
  });

  return ok(
    {
      ...created,
      plaintext,
      _warning: t("Salve este token agora — ele não será mostrado novamente."),
    },
    { status: 201, requestId },
  );
}
