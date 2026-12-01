/**
 * Duas coisas do WAHA que já falharam em produção e que o compose tem de segurar.
 *
 * 1. A versão do WhatsApp Web. Em 30/11/2026 o WhatsApp recusou a versão embutida
 *    no WAHA e todas as sessões caíram. O compose de produção lista o environment
 *    do `waha` variável por variável, então uma chave no `.env` não chega ao
 *    contêiner: sem a linha `WAHA_NOWEB_WA_VERSION` aqui, o conserto voltava a ser
 *    um override manual fora do checkout.
 * 2. O pin. A mesma versão tem de estar no compose de produção, no local, no e2e
 *    e no kit (`imagem_waha_padrao_para_arquitetura`); bumpar um e esquecer outro
 *    faz o CI provar uma imagem e o cliente receber outra.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const raiz = (f: string) => readFileSync(path.resolve(__dirname, "../../", f), "utf8");
const prod = raiz("docker-compose.prod.yml");
const local = raiz("docker-compose.local.yml");
const e2e = raiz(".github/workflows/e2e.yml");
const kit = raiz("hostgator-setup-kit/_common.sh");

const semComentarios = (t: string) =>
  t.split("\n").filter((l) => !l.trim().startsWith("#")).join("\n");

describe("WAHA: versão do WhatsApp Web no compose de produção", () => {
  it("o serviço waha repassa WAHA_NOWEB_WA_VERSION, com auto-web como padrão", () => {
    expect(semComentarios(prod)).toMatch(
      /^\s+WAHA_NOWEB_WA_VERSION:\s*\$\{WAHA_NOWEB_WA_VERSION:-auto-web\}\s*$/m,
    );
  });
});

describe("WAHA: o pin é o mesmo em todo lugar", () => {
  const versao = /devlikeapro\/waha:latest-(\d{4}\.\d+\.\d+)/.exec(semComentarios(prod))?.[1];

  it("o compose de produção pina uma versão exata", () => {
    expect(versao).toBeTruthy();
  });

  it("compose local, e2e e kit (x86 e ARM64) usam a mesma versão", () => {
    expect(semComentarios(local)).toContain(`devlikeapro/waha:latest-${versao}`);
    expect(semComentarios(e2e)).toContain(`WAHA_IMAGE: devlikeapro/waha:latest-${versao}`);
    expect(kit).toContain(`printf '%s' 'devlikeapro/waha:latest-${versao}'`);
    expect(kit).toContain(`printf '%s' 'devlikeapro/waha:noweb-arm-${versao}'`);
  });

  it("o pin do kit anterior não é o atual (senão a migração não faria nada)", () => {
    const anteriores = kit.match(/devlikeapro\/waha:(?:latest|noweb-arm)-\d{4}\.\d+\.\d+\|?/g) ?? [];
    const dentro = /waha_pin_anterior_do_kit\(\)[\s\S]*?\n\}/.exec(kit)?.[0] ?? "";
    expect(anteriores.length).toBeGreaterThan(0);
    expect(dentro).not.toContain(`-${versao}`);
  });
});
