/**
 * In `own_and_sector`, a restricted member controls the conversations of their own sector.
 *
 * Upstream's control rule (`lib/inbox/controle-da-conversa.ts`, #2848) asks
 * `fn_can_view_conversation`, which reads only the owner and the visibility mode. In
 * `own_and_sector` it answers false for everyone but the owner, so an agent could see and
 * reply to the conversations of their sector (migration 9214) but could no longer close,
 * reopen or take them. Measured at RBCOR after 2.30.0 (2026-12-21): the Unit 2 desk, the only
 * agent with a sector, got "O convite permite responder..." on every close.
 *
 * Here the sector counts as control, as it already counts as visibility: the conversation's
 * `sector_id` must be one of the caller's sectors in this organization, read from
 * `fn_conversation_sector_scope()`, the same source `conversations_select` uses. That function
 * returns no rows outside `own_and_sector` and for viewer, manager and admin, so nothing changes
 * for any other mode or role. An invitation (participant) still grants reading and replying only.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

export async function controlaPeloSetor(
  supabase: SupabaseClient,
  organizationId: string,
  sectorId: string | null | undefined,
): Promise<boolean> {
  if (!sectorId) return false;
  const { data, error } = await supabase.rpc("fn_conversation_sector_scope");
  if (error || !Array.isArray(data)) return false;
  return (data as Array<{ organization_id: string; sector_id: string }>).some(
    (linha) => linha.organization_id === organizationId && linha.sector_id === sectorId,
  );
}
