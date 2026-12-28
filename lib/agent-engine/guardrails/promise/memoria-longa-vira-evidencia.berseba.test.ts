// @vitest-environment node
/**
 * Berseba: an organization memory document above the per-item limit reaches the promise reviewer
 * whole, on a budget of its own. Before, it was dropped with nothing logged, and the agent was
 * vetoed for repeating the policy the company had written.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { criarEvidenciasComerciaisDoTurno } from "./evidencias-comerciais";

const REGRA = "Visita guiada sem custo para quem assina no dia.";
const RESSALVA = "A visita sem custo vale uma única vez por pessoa.";
/** The rule at the start and its caveat at the end, with `n` characters between them. */
const documento = (n: number) => `${REGRA}\n${"Horário de atendimento. ".repeat(n / 24)}\n${RESSALVA}`;
const memoria = (content: string) => ({ content, entries: [] });
const doDocumento = (lidas: { referencia: string; conteudo: string }[]) =>
  lidas.find((e) => e.referencia === "memoria:documento");

const produtos = Array.from({ length: 40 }, (_, i) => ({
  codigo: `p-${i}`,
  nome: `Pacote ${i}`,
  descricao: "visita guiada ".repeat(50),
  preco: "R$ 10,00",
  disponivel: true,
}));

describe("a long organization memory as evidence", () => {
  it("goes in whole: the rule and its far caveat together", () => {
    const store = criarEvidenciasComerciaisDoTurno([]);
    expect(store.registrarMemoriaDaOrganizacao(memoria(documento(9_600)))).toEqual([]);
    const lido = doDocumento(store.ler("A visita guiada fica sem custo."));
    expect(lido!.conteudo).toBe(documento(9_600));
    expect(lido!.conteudo).toContain(REGRA);
    expect(lido!.conteudo).toContain(RESSALVA);
  });

  it("does not take room from the other origins, nor lose its place to them", () => {
    const sem = criarEvidenciasComerciaisDoTurno([]);
    sem.registrarCatalogo({ produtos });
    const com = criarEvidenciasComerciaisDoTurno([]);
    com.registrarMemoriaDaOrganizacao(memoria(documento(9_600)));
    com.registrarCatalogo({ produtos });
    const lidas = com.ler("visita guiada");
    expect(doDocumento(lidas)).toBeDefined();
    const catalogo = (l: { origem: string }[]) => l.filter((e) => e.origem === "catalogo").length;
    expect(catalogo(lidas)).toBe(catalogo(sem.ler("visita guiada")));
    // The shared package keeps its limit.
    expect(JSON.stringify(lidas.filter((e) => e.origem !== "memoria")).length).toBeLessThanOrEqual(16_000);
  });

  it("above its own limit it stays out whole, and the size comes back for the log", () => {
    const store = criarEvidenciasComerciaisDoTurno([]);
    const fora = store.registrarMemoriaDaOrganizacao(memoria(documento(24_000)));
    expect(fora).toHaveLength(1);
    expect(fora[0]).toBeGreaterThan(16_000);
    expect(store.ler()).toEqual([]);
  });

  it("an approved learning keeps the common limit", () => {
    const store = criarEvidenciasComerciaisDoTurno([]);
    const fora = store.registrarMemoriaDaOrganizacao({
      content: null,
      entries: [{ id: "a", title: "Longo", body: "x".repeat(5_000), valid_until: null, source: "manual" }],
    });
    expect(fora).toHaveLength(1);
    expect(store.ler()).toEqual([]);
  });

  it("the turn logs what stayed out, sizes only (source contract)", () => {
    const turno = readFileSync(join(process.cwd(), "lib/agent-engine/agent/inbound-turn.ts"), "utf8");
    const i = turno.indexOf("const memoriaForaDaConferencia =");
    expect(i).toBeGreaterThan(-1);
    const bloco = turno.slice(i, i + 520);
    expect(bloco).toContain("evidenciasComerciais.registrarMemoriaDaOrganizacao(orgMemory);");
    expect(bloco).toContain("runLog.warn(");
    expect(bloco).toContain("tamanhos: memoriaForaDaConferencia,");
  });
});
