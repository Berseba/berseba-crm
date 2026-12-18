/**
 * Berseba: consumer of `message.group_received` for the "eu quero" rule
 * (`./pedido-no-privado.berseba.ts`). Off unless the organization turned it on.
 */
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { canalDoEventoDesativado } from "@/lib/channels/desativado";
import type { EventHandler, EventRow, HandlerResult } from "@/lib/event-log/dispatcher";
import { logger } from "@/lib/logger";
import { NOTIFY_KINDS } from "@/lib/notifications/kinds";
import { enviarPushAQuemVeAConversa } from "@/lib/notifications/web_push";
import { createAdminClient } from "@/lib/supabase/admin";

import {
  criarPortaDoPedido,
  GROUP_ORDER_INTAKE_KEY,
  primeiroNome,
  processarPedidoDoGrupo,
  type PortaDoPedido,
} from "./pedido-no-privado.berseba";

const texto = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

/** The team learns there is a suggestion to review; the push opens the private conversation. */
const avisarEquipe: PortaDoPedido["avisarEquipe"] = async (org, conversationId, e) => {
  try {
    const quem = primeiroNome(e.nome) ?? "Alguém";
    await enviarPushAQuemVeAConversa(org, conversationId, {
      title: "Pedido pelo grupo",
      body: `${quem} disse "eu quero"${e.grupo ? ` no grupo ${e.grupo}` : " no grupo"}. A resposta está pronta para você revisar.`,
      corpoSemPrevia: "Um pedido do grupo está pronto para você revisar.",
      tag: `${NOTIFY_KINDS.message_inbound.tagPrefix}:${conversationId}`,
      href: `/app/inbox?id=${conversationId}`,
      tipo: "message",
    });
  } catch (err) {
    // The suggestion is already saved; a push that failed must not redo it.
    logger.warn("[group-order-intake] team push failed", {
      organization_id: org,
      conversation_id: conversationId,
      detail: err instanceof Error ? err.message : String(err),
    });
  }
};

export const pedidoNoPrivadoHandler: EventHandler = {
  key: GROUP_ORDER_INTAKE_KEY,
  // It prepares a message to a customer: a stopped organization does not get one.
  naOrgParada: "pula",
  events: ["message.group_received"],
  async handle(row: EventRow): Promise<HandlerResult> {
    const admin = createAdminClient();
    if (await canalDoEventoDesativado(admin, row.organization_id, row.payload)) {
      return { consumer_key: GROUP_ORDER_INTAKE_KEY, status: "skipped", detail: "canal_desativado" };
    }
    const r = await processarPedidoDoGrupo(criarPortaDoPedido(admin, getRequestPool, avisarEquipe), {
      organizationId: row.organization_id,
      messageId: texto(row.payload.message_id),
      conversationId: texto(row.payload.conversation_id),
      channelSessionId: texto(row.payload.channel_session_id),
      bodyPreview: texto(row.payload.body_preview),
    });
    if (r.desfecho !== "desligado" && r.desfecho !== "sem_palavra") {
      logger.info("[group-order-intake] outcome", {
        organization_id: row.organization_id,
        outcome: r.desfecho,
        conversation_id: r.conversationId ?? null,
        draft_id: r.draftId ?? null,
      });
    }
    return {
      consumer_key: GROUP_ORDER_INTAKE_KEY,
      status: r.desfecho === "sugestao_criada" ? "ok" : "skipped",
      detail: r.draftId ? `${r.desfecho}:${r.draftId}` : r.desfecho,
    };
  },
};
