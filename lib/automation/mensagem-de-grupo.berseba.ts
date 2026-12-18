/**
 * Berseba: the `message.group_received` automation trigger — a message someone wrote in a group
 * that is enabled under Conexões › Grupos.
 *
 * ─── The contact of a group event is the GROUP, so the engine never sees it ─────
 *
 * `fn_emit_message_event` emits the group message with the group's placeholder contact
 * (`kind = 'whatsapp_group'`) and the group conversation. Handed to the engine as is, `add_tag`
 * would tag the group, `create_or_move_lead` would open a card for the group, and a send action
 * would write to the whole group. So the engine reads the message row here and REPLACES the event:
 *
 *   - `contact_id` becomes the SENDER's contact (`metadata.group_sender`), resolved by lid or phone
 *     (both spellings of the ninth digit, extra phones included) — never the group;
 *   - `conversation_id` becomes `null` (the group conversation stays in `group_conversation_id`),
 *     so no action acts on the group conversation;
 *   - the text (`body_preview`, whole message up to 1000 characters), the group (`group_chat_id`,
 *     `group_subject`), the sender (`sender_name`, `sender_phone`, `sender_lid`) and the offer the
 *     message replies to (`reply_to_body`) are exposed to conditions and templates.
 *
 * A sender who is not a contact yet becomes one only after a rule's conditions matched
 * (`garantirContatoDoRemetente`), so group chatter does not fill the contact list. A sender known
 * only by `@lid` with no phone on file gets no contact: the engine logs it and the actions that
 * need a contact skip themselves (`no_contact`, `no_lead_or_contact`, `no_target`).
 *
 * ─── Nothing talks to the customer from this trigger ──────────────────────────
 *
 * Phase 1 is manual: a rule on this trigger may tag, move the card, create a task, notify the team
 * or call a webhook (`ACOES_DO_GATILHO_DE_GRUPO`). Every action that writes to the customer is
 * refused when the rule is saved and skipped by the engine. The private message is the assisted
 * draft of `lib/grupos/pedido-no-privado.berseba.ts`, approved by a person.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { phoneLookupVariants } from "@/lib/channels/phone-variants";
import type { EventRow } from "@/lib/event-log/dispatcher";
import { lerRemetenteDeGrupo, type RemetenteDeGrupo } from "@/lib/messaging/remetente-de-grupo";

export const GROUP_MESSAGE_TRIGGER = "message.group_received";

/** The actions a rule on the group trigger may have: none of them writes to the customer. */
export const ACOES_DO_GATILHO_DE_GRUPO: ReadonlySet<string> = new Set([
  "add_tag",
  "remove_tag",
  "create_or_move_lead",
  "create_task",
  "apply_task_plan",
  "notify_team",
  "assign_owner",
  "set_lead_date_field",
  "call_webhook",
]);

export const MENSAGEM_DA_ACAO_FORA_DO_GRUPO =
  "O gatilho “mensagem num grupo” não envia nada ao cliente: use etiqueta, mover o card, tarefa, avisar a equipe ou webhook. A mensagem no privado sai como sugestão para alguém aprovar.";

/** The actions of a rule that this trigger refuses (empty = the rule is fine). */
export function acoesForaDoGatilhoDeGrupo(
  triggerEvent: string | undefined,
  actions: readonly { type: string }[] | undefined,
): string[] {
  if (triggerEvent !== GROUP_MESSAGE_TRIGGER) return [];
  return (actions ?? []).map((a) => a.type).filter((t) => !ACOES_DO_GATILHO_DE_GRUPO.has(t));
}

/** Text a rule reads: the whole message, capped (the event's own preview stops at 280). */
const TEXT_MAX = 1000;

export type GroupMessageSkip =
  "message_not_found" | "not_inbound" | "group_not_enabled" | "no_sender";

export type GroupMessage =
  | {
      ok: true;
      event: Record<string, unknown>;
      contactId: string | null;
      remetente: RemetenteDeGrupo;
    }
  | { ok: false; reason: GroupMessageSkip };

interface MessageRow {
  id: string;
  conversation_id: string | null;
  channel_session_id: string | null;
  body: string | null;
  type: string | null;
  direction: string | null;
  metadata: Record<string, unknown> | null;
  sent_at: string | null;
}

