import { describe, expect, it, vi } from "vitest";

import {
  casaPalavraChave,
  configDoPedido,
  DEFAULT_KEYWORDS,
  idNuDaCitada,
  motivoConhecido,
  primeiroNome,
  processarPedidoDoGrupo,
  textoDaSugestao,
  type EventoDoGrupo,
  type MensagemDoGrupo,
  type PortaDoPedido,
} from "./pedido-no-privado.berseba";

const ORG = "11111111-1111-4111-8111-111111111111";
const SESS = "22222222-2222-4222-8222-222222222222";
const GRUPO_CONV = "33333333-3333-4333-8333-333333333333";
const MSG = "44444444-4444-4444-8444-444444444444";
const PRIVADA = "55555555-5555-4555-8555-555555555555";

const ligado = { group_order_intake: { enabled: true } };

describe("configDoPedido", () => {
  it("is off without the key, with enabled not literally true, and with a malformed value", () => {
    expect(configDoPedido(null)).toBeNull();
    expect(configDoPedido({})).toBeNull();
    expect(configDoPedido({ group_order_intake: { enabled: "true" } })).toBeNull();
    expect(configDoPedido({ group_order_intake: { enabled: false } })).toBeNull();
    expect(configDoPedido({ group_order_intake: { enabled: true, keywords: "eu quero" } })).toBeNull();
  });
  it("defaults to the keyword 'eu quero' and to every enabled group", () => {
    const c = configDoPedido(ligado);
    expect(c?.keywords).toEqual([...DEFAULT_KEYWORDS]);
    expect(c?.groupChatIds).toBeNull();
    expect(c?.template).toBeNull();
  });
  it("normalizes custom keywords and keeps the group allowlist", () => {
    const c = configDoPedido({
      group_order_intake: { enabled: true, keywords: ["Eu QUERO", "Separa pra mim"], group_chat_ids: ["120363@g.us"] },
    });
    expect(c?.keywords).toEqual(["eu quero", "separa pra mim"]);
    expect(c?.groupChatIds?.has("120363@g.us")).toBe(true);
  });
});

describe("casaPalavraChave", () => {
  const k = ["eu quero"];
  it.each(["eu quero", "Eu quero!!", "EU QUERO 2", "Éu quéro 🙋‍♀️", "oi, eu quero esse", "eu   quero"])(
    "matches %j",
    (t) => expect(casaPalavraChave(t, k)).toBe(true),
  );
  it.each(["quero", "euquero", "eu queroo", "eu não quero isso agora? quero sim", "", null, undefined])(
    "does not match %j",
    (t) => expect(casaPalavraChave(t, k)).toBe(false),
  );
});

describe("textoDaSugestao", () => {
  it("greets by first name and quotes the offer", () => {
    const t = textoDaSugestao({ nome: "maria clara", oferta: "Batom Matte R$ 39,90", grupo: "Ofertas", template: null });
    expect(t).toContain("Oi, Maria!");
    expect(t).toContain("“Batom Matte R$ 39,90”");
  });
  it("has no name slot when the name is unusable, and a different text without an offer", () => {
    const t = textoDaSugestao({ nome: "🌸", oferta: null, grupo: null, template: null });
    expect(t.startsWith("Oi! ")).toBe(true);
    expect(t).toContain('"eu quero"');
    expect(t).not.toContain("{");
  });
  it("cuts a long offer and fills a custom template", () => {
    const t = textoDaSugestao({
      nome: "Ana",
      oferta: "x".repeat(900),
      grupo: "VIP",
      template: "Olá {nome}! Do grupo {grupo}: {oferta}",
    });
    expect(t.startsWith("Olá Ana! Do grupo VIP: “")).toBe(true);
    expect(t.length).toBeLessThan(560);
  });
  it("primeiroNome ignores emoji and one-letter names", () => {
    expect(primeiroNome("💄 Bia")).toBeNull();
    expect(primeiroNome("J")).toBeNull();
    expect(primeiroNome("joão da silva")).toBe("João");
  });
});

describe("idNuDaCitada", () => {
  it("takes the bare id out of a full group id", () => {
    expect(idNuDaCitada("true_120363000000000000@g.us_3EB0A1B2C3D4E5F6A7B8_5511999990000@c.us")).toBe(
      "3EB0A1B2C3D4E5F6A7B8",
    );
    expect(idNuDaCitada("3EB0A1B2C3D4E5F6A7B8")).toBe("3EB0A1B2C3D4E5F6A7B8");
    expect(idNuDaCitada("curto")).toBeNull();
  });
});

function mensagem(o: Partial<MensagemDoGrupo> = {}): MensagemDoGrupo {
  return {
    body: "Eu quero!",
    direction: "inbound",
    metadata: {
      group_sender: { name: "Maria Souza", phone: "+5514999990000", lid: null },
      reply_to_body: "Kit Hidratação R$ 89,90 — 3 unidades",
    },
    sentAt: "2026-12-18T22:00:00.000Z",
    channelSessionId: SESS,
    ...o,
  };
}

