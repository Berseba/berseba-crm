import { beforeAll, describe, expect, it, vi } from "vitest";

import { OrgNaoOperanteError } from "@/lib/organizacao/operante";

import type { AvecAppointment } from "./client";
import type { AvecConfig } from "./config";
import {
  answerReminderReply,
  decideReminderReply,
  isContactReserved,
  isPlainConfirmation,
  onOwnerVeto,
  readReminder,
  type ConversationMessage as Message,
  type ReminderReplyPorts as Ports,
} from "./reminder-reply";

// No avec install config: `onOwnerVeto` must stay a no-op.
vi.mock("@/lib/env", () => ({ env: {} }));

const ORG = "e054ee97-00a7-42fd-9701-279afc04a74c";
const CONFIG: AvecConfig = { baseUrl: "http://avec", apiKey: "k", orgIds: new Set([ORG]) };

// 11/12 10:00 in São Paulo: the reminder for Saturday 12/12.
const SENT = new Date("2026-12-11T13:00:09Z");
const NOW = new Date("2026-12-11T13:26:27Z");
const REMINDER_BODY =
  "Oi, Gabriele! ✨ Aqui é a Maya, do Mayara Morales. Seu horário é amanhã, sábado (12/12), às 7h. " +
  "Posso confirmar sua presença? Se precisar remarcar ou cancelar, é só me falar por aqui 😊";

let seq = 0;
function msg(p: Partial<Message> & Pick<Message, "direction">): Message {
  seq += 1;
  return {
    id: `m${seq}`,
    sentVia: p.direction === "inbound" ? null : "system",
    type: "text",
    body: null,
    createdAt: NOW,
    ...p,
  };
}
const reminder = (p: Partial<Message> = {}) =>
  msg({ direction: "outbound", sentVia: "system", body: REMINDER_BODY, createdAt: SENT, ...p });
const client = (body: string, p: Partial<Message> = {}) => msg({ direction: "inbound", body, ...p });

/** History newest first, as the drain reads it. */
const decide = (history: Message[], veto = "conversa_de_humano", now = NOW) =>
  decideReminderReply({ veto, history, now });

describe("isPlainConfirmation — the replies measured 30/11–10/12", () => {
  it.each([
    "Pode confirmar sim",
    "Pooooodeeee",
    "Sim",
    "Confirmado",
    "Sim pode confirmar",
    "Pode confirmar",
    "Pode sim",
    "Bom dia, simm",
    "Pode confirmar por favor",
    "Sim, pode confirmar",
    "Ok, obrigada!",
    "Estarei lá 😊",
    "👍",
    "confirmadíssimo",
    "Bom dia! Tudo bem!\nPode sim.. Até amanhã…",
    "Confirme, por favor",
    "Bom dia! Por gentileza está confirmado!!\nObrigada!",
    "Confirmado 🥰 Muito obrigada",
    "Oiii\n\nPode confirmar sim\n\nObrigada",
  ])("confirms %j", (text) => expect(isPlainConfirmation(text)).toBe(true));

  it.each([
    "Pode confirmar sim eu e minha filha",
    "Teria que ser após as 17:30 ou às 11:30/12;00",
    "Eu vou precisar desmarcar",
    "Oii",
    "Bom dia",
    "Sim, mas queria mudar o horário",
    "Não vou conseguir",
    "Pode confirmar? Que horas mesmo",
    "Sim, pode confirmar. Aproveitando, quanto está a escova",
    "Não confirmar",
    "Cancela por favor obrigada",
    "Pode, mas vou chegar 10min atrasada.",
    "Confirmado..cabelo Isabela",
    "Oii\nAmanhã 14:00 marcado \nObrigada",
    "3",
    "",
  ])("leaves %j to a person", (text) => expect(isPlainConfirmation(text)).toBe(false));
});

describe("readReminder", () => {
  it("reads the greeted name and the booking day", () => {
    expect(readReminder(REMINDER_BODY, SENT)).toEqual({ name: "Gabriele", date: "2026-12-12" });
  });

  it("puts a reminder sent on 31/12 for 01/01 in the next year", () => {
    const body = REMINDER_BODY.replace("(12/12)", "(01/01)");
    expect(readReminder(body, new Date("2026-12-31T13:00:00Z"))?.date).toBe("2027-01-01");
  });

  it("is null for any other message", () => {
    expect(readReminder("Oi, Elisa! Tudo bem? Passando para lembrar…", SENT)).toBeNull();
    expect(readReminder(null, SENT)).toBeNull();
  });
});