function texto(metadata: Record<string, unknown> | null, chave: string): string | null {
  const v = metadata?.[chave];
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

/**
 * The sender's EXISTING person contact, or `null`. Never creates. Every read filters the
 * organization (service role) and skips merged rows and group placeholders.
 */
export async function contatoExistenteDoRemetente(
  admin: SupabaseClient,
  org: string,
  r: RemetenteDeGrupo,
): Promise<string | null> {
  const ler = async (coluna: "wa_lid" | "phone_number", valores: string[]) => {
    if (!valores.length) return null;
    const { data } = await admin
      .from("contacts")
      .select("id")
      .eq("organization_id", org)
      .in(coluna, valores)
      .is("is_merged_into", null)
      .neq("kind", "whatsapp_group")
      .limit(1)
      .maybeSingle();
    return (data as { id: string } | null)?.id ?? null;
  };
  const porLid = r.lid ? await ler("wa_lid", [r.lid]) : null;
  if (porLid) return porLid;
  if (r.phone) {
    const variantes = phoneLookupVariants(r.phone);
    const porTelefone = await ler("phone_number", variantes);
    if (porTelefone) return porTelefone;
    const { data } = await admin
      .from("contact_phones")
      .select("contact_id")
      .eq("organization_id", org)
      .in("phone_number", variantes)
      .limit(1)
      .maybeSingle();
    return (data as { contact_id: string } | null)?.contact_id ?? null;
  }
  if (r.lid) {
    const { data } = await admin
      .from("contact_phones")
      .select("contact_id")
      .eq("organization_id", org)
      .eq("wa_lid", r.lid)
      .limit(1)
      .maybeSingle();
    return (data as { contact_id: string } | null)?.contact_id ?? null;
  }
  return null;
}

/** The phone of a contact that has this lid, or `null`. */
async function telefoneDoLid(
  admin: SupabaseClient,
  org: string,
  lid: string,
): Promise<string | null> {
  const { data } = await admin
    .from("contacts")
    .select("phone_number")
    .eq("organization_id", org)
    .eq("wa_lid", lid)
    .is("is_merged_into", null)
    .not("phone_number", "is", null)
    .limit(1)
    .maybeSingle();
  return (data as { phone_number: string | null } | null)?.phone_number ?? null;
}

/** The event's group message, read from its row, as the `event` the rules evaluate. */
export async function readGroupMessage(
  admin: SupabaseClient,
  row: EventRow,
): Promise<GroupMessage> {
  const org = row.organization_id;
  const messageId =
    typeof row.payload.message_id === "string" ? row.payload.message_id : (row.entity_id ?? null);
  if (!messageId) return { ok: false, reason: "message_not_found" };
  const { data } = await admin
    .from("messages")
    .select("id, conversation_id, channel_session_id, body, type, direction, metadata, sent_at")
    .eq("organization_id", org)
    .eq("id", messageId)
    .maybeSingle();
  const m = data as MessageRow | null;
  if (!m || !m.conversation_id) return { ok: false, reason: "message_not_found" };
  if (m.direction !== "inbound") return { ok: false, reason: "not_inbound" };

  const { data: grupo } = await admin
    .from("channel_session_groups")
    .select("group_chat_id, subject")
    .eq("organization_id", org)
    .eq("conversation_id", m.conversation_id)
    .eq("enabled", true)
    .limit(1)
    .maybeSingle();
  if (!grupo) return { ok: false, reason: "group_not_enabled" };
  const g = grupo as { group_chat_id: string; subject: string | null };

  const remetente = lerRemetenteDeGrupo(m.metadata);
  if (!remetente) return { ok: false, reason: "no_sender" };
  const telefone =
    remetente.phone ?? (remetente.lid ? await telefoneDoLid(admin, org, remetente.lid) : null);
  const resolvido = { ...remetente, phone: telefone };
  const contactId = await contatoExistenteDoRemetente(admin, org, resolvido);

  return {
    ok: true,
    contactId,
    remetente: resolvido,
    event: {
      ...row.payload,
      event_type: GROUP_MESSAGE_TRIGGER,
      message_id: m.id,
      body_preview: (m.body ?? "").slice(0, TEXT_MAX),
      type: m.type,
      // The sender, never the group (see the header).
      contact_id: contactId,
      conversation_id: null,
      group_conversation_id: m.conversation_id,
      group_chat_id: g.group_chat_id,
      group_subject: g.subject,
      sender_name: resolvido.name,
      sender_phone: resolvido.phone,
      sender_lid: resolvido.lid,
      reply_to_body: texto(m.metadata, "reply_to_body"),
      sent_at: m.sent_at,
    },
  };
}

/**
 * After a rule matched: the sender's contact, created with the 1:1 ingest's identity RPC when
 * there is a phone. `null` when there is no phone (an `@lid`-only sender) or the RPC failed.
 */
export async function garantirContatoDoRemetente(
  admin: SupabaseClient,
  org: string,
  r: RemetenteDeGrupo,
): Promise<string | null> {
  if (!r.phone) return null;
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
  if (error) return null;
  return (data as string | null) ?? null;
}
