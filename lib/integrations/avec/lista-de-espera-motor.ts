/**
 * Berseba: the avec waitlist's engine — find a slot for each entry in order, hold it for one
 * person, send the offer, and give the slot to the next one when the deadline passes.
 *
 * The storage, the channel and the agenda are ports, so the flow is proved step by step in
 * `lista-de-espera-motor.berseba.test.ts`; the Supabase/avec implementations live in
 * `lista-de-espera-supabase.ts`. `agora` is always a parameter.
 */
import type { ConfigDaListaDeEspera } from "@/lib/agenda/lista-de-espera";

import {
  chaveDaVaga,
  hojeNoSalao,
  horaDeOfertar,
  janelaDeBusca,
  MAX_DIAS_A_FRENTE,
  MAX_DIAS_POR_CONSULTA,
  ocupacaoDa,
  ordenarFilaAvec,
  prazoDaOfertaAvec,
  somarDias,
  textoDaOfertaAvec,
  vagaParaInscricao,
  type InscricaoAvec,
  type Ocupacao,
  type PedidoDaEspera,
} from "./lista-de-espera";
import type { Opcao } from "./ofertas";

/** The offer stored on the entry (`avec_waitlist.oferta`). */
export interface OfertaGuardada {
  opcao_id: string;
  data: string;
  inicio: string;
  fim: string;
  profissional: string;
  auxiliar: string | null;
  servico_rotulo: string;
  profissional_nome: string | null;
  ocupacao: Ocupacao[];
}

export interface RepoDaEspera {
  /** The entries `waiting`, any order. */
  fila(org: string): Promise<InscricaoAvec[]>;
  /** What the offers in progress hold, with the contact each one is for. */
  seguradas(org: string, agora: Date): Promise<Array<{ contactId: string; ocupacao: Ocupacao[] }>>;
  /** `waiting` → `offered`. `false` = the entry changed or the slot is held already. */
  ofertar(org: string, id: string, oferta: OfertaGuardada, chave: string, expiraEm: Date, agora: Date): Promise<boolean>;
  /**
   * After holding: does another offer in progress (another round, another client) overlap this
   * one, or is there another offer to the same client? The round that sees a conflict yields.
   */
  conflita(org: string, id: string, contactId: string, ocupacao: Ocupacao[], agora: Date): Promise<boolean>;
  /** Back to `waiting`; `recusada` is remembered so the same slot is never offered again. */
  voltarParaFila(org: string, id: string, recusada: string | null, agora: Date): Promise<void>;
  /** Offers whose deadline passed: their id and slot key. */
  vencidas(org: string, agora: Date): Promise<Array<{ id: string; chave: string | null }>>;
  /** Live entries whose last day is before `hoje` become `expired`. Returns how many. */
  encerrarPassadas(org: string, hoje: string, agora: Date): Promise<number>;
  nomeDoContato(org: string, contactId: string): Promise<string | null>;
}

export interface CanalDaEspera {
  /** The message can go out now (contact reachable, channel window open, pacing). */
  podeAvisar(org: string, contactId: string): Promise<boolean>;
  /** `false` = it did not go out. */
  avisar(org: string, contactId: string, texto: string): Promise<boolean>;
}

export interface AgendaDaEspera {
  /** Every visit avec allows for the request between the two days; `null` = request no longer valid. */
  opcoes(pedido: PedidoDaEspera, de: string, ate: string): Promise<Opcao[] | null>;
  rotuloDoServico(servico: string): string;
  nomeDoProfissional(id: string): string | null;
}

export interface PortasDaEspera {
  repo: RepoDaEspera;
  canal: CanalDaEspera;
  agenda: AgendaDaEspera;
}

export interface ResultadoDaBusca {
  avaliadas: number;
  ofertadas: number;
}

/** At most this many entries are searched per round: each one costs avec calls. */
export const TETO_DA_RODADA = 40;

/**
 * Searches avec for each waiting entry, in the queue's order, and offers the first slot that
 * serves her. A slot offered in this round is held for the rest of it, so the next entries never
 * get the same one. `soInscricao` limits the round to one entry (the "Procurar agora" button):
 * a person asked for it, so it is the only search that runs outside the offer hours.
 */
