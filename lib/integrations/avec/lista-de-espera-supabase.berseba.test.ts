/**
 * Berseba: a stored waitlist row read into the decision's vocabulary — `pronta_ate` rides in the
 * request's jsonb and leaves the search arguments untouched.
 */
import { describe, expect, it } from "vitest";

import { lerInscricao } from "./lista-de-espera-supabase";

const linha = (pedido: unknown) => ({
  id: "e1",
  contact_id: "c1",
  pedido,
  data_de: "2026-12-12",
  data_ate: "2026-12-12",
  depois_de: null,
  ate: "11:00:00",
  substitui_data: null,
  ordem: 1,
  created_at: "2026-12-11T12:00:00Z",
  recusadas: ["2026-12-12|11:00|444091"],
});

describe("lerInscricao", () => {
  it("reads the time she must be ready out of the request", () => {
    const e = lerInscricao(linha({ servico: "coloracao", comprimento: "medio", profissional: null, pronta_ate: "12:00" }));
    expect(e?.prontaAte).toBe("12:00");
    expect(e?.pedido).toEqual({ servico: "coloracao", comprimento: "medio", profissional: null });
    expect(e?.recusadas).toEqual(["2026-12-12|11:00|444091"]);
  });

  it("reads a row written before the field existed", () => {
    const e = lerInscricao(linha({ servico: "escova", comprimento: "medio", profissional: null }));
    expect(e?.prontaAte).toBeNull();
    expect(e?.ate).toBe("11:00");
  });

  it("leaves out a row with an unreadable time", () => {
    expect(lerInscricao(linha({ servico: "escova", pronta_ate: "meio-dia" }))).toBeNull();
  });
});
