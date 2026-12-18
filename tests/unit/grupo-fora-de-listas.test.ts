import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { webPushInboundHandler } from "@/lib/notifications/push.handler";
import { ensureHandlersRegistered } from "@/lib/event-log/register-handlers";
import { GROUP_ORDER_INTAKE_KEY } from "@/lib/grupos/pedido-no-privado.berseba";

describe("grupos: quem escuta e quem não escuta", () => {
  it("a notificação do atendente escuta mensagem de grupo", () => {
    expect(webPushInboundHandler.events).toContain("message.group_received");
  });

  // Berseba (#226): two more listeners, each one written for a group message.
  // `group-order-intake.v1` acts on the SENDER (a private draft, nothing sent);
  // the automation engine swaps the event for one about the sender before any
  // rule runs (`lib/automation/mensagem-de-grupo.berseba.ts`), so the group
  // placeholder contact never reaches an action. Anyone else is still refused.
  it("nenhum outro consumidor registrado escuta message.group_received", async () => {
    const { getRegisteredHandlers } = await import("@/lib/event-log/dispatcher");
    ensureHandlersRegistered();
    const escutam = getRegisteredHandlers()
      .filter((h) => h.events.includes("message.group_received"))
      .map((h) => h.key)
      .sort();
    expect(escutam).toEqual(["automation-rules", GROUP_ORDER_INTAKE_KEY, webPushInboundHandler.key].sort());
  });

  it("listagem de contatos e audiência de campanha excluem o contato de grupo", () => {
    for (const arquivo of ["app/api/v1/contacts/_handler.ts", "lib/campanhas/consulta-de-audiencia.ts"]) {
      expect(readFileSync(arquivo, "utf8"), arquivo).toMatch(/\.eq\(\s*["']kind["']\s*,\s*["']person["']\s*\)/);
    }
  });
});
