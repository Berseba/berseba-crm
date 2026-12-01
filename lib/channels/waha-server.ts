import { z } from "zod";

/** Fatos do endpoint server/version, sem credenciais nem corpo livre de erro. */
const serverIdentity = z.object({
  version: z.string().max(100).optional(),
  engine: z.string().max(100).optional(),
  tier: z.string().max(100).optional(),
});

export interface WahaServerCapabilities {
  version: string | null;
  engine: string | null;
  tier: string | null;
  multipleSessions: "supported" | "unsupported" | "unknown";
}

const MEASURED_MULTIPLE_SESSIONS_FROM = "2026.7.2";

/** `YYYY.M.P` >= mínimo, comparando número a número; formato desconhecido nunca passa. */
function wahaVersionAtLeast(version: string | undefined, minimum: string): boolean {
  const parse = (v: string) => (/^\d+\.\d+\.\d+$/.test(v) ? v.split(".").map(Number) : null);
  const have = version ? parse(version) : null;
  const want = parse(minimum);
  if (!have || !want) return false;
  for (let i = 0; i < 3; i++) {
    const h = have[i] ?? 0;
    const w = want[i] ?? 0;
    if (h !== w) return h > w;
  }
  return true;
}

export function describeWahaServer(input: unknown): WahaServerCapabilities {
  const parsed = serverIdentity.safeParse(input);
  const facts = parsed.success ? parsed.data : {};
  return {
    version: facts.version ?? null,
    engine: facts.engine ?? null,
    tier: facts.tier ?? null,
    // Prova local qa-waha-core (2026.7.2): somente duas SCAN_QR_CODE, sem pairing/envio.
    // Vale da versão medida em diante, no motor NOWEB; nenhuma combinação não
    // medida recebe bloqueio por tier ou idade.
    multipleSessions:
      facts.engine === "NOWEB" && wahaVersionAtLeast(facts.version, MEASURED_MULTIPLE_SESSIONS_FROM)
        ? "supported"
        : "unknown",
  };
}
