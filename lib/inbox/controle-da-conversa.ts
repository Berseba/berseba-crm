import type { SupabaseClient } from "@supabase/supabase-js";

import { ApiError } from "@/lib/api/types";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import { traduzir } from "@/lib/i18n/dicionario";

/**
 * O convite amplia leitura e resposta, não a autoridade sobre o atendimento.
 * Reusa a régua anterior ao convite, que também protege fn_conversation_assign.
 * Assim a concessão nova não atravessa uma escrita feita com service role, e
 * quem já podia controlar a conversa mantém o comportamento distribuído.
 */
export async function exigirControleDaConversa(
  supabase: SupabaseClient,
  ctx: HandlerCtx,
  conversa: { id?: string; assigned_to_user_id: string | null; sector_id?: string | null },
): Promise<void> {
  if (ctx.actor.type !== "user" || conversa.assigned_to_user_id === ctx.actor.id) return;
  const { data, error } = await supabase.rpc("fn_can_view_conversation", {
    p_org: ctx.organization_id,
    p_assigned_to_user_id: conversa.assigned_to_user_id,
  });
  if (error) throw new ApiError(500, "internal_error", undefined, ctx.requestId, error.message);
  if (data === true) return;
  if (await controlaPeloSetor(supabase, ctx, conversa)) return;
  throw new ApiError(403, "forbidden", undefined, ctx.requestId,
    traduzir("O convite permite responder, sem mudar o responsável ou encerrar o atendimento.", ctx.idioma ?? "pt-BR"));
}

/**
 * Berseba: in `visibility_mode = 'own_and_sector'` (migration 9214) an agent
 * sees the conversations of her own sector, including a colleague's and the
 * unassigned ones, but `fn_can_view_conversation` does not know sectors (its
 * ladder falls to `else false`). Without this, an agent with no conversation
 * of her own could not close or take any of them (RBCOR, 2026-12-21). The
 * sector rule is the same one `conversations_select` reads:
 * `fn_conversation_sector_scope()` returns the caller's (organization, sector)
 * pairs only in that mode and only for restricted roles; zero rows elsewhere.
 */
async function controlaPeloSetor(
  supabase: SupabaseClient,
  ctx: HandlerCtx,
  conversa: { id?: string; sector_id?: string | null },
): Promise<boolean> {
  const { data: escopo, error } = await supabase.rpc("fn_conversation_sector_scope");
  if (error) throw new ApiError(500, "internal_error", undefined, ctx.requestId, error.message);
  const setores = new Set(
    (Array.isArray(escopo) ? (escopo as { organization_id: string; sector_id: string }[]) : [])
      .filter((s) => s.organization_id === ctx.organization_id)
      .map((s) => s.sector_id),
  );
  if (setores.size === 0) return false;

  let setor = conversa.sector_id;
  if (setor === undefined && conversa.id) {
    const { data: linha, error: erroDaLinha } = await supabase
      .from("conversations")
      .select("sector_id")
      .eq("id", conversa.id)
      .eq("organization_id", ctx.organization_id)
      .maybeSingle();
    if (erroDaLinha) throw new ApiError(500, "internal_error", undefined, ctx.requestId, erroDaLinha.message);
    setor = (linha as { sector_id: string | null } | null)?.sector_id ?? null;
  }
  return typeof setor === "string" && setores.has(setor);
}
