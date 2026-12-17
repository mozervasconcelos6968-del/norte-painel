-- Norte Painel Profissional v38 (17/12/2026)
-- Aditiva: não apaga tabela/coluna existente, não muda assinatura das
-- funções que os apps já usam (iptv_resolve_login etc.).
begin;

-- ===== Papéis e hierarquia =====
alter table public.iptv_resellers
  add column if not exists role text not null default 'revenda',
  add column if not exists parent_id uuid references public.iptv_resellers(user_id) on delete set null,
  add column if not exists master_plan text,
  add column if not exists master_plan_expires date,
  add column if not exists pix_key text,
  add column if not exists pix_auto boolean not null default false,
  add column if not exists app_prices jsonb not null default '{"painel_banner":120,"painel":100,"universal_banner":100,"universal":80}'::jsonb,
  add column if not exists sale_prices jsonb not null default '{}'::jsonb,
  add column if not exists cpf_cnpj text;

alter table public.iptv_resellers drop constraint if exists iptv_resellers_role_check;
alter table public.iptv_resellers add constraint iptv_resellers_role_check
  check (role in ('dono','master','revenda'));
alter table public.iptv_resellers drop constraint if exists iptv_resellers_master_plan_check;
alter table public.iptv_resellers add constraint iptv_resellers_master_plan_check
  check (master_plan is null or master_plan in ('master_100','master_200','master_ilimitado'));

update public.iptv_resellers set role='dono'
 where lower(coalesce(email,''))='mozervasconcelos6968@gmail.com';

-- ===== Cliente final: vencimento 1 ano, app e valor =====
alter table public.iptv_clients
  add column if not exists expires_at timestamptz,
  add column if not exists app_id uuid references public.iptv_apps(id) on delete set null,
  add column if not exists value numeric(10,2);
update public.iptv_clients set expires_at = created_at + interval '1 year' where expires_at is null;

-- ===== DNS: observação e principal =====
alter table public.iptv_dns
  add column if not exists note text,
  add column if not exists is_primary boolean not null default false;

-- ===== Apps do revendedor: plataforma e preços =====
alter table public.iptv_apps
  add column if not exists platform text not null default 'android',
  add column if not exists kind text,
  add column if not exists price_base numeric(10,2),
  add column if not exists price_sale numeric(10,2);

-- ===== Planos fixos do Master =====
create table if not exists public.iptv_master_plans (
  id text primary key, name text not null, price numeric(10,2) not null,
  max_resellers int, active boolean not null default true);
insert into public.iptv_master_plans(id,name,price,max_resellers) values
  ('master_100','Master até 100 revendas',50,100),
  ('master_200','Master até 200 revendas',90,200),
  ('master_ilimitado','Master ilimitado',200,null)
on conflict (id) do update set name=excluded.name, price=excluded.price, max_resellers=excluded.max_resellers;

-- ===== Catálogo de apps por plataforma =====
create table if not exists public.iptv_catalog (
  slug text primary key, name text not null, platform text not null,
  status text not null default 'disponivel', price_base numeric(10,2) not null default 100,
  sort int not null default 0);
insert into public.iptv_catalog(slug,name,platform,status,price_base,sort) values
  ('norte-tv','Norte TV','android','disponivel',100,1),
  ('ntv-futebol','NTv Futebol','android','disponivel',100,2),
  ('ibo','IBO','android','disponivel',100,3),
  ('smart-player','Smart Player','android','disponivel',100,4),
  ('vu-player-pro','VU Player Pro','android','disponivel',100,5),
  ('xciptv','XCIPTV','android','disponivel',100,6),
  ('color-play','Color Play','android','disponivel',100,7),
  ('nova-play','Nova Play','android','disponivel',100,8),
  ('kids-player','Kids Player','android','disponivel',100,9),
  ('norte-player','Norte Player','android','disponivel',100,10),
  ('anime-play','Anime Play','android','disponivel',100,11),
  ('future-play','Future Play','android','disponivel',100,12),
  ('norte-player-pc','Norte Player PC','windows','disponivel',100,20),
  ('ntv-futebol-samsung','NTv Futebol','samsung','em_breve',100,30),
  ('ntv-futebol-lg','NTv Futebol','lg','em_breve',100,31),
  ('ntv-futebol-roku','NTv Futebol','roku','em_breve',100,32)
on conflict (slug) do update set name=excluded.name, platform=excluded.platform, status=excluded.status;

-- ===== Vendas e acerto manual =====
create table if not exists public.iptv_sales (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid references public.iptv_resellers(user_id) on delete set null,
  buyer_id uuid references public.iptv_resellers(user_id) on delete set null,
  buyer_email text,
  kind text not null check (kind in ('app_proprio','master_plan','combo_gestor')),
  app_slug text, app_kind text,
  amount numeric(10,2) not null, cost_amount numeric(10,2) not null default 0,
  status text not null default 'pendente'
    check (status in ('pendente','pago','aguardando_acerto','acertado','cancelado')),
  pix_mode text not null default 'manual' check (pix_mode in ('manual','automatico')),
  external_id text, note text,
  created_at timestamptz not null default now(),
  paid_at timestamptz, settled_at timestamptz);

