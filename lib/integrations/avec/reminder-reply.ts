/**
 * A plain "yes" to the day-before reminder is confirmed even when a person owns the conversation
 * (salon Mayara Morales, Berseba).
 *
 * The avec API sends the day-before reminder ("… Posso confirmar sua presença? …") through the CRM
 * as a system message. When the client answers it, Maya calls `avec_confirm` and replies
 * "Confirmado, [nome]!". But a conversation a person owns (`assignee_kind = 'user'`) or that is
 * silenced after a handoff (`bot_silenced_until`) never reaches the agent: the eligibility gate
 * vetoes it (`conversa_de_humano` / `conversa_silenciada`) and the booking stayed Agendado in avec.
 * Measured 30/11–10/12: 13 such replies, 5 that nobody answered either.
 *
 * Every handoff by the agent also sets `contacts.force_human`, and the gate looks at it first: the
 * veto of a handed-off conversation is `force_human`, not the two above. Until 15/12 this step left
 * it out and so never ran for the most common case. `force_human` alone means "the team has this
 * conversation"; the marks that mean "never automate this contact" are others, and the gate does not
 * get to them once `force_human` is set, so the step reads them itself (`contactReserved`).
 *
 * This step does only that confirmation, with no model, and never anything else in that
 * conversation:
 *
 *   - only for those three vetoes, and never for a contact marked always-human (`ai_opt_out`),
 *     blocked, personal or internal, nor one handed off as a possible opt-out, whatever the veto;
 *   - only when the last outbound message is the reminder and everything the client wrote since is a
 *     plain confirmation (`isPlainConfirmation`: a closed vocabulary, no question, nothing else);
 *   - it confirms the reminder's day in avec, replies one line, and leaves a note for the owner;
 *     the owner, the silence and the status of the conversation stay as they were;
 *   - anything it cannot settle (no booking that day, avec failing) becomes a note for the owner and
 *     no reply, so the person answers.
 *
 * Why not the "IA com dono" mode or the automation engine: the mode lifts only the owner veto (not
 * the handoff silence) and lets the agent answer everything in the conversation; an automation
 * rule cannot read avec. The rule is pure (`decideReminderReply`); the effects go through ports.
 */
import type pg from "pg";

import { logger } from "@/lib/logger";
import { OrgNaoOperanteError } from "@/lib/organizacao/operante";
import { createAdminClient } from "@/lib/supabase/admin";

import {
  AvecApiError,
  confirmAppointment,
  listAppointments,
  type AvecAppointment,
} from "./client";
import { avecConfigFor, type AvecConfig } from "./config";

/**
 * The gate vetoes this step may act under: a person owns the conversation, it is silenced, or the
 * agent handed it off (`force_human`).
 */
export const OWNER_VETOES: ReadonlySet<string> = new Set([
  "conversa_de_humano",
  "conversa_silenciada",
  "force_human",
]);

/** The question that marks the reminder (avec-api `reminder_text`). */
export const REMINDER_MARK = "Posso confirmar sua presença";

/** A reminder older than this is not answered here: the reply is about something else by then. */
export const REMINDER_MAX_AGE_MS = 30 * 60 * 60 * 1000;

/** At most this many client messages between the reminder and the confirmation. */
const MAX_REPLIES = 3;

const TIME_ZONE = "America/Sao_Paulo";

export interface ConversationMessage {
  id: string;
  direction: "inbound" | "outbound" | string;
  sentVia: string | null;
  type: string;
  body: string | null;
  createdAt: Date;
}

export interface ReminderFacts {
  /** The client's name as the reminder greeted her ("Oi, Elisa!"). */
  name: string | null;
  /** The booking day, `YYYY-MM-DD`. */
  date: string;
}

// ─── Plain confirmation ──────────────────────────────────────────────────────

/** Words that say yes. At least one must be there. */
const YES = new Set([
  "sim", "s", "pode", "podes", "ok", "okay", "certo", "certinho", "combinado", "claro",
  "beleza", "blz", "perfeito", "iso", "positivo", "estarei", "irei", "vou", "confirmar",
  "confirma", "confirmo", "confirmado", "confirmada", "confirmadisimo", "confirmadisima",
  "confirmamos", "confirme", "fechado",
]);

