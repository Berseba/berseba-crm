/**
 * Berseba: the avec waitlist's flow — offer in the queue's order, one slot per person, the
 * deadline gives the slot to the next one, a message that did not go out releases the slot.
 */
import { describe, expect, it } from "vitest";

import type { ConfigDaListaDeEspera } from "@/lib/agenda/lista-de-espera";

import { chaveDaVaga, hojeNoSalao, MAX_DIAS_A_FRENTE, somarDias, type InscricaoAvec, type Ocupacao } from "./lista-de-espera";
import {
  procurarVagas,
  rodadaDaEspera,
  type OfertaGuardada,
  type PortasDaEspera,
} from "./lista-de-espera-motor";
import type { Opcao } from "./ofertas";

const ORG = "org";
const config: ConfigDaListaDeEspera = {
  ativa: true,
  prazo_maximo_minutos: 120,
  margem_antes_minutos: 120,
  prazo_minimo_minutos: 30,
};
const agora = new Date("2026-12-14T12:00:00Z"); // Monday 09:00 in Brasília

type Linha = InscricaoAvec & {
  status: "waiting" | "offered";
  oferta: OfertaGuardada | null;
  chave: string | null;
  expira: Date | null;
};

function entrada(id: string, ordem: number, over: Partial<InscricaoAvec> = {}): Linha {
  return {
    id,
    contactId: `c-${id}`,
    pedido: { servico: "escova", comprimento: "medio", profissional: null },
    dataDe: "2026-12-15",
    dataAte: "2026-12-20",
    depoisDe: null,
    ate: null,
    prontaAte: null,
    substituiData: null,
    ordem,
    createdAt: new Date("2026-12-01T12:00:00Z"),
    recusadas: [],
    status: "waiting",
    oferta: null,
    chave: null,
    expira: null,
    ...over,
  };
}

function opcao(data: string, inicio: string, fim: string, profissional = "mayara"): Opcao {
  return { opcao_id: `escova:medio:${profissional}-x-${data}-${inicio.replace(":", "")}`, data, inicio, fim, profissional, agrupamento: 0 };
}

function montar(linhas: Linha[], livres: Opcao[], opts: { naoSai?: string[]; buscas?: string[] } = {}) {
  const enviados: Array<{ contato: string; texto: string }> = [];
  const portas: PortasDaEspera = {
    repo: {
      fila: async () => linhas.filter((l) => l.status === "waiting").map((l) => ({ ...l })),
      seguradas: async (_org, t) =>
        linhas
          .filter((l) => l.status === "offered" && l.expira! > t)
          .map((l) => ({ contactId: l.contactId, ocupacao: l.oferta!.ocupacao as Ocupacao[] })),
      ofertar: async (_org, id, oferta, chave, expiraEm) => {
        const l = linhas.find((x) => x.id === id)!;
        if (l.status !== "waiting") return false;
        if (linhas.some((x) => x.status === "offered" && x.chave === chave)) return false;
        Object.assign(l, { status: "offered", oferta, chave, expira: expiraEm });
        return true;
      },
      conflita: async (_org, id, contato, ocupacao, t) =>
        linhas.some(
          (x) =>
            x.id !== id &&
            x.status === "offered" &&
            x.expira! > t &&
            (x.contactId === contato ||
              x.oferta!.ocupacao.some((o) =>
                ocupacao.some((p) => o.profissional === p.profissional && o.data === p.data && o.inicio < p.fim && p.inicio < o.fim),
              )),
        ),
      voltarParaFila: async (_org, id, recusada) => {
        const l = linhas.find((x) => x.id === id)!;
        Object.assign(l, {
          status: "waiting",
          oferta: null,
          chave: null,
          expira: null,
          recusadas: recusada ? [...l.recusadas, recusada] : l.recusadas,
        });
      },
      vencidas: async (_org, t) =>
        linhas.filter((l) => l.status === "offered" && l.expira! <= t).map((l) => ({ id: l.id, chave: l.chave })),
      encerrarPassadas: async () => 0,
      nomeDoContato: async () => "Ana Paula",
    },
    canal: {
      podeAvisar: async () => true,
      avisar: async (_org, contato, texto) => {
        if (opts.naoSai?.includes(contato)) return false;
        enviados.push({ contato, texto });
        return true;
      },
    },
    agenda: {
      opcoes: async (pedido, de, ate) => {
        opts.buscas?.push(`${pedido.servico}:${de}:${ate}`);
        return livres.filter((o) => o.data >= de && o.data <= ate);
      },
      rotuloDoServico: () => "Escova",
      nomeDoProfissional: (id) => (id === "mayara" ? "Mayara" : null),
    },
  };
  return { portas, enviados };
}

