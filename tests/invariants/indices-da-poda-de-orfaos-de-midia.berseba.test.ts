import { describe, expect, it } from "vitest";

import { lastLine, sql } from "./gov-helpers";

/**
 * MIGRATION 9015: A BUSCA POR CAMINHO DO PASSO 2 DA PODA DE MÍDIA USA ÍNDICE.
 *
 * O passo 2 de `fn_enfileirar_midia_vencida` (órfãos do bucket `whatsapp-media`)
 * faz, para cada objeto candidato, um `not exists` por igualdade em
 * `messages.media_storage_path` e em `contacts.avatar_storage_path`. Sem índice
 * isso é uma varredura sequencial por objeto: ~6,9 s em produção, acima do
 * `statement_timeout` de 8 s do PostgREST, e o cron media-retention falhava de
 * forma intermitente.
 *
 * Existir não basta: índice parcial só serve se o WHERE da consulta implica o
 * predicado dele. Por isso cada busca é planejada com `enable_seqscan = off`
 * (`explain` sem `analyze` não executa nada): se o plano não cita o índice, o
 * Postgres não consegue usá-lo para aquela forma. Também se confere que a função
 * ainda faz as duas buscas, para que o teste não sobreviva à razão de existir.
 */

function plano(consulta: string): string {
  return sql(
    `begin;\nset local enable_seqscan = off;\nexplain (costs off) ${consulta};\nrollback;`,
  );
}

describe("migration 9015: índices do caminho da mídia na poda de órfãos", () => {
  it("os dois índices existem, parciais, cada um na sua tabela", () => {
    const achados = lastLine(
      sql(`select coalesce(string_agg(indexname || ':' || tablename, ',' order by indexname), '')
             from pg_indexes
            where schemaname = 'public'
              and indexname in ('idx_contacts_avatar_storage_path', 'idx_messages_media_storage_path');`),
    );
    expect(achados).toBe(
      "idx_contacts_avatar_storage_path:contacts,idx_messages_media_storage_path:messages",
    );
    const defs = sql(`select indexdef from pg_indexes
                       where schemaname = 'public'
                         and indexname in ('idx_contacts_avatar_storage_path', 'idx_messages_media_storage_path');`);
    expect(defs).toContain("(avatar_storage_path)");
    expect(defs).toContain("(media_storage_path)");
    expect(defs.match(/IS NOT NULL/g)?.length).toBe(2);
  });

  it("a função ainda procura o caminho nas duas tabelas (a razão dos índices)", () => {
    const corpo = sql(
      `select pg_get_functiondef('public.fn_enfileirar_midia_vencida(integer)'::regprocedure);`,
    );
    expect(corpo).toContain("m.media_storage_path = o.name");
    expect(corpo).toContain("c.avatar_storage_path = o.name");
  });

  it("messages.media_storage_path = caminho usa o índice", () => {
    expect(
      plano(`select 1 from public.messages m where m.media_storage_path = 'org/conversa/arquivo'`),
    ).toContain("idx_messages_media_storage_path");
  });

  it("contacts.avatar_storage_path = caminho usa o índice", () => {
    expect(
      plano(`select 1 from public.contacts c where c.avatar_storage_path = 'org/avatars/arquivo'`),
    ).toContain("idx_contacts_avatar_storage_path");
  });

  it("o anti join do passo 2 (storage.objects × as duas tabelas) usa os dois", () => {
    const p = plano(`select o.name from storage.objects o
                      where o.bucket_id = 'whatsapp-media'
                        and not exists (select 1 from public.messages m where m.media_storage_path = o.name)
                        and not exists (select 1 from public.contacts c where c.avatar_storage_path = o.name)`);
    expect(p).toContain("idx_messages_media_storage_path");
    expect(p).toContain("idx_contacts_avatar_storage_path");
  });
});
