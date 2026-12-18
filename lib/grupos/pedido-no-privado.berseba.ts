/**
 * Berseba: "eu quero" in a group opens the private conversation with a suggested reply.
 *
 * A store posts offers in a WhatsApp group that is enabled under Conexões › Grupos. When a member
 * answers "eu quero" (usually as a reply to the offer), the CRM opens (or reuses) the 1:1
 * conversation with that member on the same number and leaves a SUGGESTED reply that quotes the
 * offer. Nothing is sent on its own: the suggestion is an assisted-mode draft (`ai_reply_drafts`),
 * the same row the "Sugerir resposta" button writes, and only a person's approval in the review
 * panel sends it, through the normal send gate (contact guards, channel window, pacing).
 *
 * Phase 1 is manual on purpose: there is no stock lookup and no knowledge base yet, so the body is
 * written by a rule (`textoDaSugestao`), not by a model turn.
 *
 * ## Where it runs
 *
 * The group ingest never runs post-entry effects; the database emits `message.group_received`
 * for a group conversation (migration 0482), and this module is a consumer of that event
 * (`./pedido-no-privado.handler.ts`), next to the push. No trigger does HTTP.
 *
 * ## Configuration (no migration)
 *
 * `organizations.settings.group_order_intake`, read through `configDoPedido` (the only reader):
 *
 *   { "enabled": true,
 *     "keywords": ["eu quero"],                 // optional, default ["eu quero"]
 *     "group_chat_ids": ["1203...@g.us"],       // optional allowlist; absent = every enabled group
 *     "reply_template": "Oi, {nome}! ..." }     // optional; placeholders {nome} {oferta} {grupo}
 *
 * Absent, malformed or `enabled` not literally `true` = off. Off is the default for every
 * organization. There was no free migration number in our 9NNN range (BERSEBA.md, rule 8), so the
 * switch lives in the organization settings, like `automated_outbound_patterns`.
 *
 * ## The sender's phone
 *
 * `messages.metadata.group_sender` may carry only the `@lid` (no phone). The rule then looks for a
 * contact that already has that lid AND a phone. Without a phone it logs and creates nothing: a
 * conversation opened on an opaque id is a conversation the team cannot recognise.
 */
import { randomUUID } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";
import type pg from "pg";
import { z } from "zod";

import { loadConversationAgentConfig } from "@/lib/agent-engine/agent/agent-config";
import { parseServiceBoundary } from "@/lib/atendimento/fronteira";
import {
  readCurrentServiceBoundary,
  withServiceBoundary,
} from "@/lib/atendimento/fronteira-server";
import { canonicalPhoneBR } from "@/lib/channels/phone-variants";
import { logger } from "@/lib/logger";
import { lerRemetenteDeGrupo } from "@/lib/messaging/remetente-de-grupo";

/** Draft states that are over: a new request may start a new draft. */
const DRAFT_DONE: ReadonlySet<string> = new Set(["sent", "dismissed", "stale"]);

/** Consumer key in `event_log.consumed_by`. */
export const GROUP_ORDER_INTAKE_KEY = "group-order-intake.v1";

export const DEFAULT_KEYWORDS = ["eu quero"] as const;

/** How much of the offer goes into the suggestion. */
export const OFFER_MAX_CHARS = 500;

export const DEFAULT_TEMPLATE =
  "Oi{, nome}! Tudo bem? 😊\n" +
  "Vi que você quis esta oferta lá no grupo:\n\n" +
  "{oferta}\n\n" +
  "Já vou separar pra você! Me confirma a quantidade (e a cor ou o tamanho, se tiver)? Assim que você confirmar, eu te mando o Pix.";

/** Same template when there is no offer to quote. */
export const DEFAULT_TEMPLATE_WITHOUT_OFFER =
  "Oi{, nome}! Tudo bem? 😊\n" +
  'Vi o seu "eu quero" lá no grupo!\n\n' +
  "Me conta qual produto você quer e a quantidade (e a cor ou o tamanho, se tiver)? Assim que você confirmar, eu te mando o Pix.";

