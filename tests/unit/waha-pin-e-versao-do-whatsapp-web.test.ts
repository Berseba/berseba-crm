/**
 * Duas coisas do WAHA que já falharam em produção e que o compose tem de segurar.
 *
 * 1. A versão do WhatsApp Web. Em 30/11/2026 o WhatsApp recusou a versão embutida
 *    no WAHA e todas as sessões caíram. O compose de produção lista o environment
 *    do `waha` variável por variável, então uma chave no `.env` não chega ao
 *    contêiner: sem a linha `WAHA_NOWEB_WA_VERSION` aqui, o conserto voltava a ser
 *    um override manual fora do checkout.
 * 2. O pin. A mesma tag da imagem corrigida tem de estar no compose de produção, no
 *    local, no e2e e no kit (`imagem_waha_padrao_para_arquitetura`); bumpar um e
 *    esquecer outro faz o CI provar uma imagem e o cliente receber outra.
 */
import { existsSync, readFileSync } from "node:fs";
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
  // A imagem padrão é a corrigida (`waha-noweb`, issue #183), multi-arch: a MESMA
  // tag em x86 e ARM64. O dono vem de IMG_NS no kit e do runtime no e2e; o
  // literal do registry só mora nos compose (namespace-das-imagens.test.ts).
  const tag = /image: \$\{WAHA_IMAGE:-[^}]*\/waha-noweb:([0-9.]+-p\d+)\}/.exec(semComentarios(prod))?.[1];

  it("o compose de produção pina a imagem corrigida numa tag exata", () => {
    expect(tag).toBeTruthy();
  });

  it("compose local, e2e e kit usam a mesma tag", () => {
    expect(semComentarios(local)).toContain(`/waha-noweb:${tag}`);
    expect(semComentarios(e2e)).toContain(`WAHA_TAG: ${tag}`);
    expect(semComentarios(e2e)).toContain("/waha-noweb:${WAHA_TAG}");
    expect(kit).toContain(`WAHA_TAG_PADRAO="${tag}"`);
    expect(kit).toContain('WAHA_IMAGEM_NOME="waha-noweb"');
    expect(kit).toMatch(/imagem_waha_padrao_para_arquitetura\(\) \{[^\n]*\n\s*printf '%s\/%s:%s' "\$IMG_NS"/);
  });

  it("o kit não escolhe mais imagem por arquitetura (nenhuma tag single-arch como padrão)", () => {
    const fn = /imagem_waha_padrao_para_arquitetura\(\)[\s\S]*?\n\}/.exec(kit)?.[0] ?? "";
    expect(fn).not.toMatch(/devlikeapro|aarch64|case /);
  });

  it("a tag do kit é a que o workflow de publicação publica", () => {
    // Só confere quando o workflow do #191 já está na árvore.
    const caminho = path.resolve(__dirname, "../../.github/workflows/publish-waha.yml");
    if (!existsSync(caminho)) return;
    expect(readFileSync(caminho, "utf8")).toMatch(new RegExp(`WAHA_TAG:\\s*${tag!.replace(/\./g, "\\.")}\\s*$`, "m"));
  });

  it("os pins que o kit gravou (7.2 e 10.1, x86 e ARM64) migram; a imagem nova não", () => {
    const dentro = /waha_pin_anterior_do_kit\(\)[\s\S]*?\n\}/.exec(kit)?.[0] ?? "";
    for (const v of ["latest-2026.7.2", "noweb-arm-2026.7.2", "latest-2026.10.1", "noweb-arm-2026.10.1"]) {
      expect(dentro).toContain(`devlikeapro/waha:${v}`);
    }
    expect(dentro).not.toContain("waha-noweb");
    expect(dentro).not.toContain("@sha256");
  });
});