describe("decideReminderReply — the gate decision for an owned conversation", () => {
  it("a plain confirmation right after the reminder passes: owned, silenced or handed off", () => {
    for (const veto of ["conversa_de_humano", "conversa_silenciada", "force_human"]) {
      const d = decide([client("Pode sim"), reminder()], veto);
      expect(d).toMatchObject({ confirm: true, facts: { name: "Gabriele", date: "2026-12-12" } });
    }
  });

  it("a burst of courtesy and yes passes; a reaction neither helps nor blocks", () => {
    const history = [
      client("pode confirmar"),
      msg({ direction: "inbound", type: "reaction" }),
      client("Bom dia"),
      reminder(),
    ];
    expect(decide(history).confirm).toBe(true);
  });

  it("any other text stays with the person", () => {
    expect(decide([client("Eu vou precisar desmarcar"), reminder()])).toEqual({
      confirm: false,
      reason: "not_plain_confirmation",
    });
    expect(decide([client("Pode sim"), client("mas tenho uma dúvida"), reminder()]).confirm).toBe(false);
    expect(decide([client("", { type: "audio" }), reminder()]).confirm).toBe(false);
  });

  it("without the reminder right before, it stays with the person", () => {
    expect(decide([client("Pode sim")])).toEqual({ confirm: false, reason: "not_after_reminder" });
    // The owner wrote after the reminder: she may be answering the owner.
    const owner = msg({ direction: "outbound", sentVia: "user", body: "Oi! Posso ajudar?" });
    expect(decide([client("Pode sim"), owner, reminder()]).confirm).toBe(false);
    // The agent's own question is not the system reminder.
    expect(decide([client("Pode sim"), reminder({ sentVia: "ai" })]).confirm).toBe(false);
    const many = [client("sim"), client("sim"), client("sim"), client("sim"), reminder()];
    expect(decide(many).confirm).toBe(false);
  });

  it("only the owner vetoes open it: an opted-out or internal contact does not", () => {
    for (const veto of ["ai_opt_out", "contato_interno", "canal_desativado"]) {
      expect(decide([client("Pode sim"), reminder()], veto)).toEqual({
        confirm: false,
        reason: "not_an_owner_veto",
      });
    }
  });

  it("an old reminder or a day already gone is left alone", () => {
    const later = new Date(SENT.getTime() + 31 * 60 * 60 * 1000);
    expect(decide([client("Pode sim"), reminder()], "conversa_de_humano", later)).toEqual({
      confirm: false,
      reason: "reminder_too_old",
    });
    const past = REMINDER_BODY.replace("(12/12)", "(10/12)");
    expect(decide([client("Pode sim"), reminder({ body: past })])).toEqual({
      confirm: false,
      reason: "day_passed",
    });
  });
});

function booking(p: Partial<AvecAppointment> = {}): AvecAppointment {
  return {
    id: "a1",
    service_id: "s1",
    service: "Escova",
    professional_id: "p1",
    professional: "Suellen",
    date: "2026-12-12",
    start_time: "07:00",
    end_time: "08:00",
    starts_at: "2026-12-12T07:00:00-03:00",
    status: "1",
    status_name: "Agendado",
    ...p,
  };
}

function fakePorts(over: Partial<Ports> = {}) {
  const calls = { confirm: [] as unknown[], reply: [] as string[], note: [] as string[] };
  const ports: Ports = {
    history: async () => [client("Sim, pode confirmar"), reminder({ id: "rem1" })],
    contactReserved: async () => false,
    phone: async () => "+5514999990000",
    alreadyAnswered: async () => false,
    appointments: async () => [booking(), booking({ id: "a2", start_time: "08:00" })],
    confirm: async (_c, p) => {
      calls.confirm.push(p);
      return [booking({ status_name: "Confirmado" }), booking({ id: "a2", start_time: "08:00" })];
    },
    reply: async (text) => {
      calls.reply.push(text);
    },
    note: async (text) => {
      calls.note.push(text);
    },
    ...over,
  };
  return { ports, calls };
}

const answer = (ports: Ports, veto = "conversa_silenciada") =>
  answerReminderReply({ organizationId: ORG, veto, now: NOW }, CONFIG, ports);

