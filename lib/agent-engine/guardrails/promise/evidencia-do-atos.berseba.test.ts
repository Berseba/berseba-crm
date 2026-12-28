// @vitest-environment node
/**
 * Berseba: what the Atos agenda answered (a class booked, changed, made up or cancelled, the
 * student's classes, the free places) is evidence for the promise reviewer. Only a successful
 * server result counts, a free place is never a booking, and the last answer about a class wins.
 */
import { describe, expect, it } from "vitest";

import { TOOLS_ATOS } from "@/lib/mcp/tools/catalogo/atos";

import {
  FERRAMENTAS_DE_AGENDA_DO_ATOS,
  FERRAMENTAS_QUE_VIRAM_EVIDENCIA,
  evidenciasDaAgenda,
} from "./evidencia-de-agenda.berseba";
import { criarEvidenciasComerciaisDoTurno } from "./evidencias-comerciais";

// Shapes as `lib/mcp/tools/atos.ts` returns them (bookingView, slotView, write).
const AULA = {
  booking_id: "2026-11-16-1800",
  dia_semana: "segunda-feira",
  data: "16/11",
  inicio: "18:00",
  fim: "18:40",
  status: "scheduled",
  status_atos: "Aberto",
};
const MINHAS = {
  ok: true,
  aulas: [AULA, { ...AULA, booking_id: "2026-11-18-1800", dia_semana: "quarta-feira", data: "18/11" }],
  total: 2,
};
const VAGAS = {
  ok: true,
  aulas: [
    { slot_id: "2026-11-16-1800", dia_semana: "segunda-feira", data: "16/11", inicio: "18:00", fim: "18:40", vagas: 2 },
    { slot_id: "2026-11-17-0700", dia_semana: "terça-feira", data: "17/11", inicio: "07:00", fim: "07:40", vagas: 1 },
  ],
  total: 2,
};
const ESCRITA = { ok: true, aula: AULA, mensagem: "aula marcada. Confirme à pessoa o dia e o horário." };
const DESMARCADA = {
  ok: true,
  aula: { ...AULA, status: "cancelled", status_atos: "Desmarcado" },
  tem_reposicao: true,
  mensagem: "aula desmarcada.",
};