/** Courtesy that may come with the yes. Anything outside both lists keeps the reply with a person. */
const COURTESY = new Set([
  "bom", "boa", "dia", "tarde", "noite", "oi", "ola", "obrigada", "obrigado", "brigada",
  "brigado", "obg", "grata", "grato", "por", "favor", "pf", "pfv", "pfvr", "com", "certeza",
  "la", "ai", "aqui", "minha", "presenca", "a", "o", "e", "de", "eu", "ta", "esta", "tudo",
  "otimo", "otima", "show", "top", "maya", "querida", "amada", "amiga", "tb", "tambem",
  "mesmo", "entao", "estou", "ja", "uhum", "aham", "oie", "bem", "ate", "amanha", "gentileza",
  "muito",
]);

/** Emoji that say yes on their own. */
const YES_EMOJI = /👍|✅|👌/u;

function normalize(text: string): string[] {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[^a-z\s]/g, " ")
    // "simm", "Pooooodeeee", "okk": repeated letters are emphasis.
    .replace(/([a-z])\1+/g, "$1")
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * Is this text a plain "yes, confirm"? A closed vocabulary on purpose: "Pode confirmar sim eu e
 * minha filha", "Sim, mas queria mudar a hora" or any question stays with a person.
 */
export function isPlainConfirmation(text: string): boolean {
  const raw = text.trim();
  if (raw.length === 0 || raw.length > 80 || raw.includes("?")) return false;
  const words = normalize(raw);
  if (words.length === 0) return YES_EMOJI.test(raw);
  if (!words.every((w) => YES.has(w) || COURTESY.has(w))) return false;
  return words.some((w) => YES.has(w)) || YES_EMOJI.test(raw);
}

// ─── The reminder ────────────────────────────────────────────────────────────

function dayInSaoPaulo(at: Date): { year: number; month: number; iso: string } {
  const iso = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(at);
  return { year: Number(iso.slice(0, 4)), month: Number(iso.slice(5, 7)), iso };
}