-- ===== Asaas do Master (chave cifrada, só service_role lê) =====
create table if not exists public.iptv_asaas_configs (
  user_id uuid primary key references public.iptv_resellers(user_id) on delete cascade,
  api_key_encrypted text not null, env text not null default 'production',
  webhook_token_hash text, status text not null default 'active',
  updated_at timestamptz not null default now());

-- ===== Helpers =====
create or replace function public.iptv_is_owner() returns boolean
language sql stable security definer set search_path=public as $$
  select lower(coalesce(auth.jwt()->>'email',''))='mozervasconcelos6968@gmail.com'
      or exists(select 1 from public.iptv_resellers r where r.user_id=auth.uid() and r.role='dono');
$$;
create or replace function public.iptv_my_role() returns text
language sql stable security definer set search_path=public as $$
  select case when public.iptv_is_owner() then 'dono'
    else coalesce((select role from public.iptv_resellers where user_id=auth.uid()),'sem_acesso') end;
$$;

-- ===== Trava de hierarquia + limite do plano do Master =====
create or replace function public.iptv_reseller_guard() returns trigger
language plpgsql security definer set search_path=public as $$
declare actor_role text; lim int; qtd int;
begin
  if auth.uid() is null then return new; end if; -- service_role
  if public.iptv_is_owner() then return new; end if;
  actor_role := public.iptv_my_role();
  if tg_op='INSERT' then
    -- Master só cadastra revenda dele. Revenda não cadastra ninguém.
    -- Ninguém além do dono cria Master.
    if actor_role<>'master' or new.role<>'revenda' or new.parent_id is distinct from auth.uid() then
      raise exception 'sem_permissao: só o dono cria Master; Master só cadastra revenda dele';
    end if;
  else
    -- Campos sensíveis só o dono muda; Master pai só pode bloquear a revenda dele.
    if new.role is distinct from old.role or new.parent_id is distinct from old.parent_id
       or new.master_plan is distinct from old.master_plan
       or new.master_plan_expires is distinct from old.master_plan_expires
       or new.creditos is distinct from old.creditos or new.plano is distinct from old.plano
       or new.apps_liberados is distinct from old.apps_liberados then
      raise exception 'sem_permissao: campo protegido';
    end if;
    if new.blocked is distinct from old.blocked
       and not (actor_role='master' and old.parent_id=auth.uid()) then
      raise exception 'sem_permissao: bloqueio';
    end if;
  end if;
  -- Limite de revendas do plano fixo do Master
  if new.role='revenda' and new.parent_id is not null
     and (tg_op='INSERT' or old.parent_id is distinct from new.parent_id) then
    select p.max_resellers into lim from public.iptv_resellers m
      left join public.iptv_master_plans p on p.id=coalesce(m.master_plan,'master_100')
      where m.user_id=new.parent_id and m.role='master';
    if lim is not null then
      select count(*) into qtd from public.iptv_resellers
        where parent_id=new.parent_id and role='revenda' and user_id<>new.user_id;
      if qtd>=lim then raise exception 'limite_master: plano do Master cheio (% revendas)', lim; end if;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists iptv_reseller_guard_trg on public.iptv_resellers;
create trigger iptv_reseller_guard_trg before insert or update on public.iptv_resellers
  for each row execute function public.iptv_reseller_guard();

-- ===== Cliente: vencimento padrão 1 ano + DNS do próprio dono do cliente =====
create or replace function public.iptv_client_guard() returns trigger
language plpgsql security definer set search_path=public as $$
begin
  if new.expires_at is null then new.expires_at := now() + interval '1 year'; end if;
  if new.dns_id is not null and not exists(
      select 1 from public.iptv_dns d where d.id=new.dns_id and d.reseller_id=new.reseller_id) then
    raise exception 'dns_invalida: selecione uma DNS cadastrada por você';
  end if;
  return new;
end $$;
drop trigger if exists iptv_client_guard_trg on public.iptv_clients;
create trigger iptv_client_guard_trg before insert or update on public.iptv_clients
  for each row execute function public.iptv_client_guard();

-- ===== RLS por nível =====
alter table public.iptv_master_plans enable row level security;
alter table public.iptv_catalog enable row level security;
alter table public.iptv_sales enable row level security;
alter table public.iptv_asaas_configs enable row level security;
drop policy if exists "le planos master" on public.iptv_master_plans;
create policy "le planos master" on public.iptv_master_plans for select to authenticated using (true);
drop policy if exists "le catalogo" on public.iptv_catalog;
create policy "le catalogo" on public.iptv_catalog for select to authenticated using (true);
-- iptv_asaas_configs: sem policy = só service_role.