function porta(o: { settings?: unknown; mensagem?: MensagemDoGrupo | null; grupo?: boolean; sugestao?: "criada" | "sem_agente" | "ja_existe" | "indisponivel" } = {}) {
  const p = {
    configDaOrganizacao: vi.fn<PortaDoPedido["configDaOrganizacao"]>(async () => configDoPedido(o.settings ?? ligado)),
    grupoDaConversa: vi.fn<PortaDoPedido["grupoDaConversa"]>(async () =>
      o.grupo === false ? null : { groupChatId: "120363@g.us", subject: "Ofertas da Loja" },
    ),
    mensagem: vi.fn<PortaDoPedido["mensagem"]>(async () => (o.mensagem === undefined ? mensagem() : o.mensagem)),
    textoDaCitada: vi.fn<PortaDoPedido["textoDaCitada"]>(async () => "Perfume 100ml R$ 120"),
    ultimaPostagemDoGrupo: vi.fn<PortaDoPedido["ultimaPostagemDoGrupo"]>(async () => "Última oferta: Sérum R$ 59"),
    telefoneDoLid: vi.fn<PortaDoPedido["telefoneDoLid"]>(async () => null),
    contatoDoRemetente: vi.fn<PortaDoPedido["contatoDoRemetente"]>(async () => "contato-maria"),
    conversaPrivada: vi.fn<PortaDoPedido["conversaPrivada"]>(async () => PRIVADA),
    gravarSugestao: vi.fn<PortaDoPedido["gravarSugestao"]>(async () => {
      const s = o.sugestao ?? "criada";
      if (s === "sem_agente") return { status: "sem_agente" };
      if (s === "indisponivel") return { status: "indisponivel", motivo: "reply_context_unavailable" };
      return { status: s, draftId: "draft-1" };
    }),
    avisarEquipe: vi.fn<PortaDoPedido["avisarEquipe"]>(async () => {}),
  } satisfies PortaDoPedido;
  return p;
}

const evento = (o: Partial<EventoDoGrupo> = {}): EventoDoGrupo => ({
  organizationId: ORG,
  messageId: MSG,
  conversationId: GRUPO_CONV,
  channelSessionId: SESS,
  bodyPreview: "Eu quero!",
  ...o,
});