describe("procurarVagas", () => {
  it("offers the slot to the first in the queue, and holds it from the next", async () => {
    const linhas = [entrada("b", 2), entrada("a", 1)];
    const { portas, enviados } = montar(linhas, [opcao("2026-12-16", "15:00", "16:00")]);
    const r = await procurarVagas(portas, ORG, config, agora);
    expect(r.ofertadas).toBe(1);
    expect(enviados.map((e) => e.contato)).toEqual(["c-a"]);
    // "Any professional" is named too: she must know who it is before she says SIM.
    expect(enviados[0]!.texto).toContain("quarta, 16/12, às 15h, Escova com Mayara.");
    expect(linhas.find((l) => l.id === "a")!.status).toBe("offered");
    expect(linhas.find((l) => l.id === "b")!.status).toBe("waiting");
  });

  it("names the professional only when she asked for one", async () => {
    const linhas = [entrada("a", 1, { pedido: { servico: "escova", comprimento: "medio", profissional: "mayara" } })];
    const { portas, enviados } = montar(linhas, [opcao("2026-12-16", "15:00", "16:00")]);
    await procurarVagas(portas, ORG, config, agora);
    expect(enviados[0]!.texto).toContain("Escova com Mayara.");
  });

  it.each(["manual", "automatic"] as const)(
    "offers a later slot across avec's 14-day windows in a %s search",
    async (mode) => {
      const linhas = [entrada("a", 1, { dataAte: "2027-01-15", depoisDe: "14:00" })];
      const buscas: string[] = [];
      const { portas, enviados } = montar(linhas, [
        opcao("2026-12-16", "09:00", "10:00"),
        opcao("2026-12-29", "15:00", "16:00"),
      ], { buscas });

      const resultado = mode === "manual"
        ? await procurarVagas(portas, ORG, config, agora, { soInscricao: "a" })
        : await rodadaDaEspera(portas, ORG, config, agora);

      expect(resultado.ofertadas).toBe(1);
      expect(buscas).toEqual(["escova:2026-12-15:2026-12-28", "escova:2026-12-29:2027-01-11"]);
      expect(enviados).toHaveLength(1);
      expect(linhas[0]!.oferta?.data).toBe("2026-12-29");
    },
  );

  it("includes the last day that the waitlist lets the operator request", async () => {
    const today = hojeNoSalao(agora);
    const lastDay = somarDias(today, MAX_DIAS_A_FRENTE);
    const linhas = [entrada("a", 1, { dataDe: today, dataAte: lastDay })];
    const { portas } = montar(linhas, [opcao(lastDay, "15:00", "16:00")]);

    const resultado = await procurarVagas(portas, ORG, config, agora);

    expect(resultado.ofertadas).toBe(1);
    expect(linhas[0]!.oferta?.data).toBe(lastDay);
  });

  it("gives two different slots to two people in the same round", async () => {
    const linhas = [entrada("a", 1), entrada("b", 2)];
    const { portas, enviados } = montar(linhas, [
      opcao("2026-12-16", "15:00", "16:00"),
      opcao("2026-12-17", "10:00", "11:00"),
    ]);
    await procurarVagas(portas, ORG, config, agora);
    expect(enviados.map((e) => e.contato)).toEqual(["c-a", "c-b"]);
    expect(linhas.map((l) => l.oferta?.data)).toEqual(["2026-12-16", "2026-12-17"]);
  });

  it("releases the slot when the message did not go out, and the next one gets it", async () => {
    const linhas = [entrada("a", 1), entrada("b", 2)];
    const { portas, enviados } = montar(linhas, [opcao("2026-12-16", "15:00", "16:00")], { naoSai: ["c-a"] });
    await procurarVagas(portas, ORG, config, agora);
    expect(linhas.find((l) => l.id === "a")!.status).toBe("waiting");
    expect(enviados.map((e) => e.contato)).toEqual(["c-b"]);
  });

  it("searches avec once for two entries with the same request", async () => {
    const buscas: string[] = [];
    const linhas = [entrada("a", 1), entrada("b", 2)];
    const { portas } = montar(linhas, [], { buscas });
    await procurarVagas(portas, ORG, config, agora);
    expect(buscas).toEqual(["escova:2026-12-15:2026-12-20"]);
  });

  it("never sends two offers at once to the same client", async () => {
    const linhas = [
      entrada("a", 1),
      entrada("a2", 2, { contactId: "c-a", pedido: { servico: "corte", comprimento: null, profissional: null } }),
    ];
    const { portas, enviados } = montar(linhas, [
      opcao("2026-12-16", "15:00", "16:00"),
      opcao("2026-12-17", "10:00", "11:00"),
    ]);
    await procurarVagas(portas, ORG, config, agora);
    expect(enviados.map((e) => e.contato)).toEqual(["c-a"]);
    expect(linhas.find((l) => l.id === "a2")!.status).toBe("waiting");
  });

  it("can search one entry only", async () => {
    const linhas = [entrada("a", 1), entrada("b", 2)];
    const { portas, enviados } = montar(linhas, [opcao("2026-12-16", "15:00", "16:00")]);
    await procurarVagas(portas, ORG, config, agora, { soInscricao: "b" });
    expect(enviados.map((e) => e.contato)).toEqual(["c-b"]);
  });
});

