/**
 * A manual contact opens no conversation when the organization has more than one number.
 *
 * Upstream's rule (`./conversa-ao-criar.ts`) opens the new contact's conversation on the
 * oldest number that can send. With one number that is the right one. With two, the oldest
 * wins by age, not by intent: at a clinic with one WhatsApp per unit, a contact typed in by
 * the Unit 1 desk got an empty conversation on the Unit 2 number, and the desk then opened
 * the real one on Unit 1 seconds later (measured on 2026-12-18, two contacts).
 *
 * Who creates a contact in an organization with several numbers already picks the number:
 * "Salvar e iniciar conversa" and the Inbox "Iniciar conversa" go through the channel picker,
 * and that path claims the conversation for whoever opened it. So here the count uses the
 * picker's own rule (`candidatosParaConversaNova`): if the picker would show two or more
 * numbers, the automatic conversation is skipped and the person chooses.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { ARCHIVED_AT, queryTolerantToMissingArchived } from "@/lib/channels/archived";
import { candidatosParaConversaNova, type CanalObservado } from "@/lib/channels/conversa-nova";

const COLUMNS = "id, provider, status, waha_session_name, metadata, phone_number";

/**
 * True when the channel picker would offer more than one number. A failed read answers
 * false, which keeps upstream's behaviour (open on the oldest number).
 */
export async function temMaisDeUmNumero(
  supabase: SupabaseClient,
  organizationId: string,
): Promise<boolean> {
  const listar = (withArchived: boolean) => {
    const q = supabase
      .from("channel_sessions")
      .select(withArchived ? `${COLUMNS}, ${ARCHIVED_AT}` : COLUMNS)
      .eq("organization_id", organizationId);
    return withArchived ? q.is(ARCHIVED_AT, null) : q;
  };
  const { data, error } = await queryTolerantToMissingArchived(
    () => listar(true),
    () => listar(false),
  );
  if (error) return false;
  return candidatosParaConversaNova(data as CanalObservado[] | null).length > 1;
}
