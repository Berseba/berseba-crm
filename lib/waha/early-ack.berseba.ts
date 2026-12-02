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
 *
 * Times: an archived ack was seen arriving at most `EARLY_ACK_WINDOW_MS` ago, so
 * `handleAck` stamps `delivered_at`/`read_at` with now, as it does for any live
 * ack. An ack that only travels inside the message payload (a replay of a
 * message hours or days old) has no time of its own: it moves the status and
 * leaves the times empty rather than stamping the replay time.
 */
import { logger } from "@/lib/logger";
import type { Admin } from "@/lib/waha/ingest";
import { bareWaMessageId } from "@/lib/waha/message-id";

/** How far back an ack can wait for its row. The send takes seconds; media, longer. */
const EARLY_ACK_WINDOW_MS = 10 * 60 * 1000;

/**
 * Applies the highest ack known for `externalId` (any archived `message.ack` of
 * this channel from the last minutes, and the payload's own, `knownAck`) when it
 * is delivered or read. `externalId` is the id as the caller has it (bare or
 * `true_<chat>_<bare>`): `handleAck` matches both forms.
 *
 * Returns the ack applied (2 or 3), or null when there was none. Never throws:
 * the message already left, and this only corrects its status (a factory for
 * `admin` keeps a failure to build the client inside this promise).
 */
export async function applyEarlyAck(
  adminOrFactory: Admin | (() => Admin),
  session: { id: string; organization_id: string },
  externalId: string,
  knownAck: number | null = null,
): Promise<number | null> {
  try {
    const bare = bareWaMessageId(externalId);
    // Groups keep the intact id (`canonicalWahaExternalId`); and a bare id that is
    // not alphanumeric would be a LIKE pattern, not a value.
    if (externalId.includes("@g.us") || !/^[A-Za-z0-9]+$/.test(bare)) return null;

    const admin = typeof adminOrFactory === "function" ? adminOrFactory() : adminOrFactory;
    const { data, error } = await admin
      .from("webhook_events_log")
      .select("external_id, ack:payload_parsed->payload->ack")
      .eq("organization_id", session.organization_id)
      .eq("channel_session_id", session.id)
      .eq("provider", "waha")
      .eq("event_type", "message.ack")
      .gte("received_at", new Date(Date.now() - EARLY_ACK_WINDOW_MS).toISOString())
      // The ack id is `true_<chat>_<bare>`, and the chat may be `@lid` or `@c.us`
      // for the same contact, even between two acks of one message (the server
      // ack echoes the send's address, the phone's receipt its own): match the
      // suffix, as `removerEcoDoProprioEnvio` does, then check it exactly below.
      .like("external_id", `%\\_${bare}`)
      .limit(20);
    if (error) {
      logger.warn("waha.early_ack: archive not read", {
        organization_id: session.organization_id,
        detail: error.message,
      });
    }
    let archived = 0;
    for (const row of (data ?? []) as Array<{ external_id: string | null; ack: unknown }>) {
      if (row.external_id && bareWaMessageId(row.external_id) === bare && typeof row.ack === "number") {
        archived = Math.max(archived, row.ack);
      }
    }
    const carried = knownAck ?? 0;
    if (archived < 2 && carried < 2) return null;

    // Dynamic: `ingest.ts` imports this file.
    const { handleAck } = await import("@/lib/waha/ingest");
    if (archived >= 2) await handleAck(admin, session, { id: externalId, ack: archived });
    if (carried > archived && carried >= 2) {
      await handleAck(admin, session, { id: externalId, ack: carried }, { carimbar: false });
    }
    return Math.max(archived, carried);
  } catch (err) {
    logger.warn("waha.early_ack: not applied", {
      organization_id: session.organization_id,
      detail: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}
