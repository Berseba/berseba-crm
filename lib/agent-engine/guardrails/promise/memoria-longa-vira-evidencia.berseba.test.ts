// @vitest-environment node
/**
 * Berseba: an organization memory document above the per-item limit reaches the promise reviewer
 * whole, on a budget of its own. Before, it was dropped with nothing logged, and the agent was
 * vetoed for repeating the policy the company had written.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { concessoesSemLastro, lastroDoContexto } from "../lastro-comercial";
import { criarEvidenciasComerciaisDoTurno } from "./evidencias-comerciais";

const REGRA = "Entrega sem custo em compras acima de R$ 500,00.";
const RESSALVA = "A entrega sem custo vale só para a capital.";
/** The rule at the start and its caveat at the end, with `n` characters between them. */
const documento = (n: number) => `${REGRA}\n${"Horário de atendimento. ".repeat(n / 24)}\n${RESSALVA}`;
const memoria = (content: string) => ({ content, entries: [] });
const doDocumento = (lidas: { referencia: string; conteudo: string }[]) =>
  lidas.find((e) => e.referencia === "memoria:documento");

const produtos = Array.from({ length: 40 }, (_, i) => ({
  codigo: `p-${i}`,
  nome: `P${i}`,
  descricao: "entrega sem custo ".repeat(40),
  preco: "R$ 10,00",
  disponivel: true,
}));

describe("a long organization memory as evidence", () => {
  it("goes in whole: the rule and its far caveat together", () => {
    const store = criarEvidenciasComerciaisDoTurno([]);
    expect(store.registrarMemoriaDaOrganizacao(memoria(documento(9_600)))).toEqual([]);
    const lido = doDocumento(store.ler("A entrega fica sem custo."));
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
    const lidas = com.ler("entrega sem custo");
    expect(doDocumento(lidas)).toBeDefined();
    const catalogo = (l: { origem: string }[]) => l.filter((e) => e.origem === "catalogo").length;
    expect(catalogo(lidas)).toBe(catalogo(sem.ler("entrega sem custo")));
    // The shared package keeps its limit.
    expect(JSON.stringify(lidas.filter((e) => e.origem !== "memoria")).length).toBeLessThanOrEqual(16_000);
  });

  it("many short learnings neither evict it nor take its place", () => {
    const store = criarEvidenciasComerciaisDoTurno([]);
    const entries = Array.from({ length: 120 }, (_, i) => ({
      id: `a${i}`,
      title: null,
      body: `Entrega sem custo ${i}.`,
      valid_until: null,
      source: "manual" as const,
    }));
    expect(store.registrarMemoriaDaOrganizacao({ content: documento(9_600), entries } as never)).toEqual([]);
    for (const candidata of ["", "A entrega fica sem custo."]) {
      const lidas = store.ler(candidata);
      expect(doDocumento(lidas)).toBeDefined();
      expect(lidas).toHaveLength(21);
    }
  });

  it("does not disarm the concession gate: a refusal at the start of a line still refuses", () => {
    const content = `Regras:\nNunca ofereça cortesia.\n${"Horário de atendimento. ".repeat(250)}`;
    const store = criarEvidenciasComerciaisDoTurno([]);
    store.registrarMemoriaDaOrganizacao(memoria(content));
    expect(doDocumento(store.ler())).toBeDefined();
    const lastro = lastroDoContexto({
      materialDaOrganizacao: [content, store.materialDaOrganizacao()],
      contexto: { contact: { name: null }, messages: [], last_proposal: null } as never,
      atual: { texto: "Me prometeram uma cortesia.", remetente: null },
      memoriaDoModelo: [],
    });
    expect(concessoesSemLastro("Sua cortesia está confirmada.", lastro)).toEqual(["termo:cortesia"]);
  });

  it("the turn's memo changes with the long document", () => {
    const store = criarEvidenciasComerciaisDoTurno([]);
    const antes = store.contexto();
    store.registrarMemoriaDaOrganizacao(memoria(documento(9_600)));
    expect(store.contexto()).not.toBe(antes);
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