/** Reads the name and the booking day out of a reminder; `null` when it is not one. */
export function readReminder(body: string | null, sentAt: Date): ReminderFacts | null {
  if (!body || !body.includes(REMINDER_MARK)) return null;
  const date = /\((\d{2})\/(\d{2})\)/.exec(body);
  if (!date) return null;
  const day = Number(date[1]);
  const month = Number(date[2]);
  if (day < 1 || day > 31 || month < 1 || month > 12) return null;
  const sent = dayInSaoPaulo(sentAt);
  // A reminder sent on 31/12 for 01/01 is for next year.
  const year = month < sent.month ? sent.year + 1 : sent.year;
  const name = /^Oi, ([^!]{1,40})!/.exec(body.trim())?.[1]?.trim() || null;
  return {
    name,
    date: `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
  };
}

// ─── The rule ────────────────────────────────────────────────────────────────

export type ReminderReplyDecision =
  | { confirm: true; reminder: ConversationMessage; facts: ReminderFacts }
  | {
      confirm: false;
      reason:
        | "not_an_owner_veto"
        | "not_after_reminder"
        | "reminder_too_old"
        | "day_passed"
        | "not_plain_confirmation";
    };

/**
 * The decision. `history` is the conversation, newest first, starting at the inbound message that
 * woke the drain. Reactions and stickers are ignored: they neither confirm nor stand in the way.
 */
export function decideReminderReply(input: {
  veto: string;
  history: readonly ConversationMessage[];
  now: Date;
}): ReminderReplyDecision {
  if (!OWNER_VETOES.has(input.veto)) return { confirm: false, reason: "not_an_owner_veto" };
  const replies: ConversationMessage[] = [];
  let reminder: ConversationMessage | null = null;
  for (const m of input.history) {
    if (m.type === "reaction" || m.type === "sticker") continue;
    if (m.direction === "inbound") {
      replies.push(m);
      if (replies.length > MAX_REPLIES) return { confirm: false, reason: "not_after_reminder" };
      continue;
    }
    // The first outbound message going back must be the reminder, sent by the system: a person or
    // the agent writing in between means the client may be answering them.
    if (m.sentVia === "system" && m.body?.includes(REMINDER_MARK)) reminder = m;
    break;
  }
  if (!reminder || replies.length === 0) return { confirm: false, reason: "not_after_reminder" };
  const facts = readReminder(reminder.body, reminder.createdAt);
  if (!facts) return { confirm: false, reason: "not_after_reminder" };
  if (input.now.getTime() - reminder.createdAt.getTime() > REMINDER_MAX_AGE_MS) {
    return { confirm: false, reason: "reminder_too_old" };
  }
  if (facts.date < dayInSaoPaulo(input.now).iso) return { confirm: false, reason: "day_passed" };
  // Oldest first, as she wrote them; a photo, audio or sticker is not a plain yes.
  const texts = replies.map((m) => (m.type === "text" ? (m.body ?? "") : null)).reverse();
  if (texts.some((t) => t === null) || !isPlainConfirmation(texts.join(" "))) {
    return { confirm: false, reason: "not_plain_confirmation" };
  }
  return { confirm: true, reminder, facts };
}

// ─── Text the client and the owner read (Portuguese) ─────────────────────────

/** "08:00" → "8h", "13:30" → "13h30". */
export function hourBr(time: string): string {
  const [h = "0", m = "00"] = time.split(":");
  return `${Number(h)}h${m === "00" ? "" : m}`;
}

function dayWord(date: string, now: Date): string {
  const today = dayInSaoPaulo(now).iso;
  const tomorrow = dayInSaoPaulo(new Date(now.getTime() + 24 * 60 * 60 * 1000)).iso;
  if (date === today) return "hoje";
  if (date === tomorrow) return "amanhã";
  return `no dia ${date.slice(8, 10)}/${date.slice(5, 7)}`;
}

export function replyText(name: string | null, date: string, first: AvecAppointment, now: Date): string {
  const who = name ? `Confirmado, ${name}!` : "Confirmado!";
  return `${who} Te esperamos ${dayWord(date, now)} às ${hourBr(first.start_time)} ✨`;
}

function describe(a: AvecAppointment): string {
  return `${hourBr(a.start_time)} ${a.service ?? "serviço"}${a.professional ? ` com ${a.professional}` : ""}`;
}

function dateBr(date: string): string {
  return `${date.slice(8, 10)}/${date.slice(5, 7)}`;
}

// ─── The effects ─────────────────────────────────────────────────────────────

export interface ReminderReplyPorts {
  /** The conversation, newest first, from the inbound message that woke the drain (a few rows). */
  history(): Promise<ConversationMessage[]>;
  /**
   * Is this contact out of any automation (always-human, blocked, personal or internal), or handed
   * off because she may have asked to stop the messages?
   */
  contactReserved(): Promise<boolean>;
  /** The contact's phone in E.164, or `null`. */
  phone(): Promise<string | null>;
  /** Did this step already answer this reminder (a retry, or a second message of the same burst)? */
  alreadyAnswered(reminderId: string): Promise<boolean>;
  appointments(config: AvecConfig, phone: string, date: string): Promise<AvecAppointment[]>;
  confirm(
    config: AvecConfig,
    p: { appointmentId: string; phone: string; idempotencyKey: string },
  ): Promise<AvecAppointment[]>;
  reply(text: string, reminderId: string): Promise<void>;
  note(text: string): Promise<void>;
}

export type ReminderReplyOutcome =
  | "skipped"
  | "already_answered"
  | "confirmed"
  | "no_booking"
  | "org_stopped"
  | "failed";

const CONFIRMED = /confirmad/i;

const isConfirmed = (a: AvecAppointment) =>
  a.status_name ? CONFIRMED.test(a.status_name) : a.status === "1.5";

/** Reminders being answered in this process: two messages of one burst must not reply twice. */
const inFlight = new Set<string>();

export async function answerReminderReply(
  input: { organizationId: string; veto: string; now: Date },
  config: AvecConfig,
  ports: ReminderReplyPorts,
): Promise<ReminderReplyOutcome> {
  if (!OWNER_VETOES.has(input.veto)) return "skipped";
  const decision = decideReminderReply({
    veto: input.veto,
    history: await ports.history(),
    now: input.now,
  });
  if (!decision.confirm) return "skipped";
  if (await ports.contactReserved()) return "skipped";
  const { reminder, facts } = decision;
  if (inFlight.has(reminder.id)) return "already_answered";
  inFlight.add(reminder.id);
  try {
    if (await ports.alreadyAnswered(reminder.id)) return "already_answered";
    const phone = await ports.phone();
    if (!phone) {
      await ports.note(
        `A cliente respondeu que confirma o horário de ${dateBr(facts.date)}, mas não achei o telefone ` +
          "dela para confirmar no avec. Confira e confirme por lá.",
      );
      return "no_booking";
    }
    const day = (await ports.appointments(config, phone, facts.date)).filter(
      (a) => a.date === facts.date,
    );
    if (day.length === 0) {
      await ports.note(
        `A cliente respondeu que confirma o horário de ${dateBr(facts.date)}, mas não achei o ` +
          "agendamento dela no avec nesse dia. Confira e responda a ela.",
      );
      return "no_booking";
    }
    const confirmed = day.every(isConfirmed)
      ? day
      : await ports.confirm(config, {
          appointmentId: day[0]!.id,
          phone,
          idempotencyKey: `avec:lembrete:${reminder.id}:confirm`,
        });
    const shown = (confirmed.length ? confirmed : day).slice().sort((a, b) =>
      a.start_time.localeCompare(b.start_time),
    );
    await ports.reply(replyText(facts.name, facts.date, shown[0]!, input.now), reminder.id);
    await ports.note(
      `Confirmação automática: a cliente respondeu ao lembrete da véspera e confirmei no avec ` +
        `${dateBr(facts.date)}: ${shown.map(describe).join("; ")}. A conversa continua com você.`,
    );
    return "confirmed";
  } catch (err) {
    // The organization was stopped (suspended, redacted, archived) mid-way: the send path refuses
    // with a terminal 403. Nothing more is written to it, no note, and nothing is retried; the
    // drain already drops every event of a stopped organization before this step runs.
    if (err instanceof OrgNaoOperanteError) return "org_stopped";
    logger.warn("avec reminder reply: confirmation failed", {
      organization_id: input.organizationId,
      reminder_id: reminder.id,
      code: err instanceof AvecApiError ? err.code : "internal_error",
    });
    try {
      await ports.note(
        `A cliente respondeu que confirma o horário de ${dateBr(facts.date)}, mas a confirmação no ` +
          "avec falhou. Confirme por lá e responda a ela.",
      );
    } catch {
      // The log above is the trace left.
    }
    return "failed";
  } finally {
    inFlight.delete(reminder.id);
  }
}

// ─── Wiring (worker) ─────────────────────────────────────────────────────────

/** `conversations.last_handoff_reason` when the client may have asked to stop the messages. */
const SUSPECTED_OPT_OUT = "suspected_optout";

/** See `ReminderReplyPorts.contactReserved`. A handoff alone is not a reservation. */
export async function isContactReserved(
  pool: pg.Pool,
  org: string,
  input: { contactId: string; conversationId: string },
): Promise<boolean> {
  // The same reading that stops the agent's own sends.
  const { readStopFlags } = await import("@/lib/agent-engine/guardrails/before-send");
  const { stopped, motivo } = await readStopFlags(pool, org, input.contactId);
  if (stopped && motivo !== "atendimento_com_humano") return true;
  const { rows } = await pool.query<{ reason: string | null }>(
    `select last_handoff_reason as reason from conversations
      where organization_id = $1 and id = $2`,
    [org, input.conversationId],
  );
  return rows[0]?.reason === SUSPECTED_OPT_OUT;
}

/** The metadata key on the reply, so a retry of the same event does not answer twice. */
export const REPLY_METADATA_KEY = "avec_reminder_reply_to";

/** Author of the note in the conversation. */
const NOTE_AUTHOR = "Maya (confirmação automática)";

/**
 * Called by the drain right where it drops a turn for a gate veto. Never throws and never makes the
 * drain wait: an organization without avec returns at once, and the rest runs in the background.
 */
export function onOwnerVeto(
  pool: pg.Pool,
  input: {
    organizationId: string;
    conversationId: string;
    contactId: string;
    inboundMessageId: string;
    veto: string;
  },
): void {
  if (!OWNER_VETOES.has(input.veto)) return;
  const config = avecConfigFor(input.organizationId);
  if (!config) return;
  void (async () => {
    const { sendMessageHandler } = await import("@/app/api/v1/messages/_handler");
    const admin = createAdminClient();
    const org = input.organizationId;
    const ports: ReminderReplyPorts = {
      async history() {
        const { rows } = await pool.query<{
          id: string;
          direction: string;
          sent_via: string | null;
          type: string;
          body: string | null;
          created_at: Date;
        }>(
          `select m.id, m.direction, m.sent_via, m.type, m.body, m.created_at
             from messages m
            where m.organization_id = $1 and m.conversation_id = $2
              and m.created_at <= (select created_at from messages
                                    where organization_id = $1 and id = $3)
            order by m.created_at desc, m.id desc
            limit 12`,
          [org, input.conversationId, input.inboundMessageId],
        );
        return rows.map((r) => ({
          id: r.id,
          direction: r.direction,
          sentVia: r.sent_via,
          type: r.type,
          body: r.body,
          createdAt: new Date(r.created_at),
        }));
      },
      contactReserved: () => isContactReserved(pool, org, input),
      async phone() {
        const { rows } = await pool.query<{ phone_number: string | null }>(
          `select phone_number from contacts where organization_id = $1 and id = $2`,
          [org, input.contactId],
        );
        const digits = rows[0]?.phone_number?.replace(/\D/g, "") ?? "";
        return digits.length >= 10 ? `+${digits}` : null;
      },
      async alreadyAnswered(reminderId) {
        const { rows } = await pool.query<{ found: boolean }>(
          `select exists(
             select 1 from messages
              where organization_id = $1 and conversation_id = $2 and direction = 'outbound'
                and metadata->>'${REPLY_METADATA_KEY}' = $3) as found`,
          [org, input.conversationId, reminderId],
        );
        return rows[0]?.found === true;
      },
      appointments: (cfg, phone, date) => listAppointments(cfg, { phone, from: date, to: date }),
      confirm: (cfg, p) => confirmAppointment(cfg, p),
      async reply(text, reminderId) {
        await sendMessageHandler(
          admin,
          {
            organization_id: org,
            actor: { type: "webhook_source", id: "avec_lembrete" },
            requestId: `avec-lembrete:${reminderId}`,
          },
          {
            conversation_id: input.conversationId,
            type: "text",
            body: text,
            metadata: { [REPLY_METADATA_KEY]: reminderId },
          },
        );
      },
      async note(text) {
        const { error } = await admin.from("conversation_notes").insert({
          organization_id: org,
          conversation_id: input.conversationId,
          body: text,
          created_by_name: NOTE_AUTHOR,
        });
        if (error) throw new Error(`avec reminder reply: note failed: ${error.message}`);
      },
    };
    const outcome = await answerReminderReply(
      { organizationId: org, veto: input.veto, now: new Date() },
      config,
      ports,
    );
    if (outcome !== "skipped") {
      logger.info("avec reminder reply in an owned conversation", {
        organization_id: org,
        conversation_id: input.conversationId,
        veto: input.veto,
        outcome,
      });
    }
  })().catch((err: unknown) => {
    logger.warn("avec reminder reply: step failed", {
      organization_id: input.organizationId,
      conversation_id: input.conversationId,
      error: (err instanceof Error ? err.message : String(err)).slice(0, 160),
    });
  });
}
