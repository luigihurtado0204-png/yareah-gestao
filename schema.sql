-- YAREAH GESTÃO — banco no Supabase
create table if not exists public.docs (
  col text not null,
  id text not null,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  primary key (col, id)
);
create index if not exists docs_col_idx on public.docs (col);
alter table public.docs enable row level security;
alter table public.docs replica identity full;
grant select, insert, update, delete on public.docs to authenticated;
revoke all on public.docs from anon;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((auth.jwt() ->> 'email') = 'luigihurtado0204@gmail.com', false)
      or exists (select 1 from public.docs d where d.col = 'cfg' and d.id = 'perfis'
                 and d.data -> 'map' ->> (auth.uid()::text) in ('Administrador', 'Proprietário'));
$$;

drop policy if exists docs_ler on public.docs;
drop policy if exists docs_inserir on public.docs;
drop policy if exists docs_alterar on public.docs;
drop policy if exists docs_excluir on public.docs;

-- quem está logado lê tudo, exceto preferências de outras pessoas
create policy docs_ler on public.docs for select to authenticated
  using (col <> 'prefs' or id = auth.uid()::text);
-- configurações só pelo administrador; preferências só as próprias
create policy docs_inserir on public.docs for insert to authenticated
  with check ((col <> 'cfg' or public.is_admin()) and (col <> 'prefs' or id = auth.uid()::text) and (col <> 'usuarios' or id = auth.uid()::text or public.is_admin()));
create policy docs_alterar on public.docs for update to authenticated
  using ((col <> 'cfg' or public.is_admin()) and (col <> 'prefs' or id = auth.uid()::text))
  with check ((col <> 'cfg' or public.is_admin()) and (col <> 'prefs' or id = auth.uid()::text) and col not in ('mov', 'audit'));
-- movimentações de estoque, financeiras e auditoria nunca são apagadas (exceto dados de demonstração)
create policy docs_excluir on public.docs for delete to authenticated
  using ((col not in ('mov', 'fin', 'audit', 'cfg') or (data ->> 'demo') = 'true') and (col <> 'prefs' or id = auth.uid()::text));

do $$ begin
  alter publication supabase_realtime add table public.docs;
exception when duplicate_object then null; end $$;