const configSchema = z.object({
  enabled: z.literal(true),
  keywords: z.array(z.string().trim().min(2).max(60)).min(1).max(20).optional(),
  group_chat_ids: z
    .array(z.string().regex(/^[\d-]+@g\.us$/))
    .max(200)
    .optional(),
  reply_template: z.string().trim().min(1).max(2000).optional(),
});

export interface ConfigDoPedido {
  keywords: string[];
  groupChatIds: ReadonlySet<string> | null;
  template: string | null;
}

/** The one reader of `settings.group_order_intake`. Anything off-shape is "off". */
export function configDoPedido(settings: unknown): ConfigDoPedido | null {
  const bruto = (settings as { group_order_intake?: unknown } | null)?.group_order_intake;
  const parsed = configSchema.safeParse(bruto);
  if (!parsed.success) return null;
  const keywords = (parsed.data.keywords ?? [...DEFAULT_KEYWORDS])
    .map(normalizar)
    .filter((k) => k.length >= 2);
  if (keywords.length === 0) return null;
  return {
    keywords,
    groupChatIds: parsed.data.group_chat_ids ? new Set(parsed.data.group_chat_ids) : null,
    template: parsed.data.reply_template ?? null,
  };
}

/** Lowercase, no accents, punctuation and emoji as spaces, single spaces. */
export function normalizar(texto: string): string {
  return texto
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/**
 * Does the text say one of the keywords, as whole words? "Eu quero!!", "eu QUERO 2" and
 * "Éu quero 🙋‍♀️" match; "euquero" and "quero" alone do not.
 */
export function casaPalavraChave(
  texto: string | null | undefined,
  keywords: readonly string[],
): boolean {
  if (!texto) return false;
  const corpo = ` ${normalizar(texto)} `;
  return keywords.some((k) => k.length > 0 && corpo.includes(` ${k} `));
}

/** First name for the greeting: the first word of the WhatsApp name, letters only. */
export function primeiroNome(nome: string | null | undefined): string | null {
  const primeiro = (nome ?? "").trim().split(/\s+/u)[0] ?? "";
  const limpo = primeiro.replace(/[^\p{L}'-]/gu, "");
  if (limpo.length < 2 || limpo.length > 30) return null;
  return limpo.charAt(0).toUpperCase() + limpo.slice(1);
}

function cortarOferta(oferta: string): string {
  const t = oferta.trim();
  return t.length > OFFER_MAX_CHARS ? `${t.slice(0, OFFER_MAX_CHARS - 1).trimEnd()}…` : t;
}

/**
 * The suggested reply. `{, nome}` becomes ", Maria" or nothing; `{nome}` becomes the name or
 * nothing; `{oferta}` the quoted offer; `{grupo}` the group's name.
 */
export function textoDaSugestao(e: {
  nome: string | null;
  oferta: string | null;
  grupo: string | null;
  template: string | null;
}): string {
  const oferta = e.oferta?.trim() ? cortarOferta(e.oferta) : null;
  const base = e.template ?? (oferta ? DEFAULT_TEMPLATE : DEFAULT_TEMPLATE_WITHOUT_OFFER);
  const nome = primeiroNome(e.nome);
  return base
    .replaceAll("{, nome}", nome ? `, ${nome}` : "")
    .replaceAll("{nome}", nome ?? "")
    .replaceAll("{oferta}", oferta ? `“${oferta}”` : "")
    .replaceAll("{grupo}", e.grupo?.trim() ?? "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// ── The flow ─────────────────────────────────────────────────────────────────

export interface MensagemDoGrupo {
  body: string | null;
  direction: string;
  metadata: unknown;
  sentAt: string;
  channelSessionId: string | null;
}

export type ResultadoDaSugestao =
  | { status: "criada"; draftId: string }
  | { status: "ja_existe"; draftId: string }
  | { status: "desatualizada"; draftId: string }
  | { status: "sem_agente" }
  /** Blocked or anonymized contact, agent changed, service moved on: no draft, no retry. */
  | { status: "indisponivel"; motivo: string };

/**
 * Everything the flow reads and writes. There is no send method here, on purpose: this module
 * cannot send a message to anyone (`tests/unit/pedido-no-privado-nao-envia.berseba.test.ts`).
 */
export interface PortaDoPedido {
  configDaOrganizacao(org: string): Promise<ConfigDoPedido | null>;
  /** The ENABLED group behind a group conversation, or `null`. */
  grupoDaConversa(
    org: string,
    conversationId: string,
  ): Promise<{ groupChatId: string; subject: string | null } | null>;
  mensagem(org: string, messageId: string): Promise<MensagemDoGrupo | null>;
  /** Body of the quoted message in this group conversation, by the provider's id. */
  textoDaCitada(org: string, conversationId: string, externalId: string): Promise<string | null>;
  /** Text of the last message the business posted in the group before `antesDe`. */
  ultimaPostagemDoGrupo(
    org: string,
    conversationId: string,
    antesDe: string,
  ): Promise<string | null>;
  /** Phone of a contact that has this lid, or `null`. */
  telefoneDoLid(org: string, lid: string): Promise<string | null>;
  contatoDoRemetente(
    org: string,
    r: { phone: string; lid: string | null; name: string | null },
  ): Promise<string | null>;
  conversaPrivada(org: string, contactId: string, channelSessionId: string): Promise<string | null>;
  gravarSugestao(
    org: string,
    conversationId: string,
    channelSessionId: string,
    corpo: string,
  ): Promise<ResultadoDaSugestao>;
  avisarEquipe(
    org: string,
    conversationId: string,
    e: { nome: string | null; grupo: string | null },
  ): Promise<void>;
}

export type DesfechoDoPedido =
  | "desligado"
  | "sem_palavra"
  | "grupo_fora"
  | "sem_mensagem"
  | "nao_recebida"
  | "sem_remetente"
  | "remetente_sem_telefone"
  | "sem_contato"
  | "sem_conversa"
  | "sem_agente"
  | "sugestao_existente"
  | "sugestao_desatualizada"
  | "sugestao_indisponivel"
  | "sugestao_criada";

export interface EventoDoGrupo {
  organizationId: string;
  messageId: string | null;
  conversationId: string | null;
  channelSessionId: string | null;
  bodyPreview: string | null;
}

export interface ResultadoDoPedido {
  desfecho: DesfechoDoPedido;
  conversationId?: string;
  draftId?: string;
}

function textoDe(metadata: unknown, chave: string): string | null {
  if (!metadata || typeof metadata !== "object") return null;
  const v = (metadata as Record<string, unknown>)[chave];
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

/** The offer the person answered: the quoted text, the quoted row, or the business's last post. */
async function ofertaRespondida(
  porta: PortaDoPedido,
  org: string,
  conversationId: string,
  m: MensagemDoGrupo,
): Promise<string | null> {
  const citada = textoDe(m.metadata, "reply_to_body");
  if (citada) return citada;
  const citadaId = textoDe(m.metadata, "reply_to_external_id");
  if (citadaId) {
    const daLinha = await porta.textoDaCitada(org, conversationId, citadaId);
    if (daLinha) return daLinha;
  }
  return porta.ultimaPostagemDoGrupo(org, conversationId, m.sentAt);
}

export async function processarPedidoDoGrupo(
  porta: PortaDoPedido,
  ev: EventoDoGrupo,
): Promise<ResultadoDoPedido> {
  const org = ev.organizationId;
  const config = await porta.configDaOrganizacao(org);
  if (!config) return { desfecho: "desligado" };
  // Cheap exit before any other read: the event carries the first 280 characters.
  if (!casaPalavraChave(ev.bodyPreview, config.keywords)) return { desfecho: "sem_palavra" };
  if (!ev.messageId || !ev.conversationId) return { desfecho: "sem_mensagem" };

  const grupo = await porta.grupoDaConversa(org, ev.conversationId);
  if (!grupo || (config.groupChatIds && !config.groupChatIds.has(grupo.groupChatId))) {
    return { desfecho: "grupo_fora" };
  }

  const m = await porta.mensagem(org, ev.messageId);
  if (!m) return { desfecho: "sem_mensagem" };
  if (m.direction !== "inbound") return { desfecho: "nao_recebida" };
  if (!casaPalavraChave(m.body, config.keywords)) return { desfecho: "sem_palavra" };
  const channelSessionId = m.channelSessionId ?? ev.channelSessionId;
  if (!channelSessionId) return { desfecho: "sem_mensagem" };

  const remetente = lerRemetenteDeGrupo(m.metadata);
  if (!remetente) return { desfecho: "sem_remetente" };
  const telefone =
    remetente.phone ?? (remetente.lid ? await porta.telefoneDoLid(org, remetente.lid) : null);
  if (!telefone) {
    logger.warn("[group-order-intake] sender has no phone; no private conversation opened", {
      organization_id: org,
      message_id: ev.messageId,
      has_lid: remetente.lid !== null,
    });
    return { desfecho: "remetente_sem_telefone" };
  }

  const contactId = await porta.contatoDoRemetente(org, {
    phone: canonicalPhoneBR(telefone),
    lid: remetente.lid,
    name: remetente.name,
  });
  if (!contactId) return { desfecho: "sem_contato" };
  const conversationId = await porta.conversaPrivada(org, contactId, channelSessionId);
  if (!conversationId) return { desfecho: "sem_conversa" };

  const oferta = await ofertaRespondida(porta, org, ev.conversationId, m);
  const corpo = textoDaSugestao({
    nome: remetente.name,
    oferta,
    grupo: grupo.subject,
    template: config.template,
  });
  const r = await porta.gravarSugestao(org, conversationId, channelSessionId, corpo);
  if (r.status === "sem_agente") {
    logger.warn(
      "[group-order-intake] no published agent on this number; conversation opened without a suggestion",
      {
        organization_id: org,
        conversation_id: conversationId,
      },
    );
    return { desfecho: "sem_agente", conversationId };
  }
  if (r.status === "indisponivel") {
    logger.info("[group-order-intake] no suggestion for this conversation", {
      organization_id: org,
      conversation_id: conversationId,
      reason: r.motivo,
    });
    return { desfecho: "sugestao_indisponivel", conversationId };
  }
  if (r.status === "ja_existe")
    return { desfecho: "sugestao_existente", conversationId, draftId: r.draftId };
  if (r.status === "desatualizada")
    return { desfecho: "sugestao_desatualizada", conversationId, draftId: r.draftId };
  await porta.avisarEquipe(org, conversationId, { nome: remetente.name, grupo: grupo.subject });
  return { desfecho: "sugestao_criada", conversationId, draftId: r.draftId };
}

// ── Real port ────────────────────────────────────────────────────────────────

/** Bare provider id: the last `_`-separated part that looks like a WhatsApp message id. */
export function idNuDaCitada(externalId: string): string | null {
  const partes = externalId.split("_").filter((p) => p.length >= 16 && !p.includes("@"));
  return partes.at(-1) ?? null;
}

/**
 * `admin` is service role: every query filters `organization_id`. `pool` is the agent-engine pool
 * the assisted draft needs (`fn_reply_begin` runs under the service boundary, as in
 * `generateReplyDraft`).
 */
export function criarPortaDoPedido(
  admin: SupabaseClient,
  pool: () => pg.Pool,
  avisar: PortaDoPedido["avisarEquipe"],
): PortaDoPedido {
  return {
    async configDaOrganizacao(org) {
      const { data, error } = await admin
        .from("organizations")
        .select("settings")
        .eq("id", org)
        .maybeSingle();
      if (error) {
        logger.warn("[group-order-intake] settings not read; rule off for this event", {
          organization_id: org,
          detail: error.message,
        });
        return null;
      }
      return configDoPedido((data as { settings?: unknown } | null)?.settings);
    },

    async grupoDaConversa(org, conversationId) {
      const { data, error } = await admin
        .from("channel_session_groups")
        .select("group_chat_id, subject")
        .eq("organization_id", org)
        .eq("conversation_id", conversationId)
        .eq("enabled", true)
        .limit(1)
        .maybeSingle();
      if (error || !data) return null;
      const r = data as { group_chat_id: string; subject: string | null };
      return { groupChatId: r.group_chat_id, subject: r.subject };
    },

    async mensagem(org, messageId) {
      const { data, error } = await admin
        .from("messages")
        .select("body, direction, metadata, sent_at, channel_session_id")
        .eq("organization_id", org)
        .eq("id", messageId)
        .maybeSingle();
      if (error || !data) return null;
      const r = data as {
        body: string | null;
        direction: string;
        metadata: unknown;
        sent_at: string;
        channel_session_id: string | null;
      };
      return {
        body: r.body,
        direction: r.direction,
        metadata: r.metadata,
        sentAt: r.sent_at,
        channelSessionId: r.channel_session_id,
      };
    },

    async textoDaCitada(org, conversationId, externalId) {
      const bare = idNuDaCitada(externalId);
      if (!bare) return null;
      // Group ids carry the participant after the bare id, so match the bare id anywhere.
      const { data } = await admin
        .from("messages")
        .select("body")
        .eq("organization_id", org)
        .eq("conversation_id", conversationId)
        .like("external_id", `%${bare}%`)
        .limit(1)
        .maybeSingle();
      const body = (data as { body: string | null } | null)?.body;
      return body?.trim() ? body : null;
    },

    async ultimaPostagemDoGrupo(org, conversationId, antesDe) {
      const { data } = await admin
        .from("messages")
        .select("body")
        .eq("organization_id", org)
        .eq("conversation_id", conversationId)
        .eq("direction", "outbound")
        .not("body", "is", null)
        .lte("sent_at", antesDe)
        .order("sent_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      const body = (data as { body: string | null } | null)?.body;
      return body?.trim() ? body : null;
    },

    async telefoneDoLid(org, lid) {
      const { data } = await admin
        .from("contacts")
        .select("phone_number")
        .eq("organization_id", org)
        .eq("wa_lid", lid)
        .is("is_merged_into", null)
        .not("phone_number", "is", null)
        .limit(1)
        .maybeSingle();
      const daFicha = (data as { phone_number: string | null } | null)?.phone_number;
      if (daFicha) return daFicha;
      const { data: extra } = await admin
        .from("contact_phones")
        .select("phone_number")
        .eq("organization_id", org)
        .eq("wa_lid", lid)
        .limit(1)
        .maybeSingle();
      return (extra as { phone_number: string | null } | null)?.phone_number ?? null;
    },

    async contatoDoRemetente(org, r) {
      // The same identity RPC the 1:1 ingest uses: finds the contact by lid, phone (both spellings
      // of the ninth digit) or extra phone, and creates it only when there is none.
      const { data, error } = await admin.rpc(
        "fn_upsert_wa_contact" as never,
        {
          p_org: org,
          p_kind: "phone",
          p_phone: r.phone,
          p_lid: r.lid,
          p_chat_id: `${r.phone.replace(/\D/g, "")}@c.us`,
          p_notify: r.name,
        } as never,
      );
      if (error) {
        logger.warn("[group-order-intake] contact not resolved", {
          organization_id: org,
          detail: error.message,
        });
        return null;
      }
      return (data as string | null) ?? null;
    },

    async conversaPrivada(org, contactId, channelSessionId) {
      const { data, error } = await admin.rpc(
        "fn_upsert_wa_conversation" as never,
        {
          p_org: org,
          p_contact: contactId,
          p_session: channelSessionId,
        } as never,
      );
      if (error) {
        logger.warn("[group-order-intake] private conversation not opened", {
          organization_id: org,
          detail: error.message,
        });
        return null;
      }
      return (data as string | null) ?? null;
    },

    async gravarSugestao(org, conversationId, channelSessionId, corpo) {
      try {
        return await gravarRascunho(pool(), org, conversationId, channelSessionId, corpo);
      } catch (error) {
        const motivo = motivoConhecido(error);
        if (motivo) return { status: "indisponivel", motivo };
        throw error;
      }
    },

    avisarEquipe: avisar,
  };
}

/** The refusals of `fn_reply_begin` and of the service boundary that are an answer, not a fault. */
const MOTIVOS_CONHECIDOS = [
  "reply_context_unavailable",
  "reply_agent_stale",
  "service_boundary_stale",
] as const;

export function motivoConhecido(error: unknown): string | null {
  const msg =
    error instanceof Error
      ? error.message
      : String((error as { message?: unknown })?.message ?? "");
  return MOTIVOS_CONHECIDOS.find((m) => msg.includes(m)) ?? null;
}

async function gravarRascunho(
  db: pg.Pool,
  org: string,
  conversationId: string,
  channelSessionId: string,
  corpo: string,
): Promise<ResultadoDaSugestao> {
  const agent = await loadConversationAgentConfig(db, org, conversationId, channelSessionId);
  if (!agent) return { status: "sem_agente" };
  const observed = await readCurrentServiceBoundary(db, org, conversationId);
  const boundary = parseServiceBoundary(observed);
  return withServiceBoundary(db, boundary, async () => {
    const begin = async (token: string) => {
      // Same begin as `generateReplyDraft`: one draft per (conversation, agent, context
      // revision), so a second "eu quero" before anyone acts reuses the pending one.
      const { rows } = await db.query<{ id: string; status: string; generation_token: string }>(
        "select id, status, generation_token from fn_reply_begin($1,$2,$3,$4,$5)",
        [org, conversationId, agent.agentId, agent.versionId, token],
      );
      if (!rows[0]) throw new Error("reply_begin_empty");
      return rows[0];
    };
    let token = randomUUID();
    let draft = await begin(token);
    // A suggestion of this same context already went out (or was discarded): a new "eu quero"
    // is a new request from the customer, the same thing an inbound message is to
    // `fn_reply_inbound_revision`, so the context moves on and a fresh draft is born. A
    // pending or in-flight suggestion is never replaced: a person may be editing it.
    if (draft.generation_token !== token && DRAFT_DONE.has(draft.status)) {
      await db.query(
        "update conversations set reply_context_revision = reply_context_revision + 1 where organization_id = $1 and id = $2 and is_group = false",
        [org, conversationId],
      );
      token = randomUUID();
      draft = await begin(token);
    }
    if (draft.generation_token !== token || draft.status !== "generating") {
      return { status: "ja_existe", draftId: draft.id } as const;
    }
    try {
      const { rows: fim } = await db.query<{ status: string }>(
        `update ai_reply_drafts
                set status = case when not fn_reply_context_current($1, id) then 'stale' else 'pending' end,
                    original_body = $4, edited_body = $4, updated_at = now()
              where organization_id = $1 and id = $2 and generation_token = $3 and status = 'generating'
            returning status`,
        [org, draft.id, token, corpo],
      );
      return fim[0]?.status === "pending"
        ? ({ status: "criada", draftId: draft.id } as const)
        : ({ status: "desatualizada", draftId: draft.id } as const);
    } catch (error) {
      // Same cleanup as `generateReplyDraft`: never leave a draft stuck in `generating`.
      await db.query(
        "update ai_reply_drafts set status='failed', error_code='generation_failed', updated_at=now() where organization_id=$1 and id=$2 and generation_token=$3 and status='generating'",
        [org, draft.id, token],
      );
      throw error;
    }
  });
}