describe("processarPedidoDoGrupo", () => {
  it("'eu quero' in an enabled group opens the private conversation and saves a suggestion quoting the offer", async () => {
    const p = porta();
    const r = await processarPedidoDoGrupo(p, evento());
    expect(r).toEqual({ desfecho: "sugestao_criada", conversationId: PRIVADA, draftId: "draft-1" });
    expect(p.contatoDoRemetente).toHaveBeenCalledWith(ORG, { phone: "+5514999990000", lid: null, name: "Maria Souza" });
    expect(p.conversaPrivada).toHaveBeenCalledWith(ORG, "contato-maria", SESS);
    const [, conversa, canal, corpo] = p.gravarSugestao.mock.calls[0]!;
    expect(conversa).toBe(PRIVADA);
    expect(canal).toBe(SESS);
    expect(corpo).toContain("Oi, Maria!");
    expect(corpo).toContain("“Kit Hidratação R$ 89,90 — 3 unidades”");
    expect(p.avisarEquipe).toHaveBeenCalledWith(ORG, PRIVADA, { nome: "Maria Souza", grupo: "Ofertas da Loja" });
  });

  it("organization without the setting: nothing is read past the settings", async () => {
    const p = porta({ settings: {} });
    await expect(processarPedidoDoGrupo(p, evento())).resolves.toEqual({ desfecho: "desligado" });
    expect(p.grupoDaConversa).not.toHaveBeenCalled();
    expect(p.mensagem).not.toHaveBeenCalled();
    expect(p.gravarSugestao).not.toHaveBeenCalled();
  });

  it("a message without the keyword does nothing", async () => {
    const p = porta();
    await expect(processarPedidoDoGrupo(p, evento({ bodyPreview: "Bom dia, grupo!" }))).resolves.toEqual({
      desfecho: "sem_palavra",
    });
    expect(p.grupoDaConversa).not.toHaveBeenCalled();
    expect(p.conversaPrivada).not.toHaveBeenCalled();
  });

  it("a group that is turned off (or outside the allowlist) is ignored", async () => {
    const desligado = porta({ grupo: false });
    await expect(processarPedidoDoGrupo(desligado, evento())).resolves.toEqual({ desfecho: "grupo_fora" });
    expect(desligado.mensagem).not.toHaveBeenCalled();

    const foraDaLista = porta({
      settings: { group_order_intake: { enabled: true, group_chat_ids: ["999@g.us"] } },
    });
    await expect(processarPedidoDoGrupo(foraDaLista, evento())).resolves.toEqual({ desfecho: "grupo_fora" });
    expect(foraDaLista.conversaPrivada).not.toHaveBeenCalled();
  });

  it("a sender known only by lid, with no phone on file, gets no conversation", async () => {
    const p = porta({
      mensagem: mensagem({ metadata: { group_sender: { name: "Maria", phone: null, lid: "75235009282237" } } }),
    });
    await expect(processarPedidoDoGrupo(p, evento())).resolves.toEqual({ desfecho: "remetente_sem_telefone" });
    expect(p.telefoneDoLid).toHaveBeenCalledWith(ORG, "75235009282237");
    expect(p.contatoDoRemetente).not.toHaveBeenCalled();
    expect(p.conversaPrivada).not.toHaveBeenCalled();
    expect(p.gravarSugestao).not.toHaveBeenCalled();
  });

  it("a sender known only by lid whose contact has a phone is reached on that phone", async () => {
    const p = porta({
      mensagem: mensagem({ metadata: { group_sender: { name: "Maria", phone: null, lid: "75235009282237" } } }),
    });
    p.telefoneDoLid.mockResolvedValueOnce("+5514999990000");
    await expect(processarPedidoDoGrupo(p, evento())).resolves.toMatchObject({ desfecho: "sugestao_criada" });
    expect(p.contatoDoRemetente).toHaveBeenCalledWith(ORG, { phone: "+5514999990000", lid: "75235009282237", name: "Maria" });
  });

  it("without the sender in the metadata, nothing is created", async () => {
    const p = porta({ mensagem: mensagem({ metadata: {} }) });
    await expect(processarPedidoDoGrupo(p, evento())).resolves.toEqual({ desfecho: "sem_remetente" });
    expect(p.conversaPrivada).not.toHaveBeenCalled();
  });

  it("the business's own message in the group never triggers it", async () => {
    const p = porta({ mensagem: mensagem({ direction: "outbound" }) });
    await expect(processarPedidoDoGrupo(p, evento())).resolves.toEqual({ desfecho: "nao_recebida" });
    expect(p.conversaPrivada).not.toHaveBeenCalled();
  });

  it("not a reply: quotes the quoted row, else the business's last post in the group", async () => {
    const pelaLinha = porta({
      mensagem: mensagem({
        metadata: {
          group_sender: { name: "Ana", phone: "+5514988887777", lid: null },
          reply_to_external_id: "true_120363@g.us_3EB0A1B2C3D4E5F6A7B8_5514@c.us",
        },
      }),
    });
    await processarPedidoDoGrupo(pelaLinha, evento());
    expect(pelaLinha.gravarSugestao.mock.calls[0]![3]).toContain("“Perfume 100ml R$ 120”");

    const semCitacao = porta({
      mensagem: mensagem({ metadata: { group_sender: { name: "Ana", phone: "+5514988887777", lid: null } } }),
    });
    await processarPedidoDoGrupo(semCitacao, evento());
    expect(semCitacao.ultimaPostagemDoGrupo).toHaveBeenCalledWith(ORG, GRUPO_CONV, "2026-12-18T22:00:00.000Z");
    expect(semCitacao.gravarSugestao.mock.calls[0]![3]).toContain("“Última oferta: Sérum R$ 59”");
  });

  it("no published agent on the number: the conversation is opened, no suggestion, no push", async () => {
    const p = porta({ sugestao: "sem_agente" });
    await expect(processarPedidoDoGrupo(p, evento())).resolves.toEqual({ desfecho: "sem_agente", conversationId: PRIVADA });
    expect(p.avisarEquipe).not.toHaveBeenCalled();
  });

  it("a pending suggestion already there is kept, and nobody is pushed again", async () => {
    const p = porta({ sugestao: "ja_existe" });
    await expect(processarPedidoDoGrupo(p, evento())).resolves.toEqual({
      desfecho: "sugestao_existente",
      conversationId: PRIVADA,
      draftId: "draft-1",
    });
    expect(p.avisarEquipe).not.toHaveBeenCalled();
  });

  it("a blocked or anonymized contact (fn_reply_begin refuses) is an outcome, not a retry", async () => {
    const p = porta({ sugestao: "indisponivel" });
    await expect(processarPedidoDoGrupo(p, evento())).resolves.toEqual({
      desfecho: "sugestao_indisponivel",
      conversationId: PRIVADA,
    });
    expect(p.avisarEquipe).not.toHaveBeenCalled();
    expect(motivoConhecido(new Error("reply_context_unavailable"))).toBe("reply_context_unavailable");
    expect(motivoConhecido({ message: "reply_agent_stale" })).toBe("reply_agent_stale");
    expect(motivoConhecido(new Error("connection refused"))).toBeNull();
  });
});
