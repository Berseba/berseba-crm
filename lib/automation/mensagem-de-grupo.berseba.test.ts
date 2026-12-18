// @vitest-environment node
/**
 * Berseba: the `message.group_received` automation trigger ("Quando chegar mensagem num grupo
 * ligado"), the management side of the group "eu quero".
 *
 * Runs the REAL engine and the REAL `add_tag` / `create_or_move_lead` actions against the
 * in-memory database double of the funnel routes, like `message-sent.test.ts`. Each "does not run"
 * case has a control that does run with the same world.
 */
import { describe, expect, it, vi } from "vitest";

const originRpc = vi.hoisted(() =>
  vi.fn(async (_fn: string, _args: unknown) => ({ data: null, error: null })),
);
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc: originRpc }) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

import { TRIGGER_LABELS } from "@/app/app/webhooks/_components/labels";
import { CURATED_FIELDS } from "@/app/app/webhooks/_components/RuleEditor";
import "@/lib/automation/actions/add-tag";
import "@/lib/automation/actions/create-or-move-lead";
import { automationRulesHandler } from "@/lib/automation/engine.handler";
import { buildContext, runAutomationForEvent } from "@/lib/automation/engine";
import {
  acoesForaDoGatilhoDeGrupo,
  GROUP_MESSAGE_TRIGGER,
} from "@/lib/automation/mensagem-de-grupo.berseba";
import type { EventRow } from "@/lib/event-log/dispatcher";
import { DICIONARIO } from "@/lib/i18n/dicionario";
import {
  createAutomationRuleSchema,
  ENTIDADE_ESPERADA_POR_GATILHO,
  TRIGGER_EVENTS,
} from "@/lib/schemas/webhooks";
import { ORG_ID, PIPE, etapa, funilRow, makeDb } from "@/tests/helpers/stages-db-double";

const GROUP_CONTACT = "contato-do-grupo";
const GROUP_CONV = "conversa-do-grupo";
const SENDER = "contato-maria";
const MESSAGE = "msg-eu-quero";
const RULE = "rule-eu-quero";
const NOVO_PEDIDO = etapa({ id: "novo-pedido", name: "Novo pedido", position: 1000 });

type Row = Record<string, unknown>;

interface World {
  body?: string;
  sender?: Row | null;
  senderIsContact?: boolean;
  groupEnabled?: boolean;
  direction?: string;
  actions?: Row[];
}

function world(w: World = {}) {
  const db = makeDb({
    contacts: [
      {
        id: GROUP_CONTACT,
        organization_id: ORG_ID,
        name: "Ofertas da Loja",
        tags: [],
        kind: "whatsapp_group",
      },
      ...(w.senderIsContact === false
        ? []
        : [
            {
              id: SENDER,
              organization_id: ORG_ID,
              name: "Maria",
              phone_number: "+5514999990000",
              tags: [],
              kind: "person",
            },
          ]),
    ],
    pipelines: [funilRow({ id: PIPE, name: "Loja" })],
    stages: [NOVO_PEDIDO],
    leads: [],
    automationRules: [
      {
        id: RULE,
        organization_id: ORG_ID,
        name: "Eu quero vira pedido",
        trigger_event: GROUP_MESSAGE_TRIGGER,
        is_active: true,
        conditions: [{ field: "event.body_preview", op: "contains", value: "eu quero" }],
        actions: w.actions ?? [
          { type: "create_or_move_lead", config: { pipeline_id: PIPE, stage_id: NOVO_PEDIDO.id } },
          { type: "add_tag", config: { tags: ["eu quero"] } },
        ],
        run_count: 0,
      },
    ],
  });
  const tables = db.tabelas as unknown as Record<string, Row[]>;
  tables.messages = [
    {
      id: MESSAGE,
      organization_id: ORG_ID,
      conversation_id: GROUP_CONV,
      channel_session_id: "sessao-1",
      contact_id: GROUP_CONTACT,
      direction: w.direction ?? "inbound",
      body: w.body ?? "Eu quero!!",
      type: "text",
      sent_at: "2026-12-18T22:00:00.000Z",
      metadata: {
        ...(w.sender === null
          ? {}
          : {
              group_sender: w.sender ?? { name: "Maria Souza", phone: "+5514999990000", lid: null },
            }),
        reply_to_body: "Kit Hidratação R$ 89,90",
      },
    },
  ];
  tables.conversations = [
    { id: GROUP_CONV, organization_id: ORG_ID, contact_id: GROUP_CONTACT, is_group: true },
  ];
  tables.channel_session_groups = [
    {
      id: "g1",
      organization_id: ORG_ID,
      conversation_id: GROUP_CONV,
      group_chat_id: "120363@g.us",
      subject: "Ofertas da Loja",
      enabled: w.groupEnabled ?? true,
    },
  ];
  tables.contact_phones = [];
  tables.automation_rule_runs = [];
  const created: Row[] = [];
  const recordRpc = db.client.rpc;
  db.client.rpc = async (nome: string, args: unknown) => {
    if (nome === "fn_upsert_wa_contact") {
      const a = args as { p_phone: string; p_notify: string | null };
      const row = {
        id: "contato-novo",
        organization_id: ORG_ID,
        name: a.p_notify,
        phone_number: a.p_phone,
        tags: [],
        kind: "person",
      };
      tables.contacts!.push(row);
      created.push(row);
      return { data: row.id, error: null };
    }
    if (nome === "fn_lead_adicionar_etiquetas") {
      const { p_lead, p_etiquetas } = args as { p_lead: string; p_etiquetas: string[] };
      const lead = tables.crm_leads!.find((l) => l.id === p_lead);
      if (!lead) return { data: null, error: null };
      const before = (lead.tags as string[] | undefined) ?? [];
      lead.tags = [...before, ...p_etiquetas.filter((t) => !before.includes(t))];
      return { data: { tags: lead.tags, adicionadas: p_etiquetas }, error: null };
    }
    return recordRpc(nome, args);
  };
  return {
    tables,
    created,
    admin: db.client as unknown as Parameters<typeof runAutomationForEvent>[0],
  };
}

