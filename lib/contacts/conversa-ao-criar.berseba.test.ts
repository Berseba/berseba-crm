/**
 * A manual contact opens no conversation when the organization has two or more numbers
 * (`lib/channels/varios-numeros.berseba.ts`). With one number, upstream's behaviour stays.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import { PROVIDERS_DE_TELEFONE } from "@/lib/channels/capabilities";
import { abrirConversaDoContatoNovo } from "./conversa-ao-criar";

const ORG = "11111111-1111-4111-8111-111111111111";
const CONTATO = "22222222-2222-4222-8222-222222222222";
const CONVERSA = "33333333-3333-4333-8333-333333333333";
const PHONE_PROVIDER = PROVIDERS_DE_TELEFONE[0];

type Row = Record<string, unknown>;

/** Chainable `from(...)` that filters on `await`, plus a `fn_service_begin` stub. */
function fakeDb(sessions: Row[]) {
  const rpcs: Array<Record<string, unknown>> = [];
  const from = () => {
    let rows = [...sessions];
    const chain = {
      select: () => chain,
      eq: (c: string, v: unknown) => {
        rows = rows.filter((r) => r[c] === v);
        return chain;
      },
      is: (c: string, v: unknown) => {
        rows = rows.filter((r) => (r[c] ?? null) === v);
        return chain;
      },
      in: (c: string, vs: unknown[]) => {
        rows = rows.filter((r) => vs.includes(r[c]));
        return chain;
      },
      order: (c: string) => {
        rows = [...rows].sort((a, b) => String(a[c] ?? "").localeCompare(String(b[c] ?? "")));
        return chain;
      },
      limit: (n: number) => {
        rows = rows.slice(0, n);
        return chain;
      },
      then: (ok: (r: { data: Row[]; error: null }) => unknown) => ok({ data: rows, error: null }),
    };
    return chain;
  };
  const rpc = async (_name: string, args: Record<string, unknown> = {}) => {
    rpcs.push(args);
    return {
      data: {
        organization_id: ORG,
        contact_id: CONTATO,
        conversation_id: CONVERSA,
        service_revision: 1,
        demanda_id: null,
        demanda_revision: null,
        status: "open",
        demanda_fechada_em: null,
      },
      error: null,
    };
  };
  return { db: { from, rpc } as unknown as SupabaseClient, rpcs };
}

function number(id: string, createdAt: string, extra: Row = {}): Row {
  return {
    id,
    organization_id: ORG,
    provider: PHONE_PROVIDER,
    status: "WORKING",
    phone_number: `55149900000${id.length}`,
    metadata: {},
    archived_at: null,
    created_at: createdAt,
    ...extra,
  };
}

const UNIT_2 = number("unit-2", "2026-11-01T00:00:00Z");
const UNIT_1 = number("unit-1-number", "2026-12-17T00:00:00Z");

function open(db: SupabaseClient, phone: string | null = "5514999990000") {
  return abrirConversaDoContatoNovo(db, {
    porta: "manual",
    organizationId: ORG,
    contactId: CONTATO,
    phoneNumber: phone,
  });
}

describe("manual contact in an organization with several numbers", () => {
  it("two numbers: no conversation is opened, the person picks the number", async () => {
    const { db, rpcs } = fakeDb([UNIT_2, UNIT_1]);

    expect(await open(db)).toEqual({ aberta: false, motivo: "varios_numeros" });
    expect(rpcs).toEqual([]);
  });

  it("one number: the conversation opens on it, as upstream does", async () => {
    const { db, rpcs } = fakeDb([UNIT_2]);

    expect(await open(db)).toEqual({ aberta: true, conversationId: CONVERSA });
    expect(rpcs[0]).toMatchObject({ p_session: "unit-2" });
  });

  it("an archived or disabled second number does not count", async () => {
    const archived = number("old", "2026-10-01T00:00:00Z", { archived_at: "2026-12-01T00:00:00Z" });
    const disabled = number("off", "2026-10-02T00:00:00Z", { metadata: { disabled: true } });
    const { db, rpcs } = fakeDb([archived, disabled, UNIT_2]);

    expect(await open(db)).toEqual({ aberta: true, conversationId: CONVERSA });
    expect(rpcs[0]).toMatchObject({ p_session: "unit-2" });
  });

  it("a contact without a phone still answers sem_telefone, before any read", async () => {
    const { db, rpcs } = fakeDb([UNIT_2, UNIT_1]);

    expect(await open(db, null)).toEqual({ aberta: false, motivo: "sem_telefone" });
    expect(rpcs).toEqual([]);
  });
});
