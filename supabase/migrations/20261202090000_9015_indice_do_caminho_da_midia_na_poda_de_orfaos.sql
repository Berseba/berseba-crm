-- manifest: Índices parciais em contacts(avatar_storage_path) e messages(media_storage_path), as duas colunas que o passo 2 (órfãos) de fn_enfileirar_midia_vencida consulta por igualdade em um anti join por objeto do bucket whatsapp-media. Sem índice, ~3,3 mil varreduras sequenciais de contacts (~6,9 s medidos em produção) estouravam o statement_timeout de 8 s do PostgREST e derrubavam o cron media-retention de forma intermitente. Aditiva; sem função nova; sem CONCURRENTLY (o runner usa transação). Gate: `tests/invariants/indices-da-poda-de-orfaos-de-midia.berseba.test.ts`.
-- 9015 — índices que o passo 2 (órfãos) de `fn_enfileirar_midia_vencida` precisa.
--
-- O passo 2 lista o que está em `storage.objects` (bucket `whatsapp-media`) e
-- descarta o que alguma linha aponta:
--
--   not exists (select 1 from public.messages m where m.media_storage_path = o.name)
--   not exists (select 1 from public.contacts c where c.avatar_storage_path = o.name)
--
-- Nenhuma das duas colunas tinha índice, então cada objeto candidato fazia uma
-- varredura sequencial das duas tabelas (anti join em loop aninhado). Em produção
-- (EXPLAIN ANALYZE, ~6,9 s): Seq Scan em `contacts` em ~3,3 mil loops, ~10,9
-- milhões de linhas filtradas. O PostgREST roda com `statement_timeout` de 8 s
-- (papel `authenticator`), e a chamada do cron passa por ele: a poda de mídia
-- estoura de forma intermitente conforme o número de candidatos do dia.
--
-- Os dois índices são PARCIAIS (`is not null`): a maioria das linhas não tem
-- arquivo, então o índice fica pequeno e o `=` da consulta implica o predicado.
-- A 0099 já tem um índice parcial em `contacts` para o cron de refresh do avatar,
-- mas a chave dele é `avatar_updated_at`, que não serve a busca por caminho.
--
-- Sem CONCURRENTLY, como a 0585: o runner envolve a migration em transação (o
-- CONCURRENTLY não roda ali) e, no baseline, um build concorrente que falha deixa
-- índice inválido que o `if not exists` pula para sempre. O custo é travar
-- escrita em `contacts` e `messages` enquanto cada índice constrói (uma leitura
-- da tabela; o predicado parcial mantém o índice pequeno).
-- Sem função nova (nada a revogar de anon).

create index if not exists idx_contacts_avatar_storage_path
  on public.contacts (avatar_storage_path)
  where avatar_storage_path is not null;

create index if not exists idx_messages_media_storage_path
  on public.messages (media_storage_path)
  where media_storage_path is not null;