drop policy if exists "vendas visiveis por nivel" on public.iptv_sales;
create policy "vendas visiveis por nivel" on public.iptv_sales for select to authenticated
  using (public.iptv_is_owner() or seller_id=auth.uid() or buyer_id=auth.uid());
drop policy if exists "cria venda propria" on public.iptv_sales;
create policy "cria venda propria" on public.iptv_sales for insert to authenticated
  with check (public.iptv_is_owner() or seller_id=auth.uid() or buyer_id=auth.uid());
drop policy if exists "atualiza venda propria" on public.iptv_sales;
create policy "atualiza venda propria" on public.iptv_sales for update to authenticated
  using (public.iptv_is_owner() or seller_id=auth.uid())
  with check (public.iptv_is_owner() or seller_id=auth.uid());

-- Revendedores: dono vê todos; Master vê ele + revendas dele; revenda só ela.
-- (Clientes/DNS/apps continuam só do próprio dono da linha: dono NÃO vê
--  cliente de revenda, Master NÃO vê cliente da revenda dele.)
drop policy if exists "admin le revendedores" on public.iptv_resellers;
drop policy if exists "meu painel iptv" on public.iptv_resellers;
drop policy if exists "admin cria revendedor" on public.iptv_resellers;
drop policy if exists "admin atualiza revendedor" on public.iptv_resellers;
drop policy if exists "revendedor atualiza o proprio painel" on public.iptv_resellers;
drop policy if exists "admin exclui revendedor" on public.iptv_resellers;
create policy "ve por nivel" on public.iptv_resellers for select to authenticated
  using (public.iptv_is_owner() or user_id=auth.uid() or parent_id=auth.uid());
create policy "cria por nivel" on public.iptv_resellers for insert to authenticated
  with check (public.iptv_is_owner()
    or (public.iptv_my_role()='master' and role='revenda' and parent_id=auth.uid()));
create policy "atualiza por nivel" on public.iptv_resellers for update to authenticated
  using (public.iptv_is_owner() or user_id=auth.uid() or parent_id=auth.uid())
  with check (public.iptv_is_owner() or user_id=auth.uid() or parent_id=auth.uid());
create policy "exclui por nivel" on public.iptv_resellers for delete to authenticated
  using (public.iptv_is_owner() or parent_id=auth.uid());

grant select,insert,update,delete on all tables in schema public to service_role;
grant usage,select on all sequences in schema public to service_role;
grant select on public.iptv_master_plans, public.iptv_catalog to authenticated;
grant select,insert,update on public.iptv_sales to authenticated;
revoke all on public.iptv_asaas_configs from anon, authenticated;

-- ===== Login dos apps: cliente vencido entra como bloqueado =====
create or replace function public.iptv_resolve_login(p_login text)
returns table(found boolean, reseller_id uuid, client_name text, dns text, app_name text, theme_id text, theme_colors jsonb, logo_url text, blocked boolean)
language sql stable security definer set search_path=public as $$
  select true, r.user_id, c.name, coalesce(d.dns, r.dns), r.app_name, r.theme_id, r.theme_colors, r.logo_url,
         (r.blocked or c.blocked or (c.expires_at is not null and c.expires_at < now()))
  from public.iptv_clients c
  join public.iptv_resellers r on r.user_id=c.reseller_id
  left join public.iptv_dns d on d.id=c.dns_id
  where lower(c.login)=lower(trim(coalesce(p_login,''))) limit 1;
$$;

create or replace function public.iptv_resolve_app_login(p_code text, p_login text)
returns table(found boolean, reseller_id uuid, client_name text, dns text, app_name text, logo_url text, color text, banner_enabled boolean, whatsapp text, theme_id text, theme_colors jsonb, blocked boolean)
language sql stable security definer set search_path=public as $$
  select true, r.user_id, c.name, coalesce(d.dns, ad.dns, r.dns),
    coalesce(a.name, r.app_name), coalesce(a.logo_url, r.logo_url), a.color,
    coalesce(a.banner_enabled, true), nullif(trim(coalesce(a.whatsapp,'')),''),
    r.theme_id, r.theme_colors,
    (r.blocked or c.blocked or (c.expires_at is not null and c.expires_at < now()))
  from public.iptv_clients c
  join public.iptv_resellers r on r.user_id=c.reseller_id
  left join public.iptv_dns d on d.id=c.dns_id
  left join public.iptv_apps a on a.owner_id=r.user_id and a.slug=lower(trim(coalesce(p_code,'')))
  left join lateral (select dd.dns from public.iptv_dns dd where dd.reseller_id=r.user_id
      and a.dns_ids is not null and dd.id::text=(a.dns_ids->>0) limit 1) ad on true
  where lower(c.login)=lower(trim(coalesce(p_login,'')))
    and (lower(trim(coalesce(p_code,''))) in ('norte-tv','ntv-futebol','ibo','smart-player','vu-player-pro','xciptv','color-play','nova-play','kids-player','norte-player','norte-play','norte-player-pc','anime-play','future-play') or a.id is not null)
  limit 1;
$$;

commit;