describe("answerReminderReply", () => {
  it("confirms the day in avec, replies one line and leaves a note for the owner", async () => {
    const { ports, calls } = fakePorts();
    expect(await answer(ports)).toBe("confirmed");
    expect(calls.confirm).toEqual([
      { appointmentId: "a1", phone: "+5514999990000", idempotencyKey: "avec:lembrete:rem1:confirm" },
    ]);
    expect(calls.reply).toEqual(["Confirmado, Gabriele! Te esperamos amanhã às 7h ✨"]);
    expect(calls.note[0]).toContain("confirmei no avec 12/12: 7h Escova com Suellen; 8h Escova com Suellen");
    expect(calls.note[0]).toContain("A conversa continua com você.");
  });

  it("does not write to avec when the day is already Confirmado", async () => {
    const { ports, calls } = fakePorts({
      appointments: async () => [booking({ status: "1.5", status_name: "Confirmado" })],
    });
    expect(await answer(ports)).toBe("confirmed");
    expect(calls.confirm).toEqual([]);
    expect(calls.reply).toHaveLength(1);
  });

  it("no booking that day: a note for the owner and no reply", async () => {
    const { ports, calls } = fakePorts({ appointments: async () => [booking({ date: "2026-12-13" })] });
    expect(await answer(ports)).toBe("no_booking");
    expect(calls.reply).toEqual([]);
    expect(calls.note[0]).toContain("não achei o agendamento");
  });

  it("avec failing: a note for the owner and no reply", async () => {
    const { ports, calls } = fakePorts({
      confirm: async () => {
        throw new Error("timeout");
      },
    });
    expect(await answer(ports)).toBe("failed");
    expect(calls.reply).toEqual([]);
    expect(calls.note[0]).toContain("a confirmação no avec falhou");
  });

  it("a stopped organization (OrgNaoOperanteError) ends the step with no note and no retry", async () => {
    const { ports, calls } = fakePorts({
      reply: async () => {
        throw new OrgNaoOperanteError(ORG, "suspended");
      },
    });
    expect(await answer(ports)).toBe("org_stopped");
    expect(calls.note).toEqual([]);
  });

  // 15/12: the reply came after a reminder, in a conversation the agent had handed off three days before.
  it("confirms after a handoff, when the veto is force_human", async () => {
    const { ports, calls } = fakePorts({
      history: async () => [client("Obrigada"), client("Pode confirmar."), reminder({ id: "rem1" })],
    });
    expect(await answer(ports, "force_human")).toBe("confirmed");
    expect(calls.confirm).toHaveLength(1);
    expect(calls.reply).toHaveLength(1);
    expect(calls.note).toHaveLength(1);
  });

  it("a contact out of any automation is left alone, whatever the veto", async () => {
    for (const veto of ["force_human", "conversa_silenciada", "conversa_de_humano"]) {
      const { ports, calls } = fakePorts({ contactReserved: async () => true });
      expect(await answer(ports, veto)).toBe("skipped");
      expect([...calls.confirm, ...calls.reply, ...calls.note]).toEqual([]);
    }
  });

  it("a reminder already answered is not answered again", async () => {
    const { ports, calls } = fakePorts({ alreadyAnswered: async () => true });
    expect(await answer(ports)).toBe("already_answered");
    expect(calls.confirm).toEqual([]);
    expect(calls.reply).toEqual([]);
    expect(calls.note).toEqual([]);
  });

  it("any other reply, or another veto, touches nothing", async () => {
    const other = fakePorts({ history: async () => [client("Preciso remarcar"), reminder()] });
    expect(await answer(other.ports)).toBe("skipped");
    const locked = fakePorts();
    expect(await answer(locked.ports, "ai_opt_out")).toBe("skipped");
    for (const { calls } of [other, locked]) {
      expect([...calls.confirm, ...calls.reply, ...calls.note]).toEqual([]);
    }
  });
});

describe("isContactReserved", () => {
  // Loading the guardrails takes seconds on a busy machine: outside the per-test timeout.
  beforeAll(async () => {
    await import("@/lib/agent-engine/guardrails/before-send");
  }, 120_000);

  // The first query is `readStopFlags` (real), the second reads the conversation's handoff reason.
  const reserved = (flags: Record<string, boolean>, reason: string | null) => {
    const query = vi
      .fn()
      .mockResolvedValueOnce({ rows: [{ stopped: true, contato_interno: false, stop_por_handoff: false, ...flags }] })
      .mockResolvedValueOnce({ rows: [{ reason }] });
    return isContactReserved({ query } as never, ORG, { contactId: "k1", conversationId: "c1" });
  };

  it("a handoff alone does not reserve the contact", async () => {
    expect(await reserved({ stop_por_handoff: true }, "A equipe precisa verificar um encaixe.")).toBe(false);
    expect(await reserved({ stopped: false }, null)).toBe(false);
  });

  it("a handoff for a possible opt-out does: a person decides", async () => {
    expect(await reserved({ stop_por_handoff: true }, "suspected_optout")).toBe(true);
  });

  it("always-human, blocked, personal and internal contacts are reserved", async () => {
    expect(await reserved({}, null)).toBe(true);
    expect(await reserved({ contato_interno: true, stop_por_handoff: true }, null)).toBe(true);
  });
});

describe("onOwnerVeto", () => {
  it("does nothing for an organization without avec (every install but the salon's)", () => {
    const query = vi.fn();
    onOwnerVeto({ query } as never, {
      organizationId: ORG,
      conversationId: "c1",
      contactId: "k1",
      inboundMessageId: "m1",
      veto: "conversa_de_humano",
    });
    expect(query).not.toHaveBeenCalled();
  });
});
