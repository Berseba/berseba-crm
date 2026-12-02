/**
 * Berseba (#200, BERSEBA.md): the channel boundary for `applyEarlyAck`, so the
 * send handler does not name the provider (`pnpm lint:channels`), as
 * `endereco-da-ultima-recebida.ts` does. Only the WAHA transport acks a send
 * before the send call returns its id; other channels and groups do nothing.
 */
import type { Admin } from "@/lib/waha/ingest";
import { applyEarlyAck } from "@/lib/waha/early-ack.berseba";

export async function aplicarAckAntecipadoDoEnvio(
  admin: () => Admin,
  args: {
    provider: string | null | undefined;
    isGroup: boolean | null | undefined;
    channelSessionId: string;
    organizationId: string;
    externalId: string;
  },
): Promise<void> {
  if (args.provider !== "waha" || args.isGroup) return;
  await applyEarlyAck(admin, { id: args.channelSessionId, organization_id: args.organizationId }, args.externalId);
}