describe("Atos results as evidence", () => {
  it("the turn's wrap covers every Atos tool", () => {
    expect([...FERRAMENTAS_DE_AGENDA_DO_ATOS].sort()).toEqual(TOOLS_ATOS.map((t) => t.name).sort());
    for (const t of FERRAMENTAS_DE_AGENDA_DO_ATOS) expect(FERRAMENTAS_QUE_VIRAM_EVIDENCIA.has(t)).toBe(true);
  });

  it.each([
    ["atos_book_class", "Aula gravada"],
    ["atos_book_trial", "Primeira vivência gravada"],
    ["atos_book_makeup", "Reposição gravada"],
    ["atos_reschedule_class", "remarcada"],
  ])("%s: the class written in the studio's agenda", (ferramenta, titulo) => {
    const [e, ...resto] = evidenciasDaAgenda(ferramenta, ESCRITA);
    expect(resto).toEqual([]);
    expect(e!.origem).toBe("agenda");
    expect(e!.titulo).toContain(titulo);
    expect(JSON.parse(e!.conteudo)).toEqual({
      fonte: "agenda do estúdio (Atos)",
      situacao: "scheduled",
      dia_semana: "segunda-feira",
      data: "16/11",
      inicio: "18:00",
      termina: "18:40",
    });
  });

  it("atos_create_recurring_plan and atos_my_classes: one piece of evidence per class", () => {
    for (const t of ["atos_create_recurring_plan", "atos_my_classes"]) {
      const lidas = evidenciasDaAgenda(t, MINHAS);
      expect(lidas.map((e) => JSON.parse(e.conteudo).data)).toEqual(["16/11", "18/11"]);
      expect(new Set(lidas.map((e) => e.referencia)).size).toBe(2);
    }
  });

  it("atos_free_slots: availability, never a booking, and without the slot id", () => {
    const lidas = evidenciasDaAgenda("atos_free_slots", VAGAS);
    expect(lidas).toHaveLength(2);
    expect(lidas[0]!.titulo).toContain("ainda não reservado");
    expect(JSON.parse(lidas[0]!.conteudo)).toMatchObject({ situacao: "livre, ainda não reservado", vagas: 2 });
    expect(lidas[0]!.conteudo).not.toContain("slot_id");
  });

  it("atos_cancel_class: replaces the class listed as scheduled, and tells the make-up right", () => {
    const store = criarEvidenciasComerciaisDoTurno([]);
    store.registrarAgendamento("atos_my_classes", MINHAS);
    store.registrarAgendamento("atos_cancel_class", DESMARCADA);
    const doDia16 = store.ler().filter((e) => e.conteudo.includes("16/11"));
    expect(doDia16).toHaveLength(1);
    expect(doDia16[0]!.titulo).toContain("desmarcada");
    expect(JSON.parse(doDia16[0]!.conteudo)).toMatchObject({ situacao: "cancelled", direito_a_reposicao: true });
    expect(store.ler().some((e) => e.conteudo.includes("18/11"))).toBe(true);
  });

  it("atos_reschedule_class: the old time is no longer proven as scheduled", () => {
    const store = criarEvidenciasComerciaisDoTurno([]);
    store.registrarAgendamento("atos_my_classes", MINHAS);
    store.registrarAgendamento("atos_reschedule_class", {
      ok: true,
      booking_id_anterior: "2026-11-16-1800",
      aula: { ...AULA, booking_id: "2026-11-17-0700", dia_semana: "terça-feira", data: "17/11", inicio: "07:00" },
    });
    const situacao = (data: string) =>
      store.ler().filter((e) => e.conteudo.includes(data)).map((e) => JSON.parse(e.conteudo).situacao);
    expect(situacao("16/11")).toEqual(["remarcada para outro horário, não vale mais"]);
    expect(situacao("17/11")).toEqual(["scheduled"]);
    expect(situacao("18/11")).toEqual(["scheduled"]);
  });

  it("a class cancelled and booked again at the same time: the active one stands, in any order", () => {
    const desmarcada = { ...AULA, status: "cancelled" };
    for (const aulas of [[AULA, desmarcada], [desmarcada, AULA]]) {
      const store = criarEvidenciasComerciaisDoTurno([]);
      store.registrarAgendamento("atos_my_classes", { ok: true, aulas, total: 2 });
      expect(store.ler().map((e) => JSON.parse(e.conteudo).situacao)).toEqual(["scheduled"]);
    }
  });

  it("the make-up right is absent when Atos did not answer it, and false when it said no", () => {
    const [semResposta] = evidenciasDaAgenda("atos_cancel_class", { ok: true, aula: DESMARCADA.aula });
    expect(semResposta!.conteudo).not.toContain("direito_a_reposicao");
    const [negada] = evidenciasDaAgenda("atos_cancel_class", { ...DESMARCADA, tem_reposicao: false });
    expect(JSON.parse(negada!.conteudo).direito_a_reposicao).toBe(false);
  });

  it("a free place and the class booked in it are two pieces of evidence", () => {
    const store = criarEvidenciasComerciaisDoTurno([]);
    store.registrarAgendamento("atos_free_slots", VAGAS);
    store.registrarAgendamento("atos_book_class", ESCRITA);
    const doDia16 = store.ler("Sua aula está marcada: segunda, 16/11, às 18h.").filter((e) => e.conteudo.includes("16/11"));
    expect(doDia16.map((e) => JSON.parse(e.conteudo).situacao).sort()).toEqual([
      "livre, ainda não reservado",
      "scheduled",
    ]);
  });

  it("a refusal, a lost answer or a malformed result is never evidence", () => {
    for (const t of FERRAMENTAS_DE_AGENDA_DO_ATOS) {
      expect(evidenciasDaAgenda(t, { ok: false, permitido: false, code: "slot_unavailable", aula: AULA })).toEqual([]);
      expect(evidenciasDaAgenda(t, { error: "boom", aula: AULA })).toEqual([]);
      expect(evidenciasDaAgenda(t, null)).toEqual([]);
      // The write went through but the bridge answered without the class.
      expect(evidenciasDaAgenda(t, { ok: true, mensagem: "aula marcada." })).toEqual([]);
      expect(evidenciasDaAgenda(t, { ok: true, aulas: [{ data: "16/11" }, "x", null] })).toEqual([]);
    }
  });

  it("an agenda answer reports, so it never backs a concession", () => {
    const store = criarEvidenciasComerciaisDoTurno([]);
    store.registrarAgendamento("atos_book_class", ESCRITA);
    expect(store.materialDaOrganizacao()).toBe("[]");
  });
});
