/**
 * Berseba (#200, BERSEBA.md): a WhatsApp ack that arrived before its row had an
 * `external_id` is applied once the row has it.
 *
 * NOWEB fires `message.ack` within a second of a send, and two writers give the
 * row its id later than that: the CRM send (`marcarEnviada`, when the adapter
 * returns) and the phone echo (`message.any`, which often lands after ack 2).
 * `handleAck` matches nothing, the ack is dropped and the row stays "sent". A
 * phone message WAHA replays also carries its final ack in the payload.
 *
 * Both WAHA webhook routes archive every event in `webhook_events_log` BEFORE
 * handling it. Reading the archive AFTER the row got its id therefore leaves no
 * gap: an ack archived later is handled after the row exists, and finds it. No
 * new table or cache: the archive is already written, indexed by organization
 * and time, and kept for 30 days. The ack goes through upstream's own
 * `handleAck` (status only moves forward, each timestamp is stamped once).
 */
import { logger } from "@/lib/logger";
import type { Admin } from "@/lib/waha/ingest";
import { bareWaMessageId } from "@/lib/waha/message-id";

/** How far back an ack can wait for its row. The send takes seconds; media, longer. */
const EARLY_ACK_WINDOW_MS = 10 * 60 * 1000;

/**
 * Applies the highest ack known for `externalId` (the payload's own, `knownAck`,
 * and any archived `message.ack` from the last minutes) when it is delivered or
 * read. Never throws: the message already left, and this only corrects its status
 * (a factory for `admin` keeps a failure to build the client inside that promise).
 */
export async function applyEarlyAck(
  adminOrFactory: Admin | (() => Admin),
  session: { id: string; organization_id: string },
  externalId: string,
  knownAck: number | null = null,
): Promise<void> {
  try {
    const bare = bareWaMessageId(externalId);
    // Groups keep the intact id (`canonicalWahaExternalId`); and a bare id that is
    // not alphanumeric would be a LIKE pattern, not a value.
    if (externalId.includes("@g.us") || !/^[A-Za-z0-9]+$/.test(bare)) return;

    const admin = typeof adminOrFactory === "function" ? adminOrFactory() : adminOrFactory;
    let ack = knownAck ?? 0;
    if (ack < 3) {
      const { data, error } = await admin
        .from("webhook_events_log")
        .select("external_id, ack:payload_parsed->payload->ack")
        .eq("organization_id", session.organization_id)
        .eq("provider", "waha")
        .eq("event_type", "message.ack")
        .gte("received_at", new Date(Date.now() - EARLY_ACK_WINDOW_MS).toISOString())
        // The ack id is `true_<chat>_<bare>`, and the chat may be `@lid` or `@c.us`
        // for the same contact: match the suffix, as `removerEcoDoProprioEnvio` does.
        .like("external_id", `%\\_${bare}`)
        .limit(20);
      if (error) {
        logger.warn("waha.early_ack: archive not read", {
          organization_id: session.organization_id,
          detail: error.message,
        });
        return;
      }
      for (const row of (data ?? []) as Array<{ external_id: string | null; ack: unknown }>) {
        if (row.external_id && bareWaMessageId(row.external_id) === bare && typeof row.ack === "number") {
          ack = Math.max(ack, row.ack);
        }
      }
    }
    if (ack < 2) return;

    // Dynamic: `ingest.ts` imports this file.
    const { handleAck } = await import("@/lib/waha/ingest");
    await handleAck(admin, session, { id: bare, ack });
  } catch (err) {
    logger.warn("waha.early_ack: not applied", {
      organization_id: session.organization_id,
      detail: err instanceof Error ? err.message : String(err),
    });
  }
}
