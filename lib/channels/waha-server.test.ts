import { describe, expect, it } from "vitest";
import { describeWahaServer } from "./waha-server";

describe("capacidade medida do servidor, não inferência comercial", () => {
  it("2026.7.2 CORE/NOWEB permite várias sessões antes do pairing", () => {
    expect(describeWahaServer({ version: "2026.7.2", engine: "NOWEB", tier: "CORE", apiKey: "secret" })).toEqual({
      version: "2026.7.2", engine: "NOWEB", tier: "CORE", multipleSessions: "supported",
    });
  });
  it.each(["2026.7.3", "2026.10.1", "2027.1.0"])("%s NOWEB (>= 2026.7.2) também permite várias sessões", (version) => {
    expect(describeWahaServer({ version, engine: "NOWEB", tier: "CORE" }).multipleSessions).toBe("supported");
  });
  it.each([
    { version: "2026.7.1", engine: "NOWEB", tier: "CORE" },
    { version: "2026.10.1", engine: "WEBJS", tier: "CORE" },
    { version: "2026.10", engine: "NOWEB", tier: "CORE" },
    { version: "2026.10.1-rc1", engine: "NOWEB", tier: "CORE" },
    { version: "2026.7.2", engine: "WEBJS", tier: "PLUS" },
    { version: "2024.1.0", engine: "NOWEB", tier: "CORE" },
    { version: "future", tier: "CORE" },
    null,
  ])("identidade não medida permanece desconhecida: %j", (input) => {
    expect(describeWahaServer(input).multipleSessions).toBe("unknown");
  });
});
