/**
 * In `own_and_sector`, the caller's own sector controls the conversation
 * (`lib/inbox/controle-do-setor.berseba.ts`). Every other mode and role keeps upstream's rule.
 */
import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

import type { HandlerCtx } from "@/lib/api/handlers/types";
import { exigirControleDaConversa } from "./controle-da-conversa";

const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER_ORG = "99999999-9999-4999-8999-999999999999";
const ME = "22222222-2222-4222-8222-222222222222";
const COLLEAGUE = "33333333-3333-4333-8333-333333333333";
const MY_SECTOR = "44444444-4444-4444-8444-444444444444";
const OTHER_SECTOR = "55555555-5555-4555-8555-555555555555";

function fakeDb(opts: {
  canView: boolean;
  scope?: Array<{ organization_id: string; sector_id: string }>;
  scopeError?: boolean;
}) {
  const rpc = vi.fn(async (name: string) => {
    if (name === "fn_can_view_conversation") return { data: opts.canView, error: null };
    if (name === "fn_conversation_sector_scope") {
      return opts.scopeError
        ? { data: null, error: { message: "boom" } }
        : { data: opts.scope ?? [], error: null };
    }
    throw new Error(`unexpected rpc ${name}`);
  });
  return { db: { rpc } as unknown as SupabaseClient, rpc };
}

const ctx = {
  organization_id: ORG,
  actor: { type: "user", id: ME },
  requestId: "req-1",
} as unknown as HandlerCtx;

describe("exigirControleDaConversa: the own sector controls in own_and_sector", () => {
  it("lets the owner through without asking the database", async () => {
    const { db, rpc } = fakeDb({ canView: false });
    await expect(
      exigirControleDaConversa(db, ctx, { assigned_to_user_id: ME, sector_id: OTHER_SECTOR }),
    ).resolves.toBeUndefined();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("keeps upstream's yes without reading the sectors", async () => {
    const { db, rpc } = fakeDb({ canView: true });
    await expect(
      exigirControleDaConversa(db, ctx, { assigned_to_user_id: null, sector_id: MY_SECTOR }),
    ).resolves.toBeUndefined();
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("lets a member of the conversation's sector close an unassigned conversation", async () => {
    const { db } = fakeDb({
      canView: false,
      scope: [{ organization_id: ORG, sector_id: MY_SECTOR }],
    });
    await expect(
      exigirControleDaConversa(db, ctx, { assigned_to_user_id: null, sector_id: MY_SECTOR }),
    ).resolves.toBeUndefined();
  });

  it("lets a member of the sector close a colleague's conversation of that sector", async () => {
    const { db } = fakeDb({
      canView: false,
      scope: [{ organization_id: ORG, sector_id: MY_SECTOR }],
    });
    await expect(
      exigirControleDaConversa(db, ctx, { assigned_to_user_id: COLLEAGUE, sector_id: MY_SECTOR }),
    ).resolves.toBeUndefined();
  });

  it("refuses a conversation of another sector", async () => {
    const { db } = fakeDb({
      canView: false,
      scope: [{ organization_id: ORG, sector_id: MY_SECTOR }],
    });
    await expect(
      exigirControleDaConversa(db, ctx, { assigned_to_user_id: null, sector_id: OTHER_SECTOR }),
    ).rejects.toMatchObject({ status: 403 });
  });

  it("refuses the same sector id seen in another organization", async () => {
    const { db } = fakeDb({
      canView: false,
      scope: [{ organization_id: OTHER_ORG, sector_id: MY_SECTOR }],
    });
    await expect(
      exigirControleDaConversa(db, ctx, { assigned_to_user_id: null, sector_id: MY_SECTOR }),
    ).rejects.toMatchObject({ status: 403 });
  });

  it("refuses a conversation with no sector without reading the sectors", async () => {
    const { db, rpc } = fakeDb({
      canView: false,
      scope: [{ organization_id: ORG, sector_id: MY_SECTOR }],
    });
    await expect(
      exigirControleDaConversa(db, ctx, { assigned_to_user_id: null, sector_id: null }),
    ).rejects.toMatchObject({ status: 403 });
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("refuses when the sector read fails (no silent widening)", async () => {
    const { db } = fakeDb({ canView: false, scopeError: true });
    await expect(
      exigirControleDaConversa(db, ctx, { assigned_to_user_id: null, sector_id: MY_SECTOR }),
    ).rejects.toMatchObject({ status: 403 });
  });
});
