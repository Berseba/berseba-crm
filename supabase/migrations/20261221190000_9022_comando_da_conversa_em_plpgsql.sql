-- manifest: comando_da_conversa becomes plpgsql with the same rule, owner, SECURITY DEFINER, search_path and grants (Berseba): as a SECURITY DEFINER SQL function it is re-planned on every row, and the inbox counts filter on it row by row (1,863 conversations of one tenant: 662 ms; plpgsql with the plan cached: 194 ms, measured in production on 2026-12-21)
--
-- Berseba fork migration (BERSEBA.md, rule 8: a gap below upstream's ceiling).
-- The rule is upstream's last definition (migration 9330 + #4012, baseline):
-- owner first, closed next, locks, then `ninguem` when the organization has no
-- agent on air and `aguardando` when no agent answers this number. Only the
-- language changes, so the plan of the body is kept across the rows of one
-- query instead of being planned again per row. Measured with EXPLAIN ANALYZE
-- on the production database (read-only, temporary function in a rolled-back
-- transaction): same count, 662 ms -> 194 ms for 1,863 rows.
--
-- No data changes. Gate: tests/unit/apendice-do-baseline-nao-diverge-da-cadeia.test.ts.
create or replace function public.comando_da_conversa(public.conversations)
returns text
language plpgsql
stable
security definer
set search_path = public
as $comando$
declare
  v_comando text;
begin
  -- Dono, fim e trava decidem ANTES (`fn_comando_da_conversa`) e não passam
  -- pelas perguntas abaixo: elas só alcançam o `automatico`, o único comando
  -- que promete alguém respondendo. O bit da LINHA (contato_trava_humano), não
  -- subconsulta a contacts (migration 0645, issue #2739).
  v_comando := public.fn_comando_da_conversa(
    $1.status,
    $1.assigned_to_user_id,
    $1.bot_silenced_until,
    $1.contato_trava_humano,
    false,
    now(),
    coalesce($1.is_group, false)
  );
  if v_comando <> 'automatico' then
    return v_comando;
  end if;
  if not public.fn_org_tem_automatico($1.organization_id) then
    return 'ninguem';
  end if;
  if not public.fn_automatico_da_conversa($1.organization_id, $1.channel_session_id, $1.contact_id) then
    return 'aguardando';
  end if;
  return 'automatico';
end;
$comando$;

comment on function public.comando_da_conversa(public.conversations)
  is 'Campo calculado exposto pelo PostgREST: ?select=comando_da_conversa e ?comando_da_conversa=in.(...). Resolve o contato e carimba now(); a regra em si é fn_comando_da_conversa, e `automatico` é rebaixado a `ninguem` quando a organização não tem agente no ar (fn_org_tem_automatico) e a `aguardando` quando nenhum agente vai responder este número (fn_automatico_da_conversa) — issue #4012. SECURITY DEFINER desde a 0404 (issue #1571); parâmetro SEM NOME de propósito. Passa is_group desde a 0482. Berseba 9022: plpgsql (o plano fica guardado entre as linhas), mesma regra.';

revoke execute on function public.comando_da_conversa(public.conversations) from public, anon;
grant  execute on function public.comando_da_conversa(public.conversations) to authenticated, service_role;
