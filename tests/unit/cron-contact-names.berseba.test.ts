import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Sessions without the store (`metadata.guardar_historico` not true) must not be
 * asked for the address book: WAHA NOWEB answers 400 "Enable NOWEB store" to every
 * GET /api/contacts, three times per contact, every 10 minutes (issue #199).
 */

const getContact = vi.fn(async () => ({ name: "Agenda", pushname: null, shortName: null }));
vi.mock("@/lib/waha/client", async (orig) => ({
  ...(await orig<typeof import("@/lib/waha/client")>()),
  getWahaClient: () => ({ getContact }),
}));

const { wahaAdapter } = await import("@/lib/channels/adapters/waha");

const pergunta = (extra: { acervoLigado?: boolean }) =>
  wahaAdapter.resolveAddressBookName!({
    organizationId: "org",
    sessionRef: "sess",
    phone: "+5562984480025",
    lid: null,
    ...extra,
  });

beforeEach(() => getContact.mockClear());

describe("resolveAddressBookName without the store", () => {
  it("acervoLigado false: does not call the channel and returns null (the cron only stamps)", async () => {
    expect(await pergunta({ acervoLigado: false })).toBeNull();
    expect(getContact).not.toHaveBeenCalled();
  });

  it("acervoLigado true: asks as before", async () => {
    const r = await pergunta({ acervoLigado: true });
    expect(getContact).toHaveBeenCalled();
    expect(r?.agenda).toBe("Agenda");
  });

  it("field absent (other callers): asks as before", async () => {
    await pergunta({});
    expect(getContact).toHaveBeenCalled();
  });
});