/** As `fn_emit_message_event` emits it: the GROUP's contact and conversation. */
function groupEvent(): EventRow {
  return {
    id: "evt-grupo",
    organization_id: ORG_ID,
    event_type: GROUP_MESSAGE_TRIGGER,
    entity_kind: "message",
    entity_id: MESSAGE,
    payload: {
      message_id: MESSAGE,
      conversation_id: GROUP_CONV,
      contact_id: GROUP_CONTACT,
      direction: "inbound",
      channel_session_id: "sessao-1",
      body_preview: "Eu quero!!",
    },
    metadata: {},
    consumed_by: [],
    attempts: 0,
  };
}

const leadsOf = (tables: Record<string, Row[]>, contactId: string) =>
  (tables.crm_leads ?? []).filter((l) => l.contact_id === contactId);

describe("message.group_received: registration", () => {
  it("is declared in the single source, subscribed by the handler, labelled and translated", () => {
    expect(TRIGGER_EVENTS as readonly string[]).toContain(GROUP_MESSAGE_TRIGGER);
    expect(ENTIDADE_ESPERADA_POR_GATILHO[GROUP_MESSAGE_TRIGGER]).toBe("message");
    expect(automationRulesHandler.events).toContain(GROUP_MESSAGE_TRIGGER);
    expect(TRIGGER_LABELS[GROUP_MESSAGE_TRIGGER]).toBe("Quando chegar mensagem num grupo ligado");
    expect(DICIONARIO["Quando chegar mensagem num grupo ligado"]?.es).toBeTruthy();
    expect(CURATED_FIELDS[GROUP_MESSAGE_TRIGGER].map((f) => f.value)).toContain(
      "event.body_preview",
    );
  });

  it("a rule on this trigger cannot write to the customer; tag, card, task and notice are fine", () => {
    const base = { name: "r", trigger_event: GROUP_MESSAGE_TRIGGER, conditions: [] };
    const ok = createAutomationRuleSchema.safeParse({
      ...base,
      actions: [
        { type: "add_tag", config: { tags: ["eu quero"] } },
        {
          type: "create_or_move_lead",
          config: { pipeline_id: PIPE, stage_id: "66666666-6666-4666-8666-666666666666" },
        },
      ],
    });
    expect(ok.success).toBe(true);
    for (const tipo of [
      "send_whatsapp_message",
      "send_ai_message",
      "start_message_flow",
      "send_email",
    ]) {
      expect(acoesForaDoGatilhoDeGrupo(GROUP_MESSAGE_TRIGGER, [{ type: tipo }])).toEqual([tipo]);
    }
    expect(
      acoesForaDoGatilhoDeGrupo("message.received", [{ type: "send_whatsapp_message" }]),
    ).toEqual([]);
    const recusada = createAutomationRuleSchema.safeParse({
      ...base,
      actions: [{ type: "send_whatsapp_message", config: { message: "oi" } }],
    });
    expect(recusada.success).toBe(false);
  });
});