describe("concurrent rounds", () => {
  it("a round that finds an overlapping offer made meanwhile yields before sending", async () => {
    const linhas = [entrada("a", 1), entrada("b", 2)];
    const { portas, enviados } = montar(linhas, [opcao("2026-12-16", "15:00", "16:00")]);
    // Another round held 15:30 with Mayara for someone else between our read and our hold.
    const outra = entrada("z", 9, { contactId: "c-z" });
    Object.assign(outra, {
      status: "offered",
      chave: "x",
      expira: new Date(agora.getTime() + 3_600_000),
      oferta: { ocupacao: [{ profissional: "mayara", data: "2026-12-16", inicio: 930, fim: 990 }] },
    });
    const seguradas = portas.repo.seguradas;
    portas.repo.seguradas = async (...args) => {
      const r = await seguradas(...args);
      linhas.push(outra);
      return r;
    };
    await procurarVagas(portas, ORG, config, agora);
    expect(enviados).toEqual([]);
    expect(linhas.find((l) => l.id === "a")!.status).toBe("waiting");
    expect(linhas.find((l) => l.id === "a")!.recusadas).toEqual([]);
  });
});

describe("rodadaDaEspera", () => {
  it("when the deadline passes, the slot goes to the next one and never back to her", async () => {
    const vaga = opcao("2026-12-16", "15:00", "16:00");
    const linhas = [entrada("a", 1), entrada("b", 2)];
    const { portas, enviados } = montar(linhas, [vaga]);
    await procurarVagas(portas, ORG, config, agora);
    expect(enviados.map((e) => e.contato)).toEqual(["c-a"]);

    const depois = new Date(agora.getTime() + 121 * 60_000);
    const r = await rodadaDaEspera(portas, ORG, config, depois);
    expect(r.vencidas).toBe(1);
    expect(enviados.map((e) => e.contato)).toEqual(["c-a", "c-b"]);
    const a = linhas.find((l) => l.id === "a")!;
    expect(a.status).toBe("waiting");
    expect(a.recusadas).toEqual([chaveDaVaga(vaga)]);
  });
});

