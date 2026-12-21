import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

import type { HandlerCtx } from "@/lib/api/handlers/types";
import { exigirControleDaConversa } from "./controle-da-conversa";

const ORG = "11111111-1111-4111-8111-111111111111";
const OUTRA_ORG = "22222222-2222-4222-8222-222222222222";
const LETICIA = "33333333-3333-4333-8333-333333333333";
const COLEGA = "44444444-4444-4444-8444-444444444444";
const SETOR = "55555555-5555-4555-8555-555555555555";
const OUTRO_SETOR = "66666666-6666-4666-8666-666666666666";

const ctx = {
  organization_id: ORG,
  requestId: "req-1",
  actor: { type: "user", id: LETICIA },
} as unknown as HandlerCtx;

function clienteFalso(opcoes: {
  podeVer: boolean;
  escopo: { organization_id: string; sector_id: string }[];
  setorDaLinha?: string | null;
}) {
  return {
    rpc: async (fn: string) => {
      if (fn === "fn_can_view_conversation") return { data: opcoes.podeVer, error: null };
      if (fn === "fn_conversation_sector_scope") return { data: opcoes.escopo, error: null };
      throw new Error(`rpc inesperada: ${fn}`);
    },
    from: () => {
      const q = {
        select: () => q,
        eq: () => q,
        maybeSingle: async () => ({ data: { sector_id: opcoes.setorDaLinha ?? null }, error: null }),
      };
      return q;
    },
  } as unknown as SupabaseClient;
}

describe("Berseba: the agent controls her sector's conversations in own_and_sector mode", () => {
  it("closes a colleague's conversation of her sector", async () => {
    const supabase = clienteFalso({ podeVer: false, escopo: [{ organization_id: ORG, sector_id: SETOR }] });
    await expect(
      exigirControleDaConversa(supabase, ctx, { assigned_to_user_id: COLEGA, sector_id: SETOR }),
    ).resolves.toBeUndefined();
  });

  it("closes an unassigned conversation of her sector, reading the sector when the caller did not select it", async () => {
    const supabase = clienteFalso({
      podeVer: false,
      escopo: [{ organization_id: ORG, sector_id: SETOR }],
      setorDaLinha: SETOR,
    });
    await expect(
      exigirControleDaConversa(supabase, ctx, { id: "c1", assigned_to_user_id: null }),
    ).resolves.toBeUndefined();
  });

  it("still refuses another sector's conversation", async () => {
    const supabase = clienteFalso({ podeVer: false, escopo: [{ organization_id: ORG, sector_id: SETOR }] });
    await expect(
      exigirControleDaConversa(supabase, ctx, { assigned_to_user_id: COLEGA, sector_id: OUTRO_SETOR }),
    ).rejects.toMatchObject({ status: 403 });
  });

  it("a sector of another organization never matches", async () => {
    const supabase = clienteFalso({ podeVer: false, escopo: [{ organization_id: OUTRA_ORG, sector_id: SETOR }] });
    await expect(
      exigirControleDaConversa(supabase, ctx, { assigned_to_user_id: COLEGA, sector_id: SETOR }),
    ).rejects.toMatchObject({ status: 403 });
  });

  it("outside sector mode (empty scope) the upstream rule is unchanged: refused", async () => {
    const supabase = clienteFalso({ podeVer: false, escopo: [] });
    await expect(
      exigirControleDaConversa(supabase, ctx, { assigned_to_user_id: COLEGA, sector_id: SETOR }),
    ).rejects.toMatchObject({ status: 403 });
  });

  it("when fn_can_view_conversation allows, the sector is not even asked", async () => {
    const supabase = clienteFalso({ podeVer: true, escopo: [] });
    await expect(
      exigirControleDaConversa(supabase, ctx, { assigned_to_user_id: COLEGA }),
    ).resolves.toBeUndefined();
  });
});