describe("message.group_received: context", () => {
  it("the contact is the SENDER, never the group, and the event exposes text, group and offer", async () => {
    const { admin } = world();
    const ctx = await buildContext(admin, groupEvent());
    expect((ctx.contact as Row).id).toBe(SENDER);
    expect(ctx.event).toMatchObject({
      body_preview: "Eu quero!!",
      contact_id: SENDER,
      conversation_id: null,
      group_conversation_id: GROUP_CONV,
      group_chat_id: "120363@g.us",
      group_subject: "Ofertas da Loja",
      sender_name: "Maria Souza",
      sender_phone: "+5514999990000",
      reply_to_body: "Kit Hidratação R$ 89,90",
    });
  });
});

describe("message.group_received: the rule runs for the sender", () => {
  it("'eu quero' opens the card in Novo pedido for the sender and tags it; the group gets nothing", async () => {
    const { tables, admin } = world();
    const r = await runAutomationForEvent(admin, groupEvent());
    expect(r.status).toBe("ok");
    const leads = leadsOf(tables, SENDER);
    expect(leads).toHaveLength(1);
    expect(leads[0]).toMatchObject({ stage_id: NOVO_PEDIDO.id });
    expect(leads[0]!.tags).toContain("eu quero");
    expect(leadsOf(tables, GROUP_CONTACT)).toHaveLength(0);
  });

  it("CONTROL: a message without the keyword runs nothing", async () => {
    const { tables, admin } = world({ body: "Bom dia, grupo!" });
    await runAutomationForEvent(admin, groupEvent());
    expect(tables.crm_leads ?? []).toHaveLength(0);
  });

  it("a group turned off is skipped before any rule", async () => {
    const { tables, admin } = world({ groupEnabled: false });
    const r = await runAutomationForEvent(admin, groupEvent());
    expect(r).toMatchObject({ status: "skipped", detail: "group_not_enabled" });
    expect(tables.crm_leads ?? []).toHaveLength(0);
  });

  it("the business's own message in the group is skipped", async () => {
    const { tables, admin } = world({ direction: "outbound" });
    const r = await runAutomationForEvent(admin, groupEvent());
    expect(r).toMatchObject({ status: "skipped", detail: "not_inbound" });
    expect(tables.crm_leads ?? []).toHaveLength(0);
  });

  it("a sender who is not a contact yet becomes one only after the rule matched", async () => {
    const semPalavra = world({ senderIsContact: false, body: "Bom dia" });
    await runAutomationForEvent(semPalavra.admin, groupEvent());
    expect(semPalavra.created).toHaveLength(0);

    const { tables, created, admin } = world({ senderIsContact: false });
    await runAutomationForEvent(admin, groupEvent());
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ phone_number: "+5514999990000", name: "Maria Souza" });
    expect(leadsOf(tables, "contato-novo")).toHaveLength(1);
  });

  it("a sender known only by lid, with no phone on file: no contact is created, the actions skip", async () => {
    const { tables, created, admin } = world({
      senderIsContact: false,
      sender: { name: "Maria", phone: null, lid: "75235009282237" },
    });
    const r = await runAutomationForEvent(admin, groupEvent());
    expect(r.status).not.toBe("error");
    expect(created).toHaveLength(0);
    expect(tables.crm_leads ?? []).toHaveLength(0);
    const run = (tables.automation_rule_runs ?? [])[0] as
      { actions_result?: Array<{ status: string }> } | undefined;
    expect(run?.actions_result?.every((a) => a.status === "skipped")).toBe(true);
  });

  it("a send action saved before (or through the database) never runs from this trigger", async () => {
    const { tables, admin } = world({
      actions: [
        { type: "send_whatsapp_message", config: { message: "Oi!" } },
        { type: "add_tag", config: { tags: ["eu quero"], destino: "contato" } },
      ],
    });
    await runAutomationForEvent(admin, groupEvent());
    const run = (tables.automation_rule_runs ?? [])[0] as
      { actions_result?: Array<{ type: string }> } | undefined;
    expect(run?.actions_result?.map((a) => a.type)).toEqual(["add_tag"]);
  });
});