describe("a refusal and a time to be ready (salon, 2026-12-11)", () => {
  it("after she refuses 11:00, the next offer is not 11:00 again with another professional", async () => {
    const recusada = opcao("2026-12-16", "11:00", "13:00", "mayara");
    const linhas = [entrada("a", 1)];
    const { portas, enviados } = montar(linhas, [
      recusada,
      opcao("2026-12-16", "11:00", "13:00", "julia"),
      opcao("2026-12-16", "15:00", "17:00", "julia"),
    ]);
    await procurarVagas(portas, ORG, config, agora);
    expect(linhas[0]!.chave).toBe(chaveDaVaga(recusada));

    // She says no (`avec_waitlist` recusar): the slot goes back with its key remembered.
    await portas.repo.voltarParaFila(ORG, "a", linhas[0]!.chave, agora);
    await procurarVagas(portas, ORG, config, new Date(agora.getTime() + 2 * 60_000));

    expect(enviados).toHaveLength(2);
    expect(linhas[0]!.oferta).toMatchObject({ data: "2026-12-16", inicio: "15:00", profissional: "julia" });
  });

  it("never offers a visit that ends after the time she must be ready", async () => {
    // "Tenho confraternização às 12h": a colour with blow-dry at 11:00 ends at 13:00.
    const linhas = [entrada("a", 1, { prontaAte: "12:00" })];
    const { portas, enviados } = montar(linhas, [
      opcao("2026-12-16", "11:00", "13:00"),
      opcao("2026-12-17", "09:00", "11:30"),
    ]);
    await procurarVagas(portas, ORG, config, agora);
    expect(enviados).toHaveLength(1);
    expect(linhas[0]!.oferta).toMatchObject({ data: "2026-12-17", inicio: "09:00", fim: "11:30" });
  });

  it("a visit that ends exactly at the time she must be ready serves her", async () => {
    const linhas = [entrada("a", 1, { prontaAte: "12:00" })];
    const { portas } = montar(linhas, [opcao("2026-12-16", "10:00", "12:00")]);
    const r = await procurarVagas(portas, ORG, config, agora);
    expect(r.ofertadas).toBe(1);
  });
});

describe("offer hours (salon, 2026-12-16)", () => {
  const vaga = opcao("2026-12-16", "15:00", "16:00");
  const as = (iso: string) => new Date(iso);

  it("offers nothing at night, and offers the same slot at 8:00", async () => {
    const linhas = [entrada("a", 1)];
    const buscas: string[] = [];
    const { portas, enviados } = montar(linhas, [vaga], { buscas });
    for (const noite of ["2026-12-15T02:40:00-03:00", "2026-12-15T07:59:00-03:00", "2026-12-14T20:00:00-03:00"]) {
      expect(await procurarVagas(portas, ORG, config, as(noite))).toEqual({ avaliadas: 0, ofertadas: 0 });
    }
    expect(enviados).toEqual([]);
    expect(buscas).toEqual([]);
    expect(linhas[0]!.recusadas).toEqual([]);

    await procurarVagas(portas, ORG, config, as("2026-12-15T08:00:00-03:00"));
    expect(enviados.map((e) => e.contato)).toEqual(["c-a"]);
  });

  it("still releases at night an offer whose deadline passed, without calling the next one", async () => {
    const linhas = [entrada("a", 1), entrada("b", 2)];
    const { portas, enviados } = montar(linhas, [vaga]);
    await procurarVagas(portas, ORG, config, as("2026-12-14T19:50:00-03:00"));
    const r = await rodadaDaEspera(portas, ORG, config, as("2026-12-14T22:00:00-03:00"));
    expect(r).toMatchObject({ vencidas: 1, ofertadas: 0 });
    expect(enviados.map((e) => e.contato)).toEqual(["c-a"]);
    expect(linhas.every((l) => l.status === "waiting")).toBe(true);
  });

  it("the team's button searches at any hour", async () => {
    const { portas, enviados } = montar([entrada("a", 1)], [vaga]);
    await procurarVagas(portas, ORG, config, as("2026-12-14T21:00:00-03:00"), { soInscricao: "a" });
    expect(enviados).toHaveLength(1);
  });
});
