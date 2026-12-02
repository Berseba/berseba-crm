import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

/**
 * Sem usuário e senha do dashboard e do swagger no ambiente, o WAHA GERA os
 * quatro a cada partida e os imprime em texto claro no log ("Generated
 * credentials"), mesmo com os dois painéis desligados (código da imagem
 * 2026.10.1: src/core/auth/config.ts imprime todo valor gerado, sem olhar as
 * flags *_ENABLED). Medido na VPS em 2026-12-02.
 *
 * Só lê arquivo, sem docker.
 */

const RAIZ = path.resolve(__dirname, "..", "..");

/** Linhas do serviço `waha` do compose de produção, sem comentário. */
function ambienteDoWaha(): string[] {
  const texto = fs.readFileSync(path.join(RAIZ, "docker-compose.prod.yml"), "utf8");
  const linhas = texto.split("\n");
  const ini = linhas.findIndex((l) => /^ {2}waha:\s*$/.test(l));
  expect(ini, "serviço waha não encontrado").toBeGreaterThan(-1);
  let fim = linhas.findIndex((l, i) => i > ini && /^ {2}[A-Za-z0-9_-]+:\s*$/.test(l));
  if (fim === -1) fim = linhas.length;
  return linhas
    .slice(ini, fim)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"));
}

function valorDe(linhas: string[], chave: string): string | undefined {
  const l = linhas.find((x) => x.startsWith(`${chave}:`));
  return l?.slice(chave.length + 1).split(/\s#/)[0]!.trim();
}

describe("o WAHA de produção não gera credenciais no log", () => {
  const env = ambienteDoWaha();

  it.each(["WAHA_DASHBOARD_PASSWORD", "WHATSAPP_SWAGGER_PASSWORD"])(
    "%s vem de segredo do .env, nunca de valor fixo",
    (chave) => {
      expect(valorDe(env, chave), `${chave} ausente: o WAHA geraria e imprimiria`).toBe("${WAHA_API_KEY_SHA512}");
    },
  );

  it.each(["WAHA_DASHBOARD_USERNAME", "WHATSAPP_SWAGGER_USERNAME"])("%s está definido", (chave) => {
    // Sem o usuário o WAHA gera 'admin' e imprime o bloco do mesmo jeito.
    expect(valorDe(env, chave), `${chave} ausente`).toBeTruthy();
  });

  it("os dois painéis seguem desligados", () => {
    expect(valorDe(env, "WAHA_DASHBOARD_ENABLED")).toBe('"false"');
    expect(valorDe(env, "WHATSAPP_SWAGGER_ENABLED")).toBe('"false"');
  });

  it("nenhuma das chaves de senha abre o acesso (NO_PASSWORD)", () => {
    expect(env.join("\n")).not.toMatch(/(DASHBOARD|SWAGGER)_NO_PASSWORD/);
  });
});