export async function procurarVagas(
  portas: PortasDaEspera,
  org: string,
  config: ConfigDaListaDeEspera,
  agora: Date,
  opcoes: { soInscricao?: string } = {},
): Promise<ResultadoDaBusca> {
  if (!opcoes.soInscricao && !horaDeOfertar(agora)) return { avaliadas: 0, ofertadas: 0 };
  const { repo, canal, agenda } = portas;
  const hoje = hojeNoSalao(agora);
  let fila = ordenarFilaAvec(await repo.fila(org));
  if (opcoes.soInscricao) fila = fila.filter((i) => i.id === opcoes.soInscricao);
  const seguradas = await repo.seguradas(org, agora);
  const ocupadas: Ocupacao[] = seguradas.flatMap((s) => s.ocupacao);
  // One offer per client at a time, even with two entries (two services).
  const comOferta = new Set(seguradas.map((s) => s.contactId));
  // One avec search per request and window: two entries asking the same thing share it.
  const cache = new Map<string, Promise<Opcao[] | null>>();
  const buscar = (pedido: PedidoDaEspera, de: string, ate: string) => {
    const chave = JSON.stringify([pedido.servico, pedido.comprimento, pedido.profissional, de, ate]);
    if (!cache.has(chave)) cache.set(chave, agenda.opcoes(pedido, de, ate));
    return cache.get(chave)!;
  };

  async function buscarPrimeiraVaga(inscricao: InscricaoAvec, janela: { de: string; ate: string }) {
    for (let de = janela.de; de <= janela.ate; ) {
      const limite = somarDias(de, MAX_DIAS_POR_CONSULTA - 1);
      const ate = limite < janela.ate ? limite : janela.ate;
      const lista = await buscar(inscricao.pedido, de, ate);
      if (lista === null) return null;
      const vaga = vagaParaInscricao(inscricao, lista, ocupadas, agora, config);
      if (vaga) return vaga;
      de = somarDias(ate, 1);
    }
    return null;
  }

  let avaliadas = 0;
  let ofertadas = 0;
  for (const inscricao of fila) {
    if (avaliadas >= TETO_DA_RODADA) break;
    if (comOferta.has(inscricao.contactId)) continue;
    const janela = janelaDeBusca(inscricao, hoje, MAX_DIAS_A_FRENTE + 1);
    if (!janela) continue;
    avaliadas += 1;
    const vaga = await buscarPrimeiraVaga(inscricao, janela);
    if (!vaga) continue;
    const expiraEm = prazoDaOfertaAvec(vaga, agora, config);
    if (!expiraEm) continue;
    if (!(await canal.podeAvisar(org, inscricao.contactId))) continue;

    const oferta: OfertaGuardada = {
      opcao_id: vaga.opcao_id,
      data: vaga.data,
      inicio: vaga.inicio,
      fim: vaga.fim,
      profissional: vaga.profissional,
      auxiliar: vaga.auxiliar ?? null,
      servico_rotulo: agenda.rotuloDoServico(inscricao.pedido.servico),
      profissional_nome: agenda.nomeDoProfissional(vaga.profissional),
      ocupacao: ocupacaoDa(vaga),
    };
    const chave = chaveDaVaga(vaga);
    if (!(await repo.ofertar(org, inscricao.id, oferta, chave, expiraEm, agora))) continue;
    // Two rounds can run at once (cron, a cancellation, the button). Whoever sees the other
    // yields before any message goes out; if both see each other, the next round offers it.
    if (await repo.conflita(org, inscricao.id, inscricao.contactId, oferta.ocupacao, agora)) {
      await repo.voltarParaFila(org, inscricao.id, null, agora);
      continue;
    }

    const texto = textoDaOfertaAvec({
      nome: await repo.nomeDoContato(org, inscricao.contactId),
      servico: oferta.servico_rotulo,
      // Always named, also when she asked for anyone (salon, 2026-12-16): a client who only cuts
      // with one professional said SIM to a slot without knowing it was with another.
      profissional: oferta.profissional_nome,
      opcao: vaga,
      expiraEm,
      substituiData: inscricao.substituiData,
    });
    if (await canal.avisar(org, inscricao.contactId, texto)) {
      ocupadas.push(...oferta.ocupacao);
      comOferta.add(inscricao.contactId);
      ofertadas += 1;
    } else {
      // A slot held for someone who was not told is a stuck slot: release it now.
      await repo.voltarParaFila(org, inscricao.id, null, agora);
    }
  }
  return { avaliadas, ofertadas };
}

/**
 * The round of the cron: entries whose days are over leave the list, offers past their deadline
 * go back to the queue (the slot is remembered as refused), then the search runs.
 */
/** With the list switched off, offers in progress are released (nothing new is offered). */
export async function soltarOfertas(repo: RepoDaEspera, org: string, agora: Date): Promise<number> {
  const longe = new Date(agora.getTime() + 366 * 86_400_000);
  const abertas = await repo.vencidas(org, longe);
  for (const o of abertas) await repo.voltarParaFila(org, o.id, null, agora);
  return abertas.length;
}

export async function rodadaDaEspera(
  portas: PortasDaEspera,
  org: string,
  config: ConfigDaListaDeEspera,
  agora: Date,
): Promise<ResultadoDaBusca & { vencidas: number; encerradas: number }> {
  const encerradas = await portas.repo.encerrarPassadas(org, hojeNoSalao(agora), agora);
  const vencidas = await portas.repo.vencidas(org, agora);
  for (const v of vencidas) await portas.repo.voltarParaFila(org, v.id, v.chave, agora);
  const busca = await procurarVagas(portas, org, config, agora);
  return { ...busca, vencidas: vencidas.length, encerradas };
}
