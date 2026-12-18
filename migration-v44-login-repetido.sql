-- v44: mesmo login pode ser cadastrado mais de uma vez (clientes/aparelhos
-- diferentes, inclusive DNS diferentes) e usado em vários aparelhos.
-- Antes havia índice único em iptv_clients(login): o segundo cadastro com o
-- mesmo login falhava. Não há trava de aparelho/sessão única nos apps.
--
-- Resolução quando há login repetido:
--  1) cadastro liberado neste aplicativo (app_slugs) vem primeiro;
--  2) cadastro não bloqueado e não vencido vem antes do bloqueado/vencido;
--  3) vencimento mais longe primeiro; empate, cadastro mais novo.
-- No Norte Play web a senha também diferencia: iptv_resolve_login_pw
-- prefere o cadastro cuja senha salva é a digitada (DNS diferente).

drop index if exists public.iptv_clients_login_unique;
create index if not exists iptv_clients_login_idx
  on public.iptv_clients (lower(login));

create or replace function public.iptv_resolve_login(p_login text)
returns table(found boolean, reseller_id uuid, client_name text, dns text, app_name text, theme_id text, theme_colors jsonb, logo_url text, blocked boolean)
language sql stable security definer set search_path=public as $$
  select true, r.user_id, c.name, coalesce(d.dns, r.dns), r.app_name, r.theme_id, r.theme_colors, r.logo_url,
         (r.blocked or c.blocked or (c.expires_at is not null and c.expires_at < now()))
  from public.iptv_clients c
  join public.iptv_resellers r on r.user_id=c.reseller_id
  left join public.iptv_dns d on d.id=c.dns_id
  where lower(c.login)=lower(trim(coalesce(p_login,'')))
  order by (r.blocked or c.blocked or (c.expires_at is not null and c.expires_at < now())) asc,
           c.expires_at desc nulls last, c.created_at desc
  limit 1;
$$;
grant execute on function public.iptv_resolve_login(text) to anon, authenticated;

-- Igual à de cima, mas a senha digitada diferencia cadastros repetidos
-- em DNS diferentes (usada pelo proxy do Norte Play web).
create or replace function public.iptv_resolve_login_pw(p_login text, p_senha text)
returns table(found boolean, reseller_id uuid, client_name text, dns text, app_name text, theme_id text, theme_colors jsonb, logo_url text, blocked boolean)
language sql stable security definer set search_path=public as $$
  select true, r.user_id, c.name, coalesce(d.dns, r.dns), r.app_name, r.theme_id, r.theme_colors, r.logo_url,
         (r.blocked or c.blocked or (c.expires_at is not null and c.expires_at < now()))
  from public.iptv_clients c
  join public.iptv_resellers r on r.user_id=c.reseller_id
  left join public.iptv_dns d on d.id=c.dns_id
  where lower(c.login)=lower(trim(coalesce(p_login,'')))
  order by (coalesce(c.senha,'') <> '' and c.senha = coalesce(p_senha,'')) desc,
           (r.blocked or c.blocked or (c.expires_at is not null and c.expires_at < now())) asc,
           c.expires_at desc nulls last, c.created_at desc
  limit 1;
$$;
grant execute on function public.iptv_resolve_login_pw(text,text) to anon, authenticated;

drop function if exists public.iptv_resolve_app_login(text, text);
create function public.iptv_resolve_app_login(p_code text, p_login text)
returns table(found boolean, reseller_id uuid, client_name text, dns text, app_name text, logo_url text, color text, banner_enabled boolean, whatsapp text, theme_id text, theme_colors jsonb, blocked boolean, blocked_reason text)
language sql stable security definer set search_path to 'public'
as $function$
  select true, r.user_id, c.name, coalesce(d.dns, ad.dns, r.dns),
    coalesce(a.name, r.app_name), coalesce(a.logo_url, r.logo_url), a.color,
    coalesce(a.banner_enabled, true), nullif(trim(coalesce(a.whatsapp,'')),''),
    r.theme_id, r.theme_colors,
    (r.blocked or c.blocked or (c.expires_at is not null and c.expires_at < now()) or app_blocked),
    case when app_blocked then 'Este login não está liberado neste aplicativo. Fale com seu revendedor.' else null end
  from public.iptv_clients c
  join public.iptv_resellers r on r.user_id=c.reseller_id
  left join public.iptv_dns d on d.id=c.dns_id
  left join public.iptv_apps a on a.owner_id=r.user_id and a.slug=lower(trim(coalesce(p_code,'')))
  left join lateral (select dd.dns from public.iptv_dns dd where dd.reseller_id=r.user_id
      and a.dns_ids is not null and dd.id::text=(a.dns_ids->>0) limit 1) ad on true
  cross join lateral (select (
      c.app_slugs is not null and cardinality(c.app_slugs) > 0
      and not (lower(trim(coalesce(p_code,''))) = any(c.app_slugs)
               or (a.model_slug is not null and a.model_slug = any(c.app_slugs))
               or (a.slug is not null and a.slug = any(c.app_slugs)))
    ) as app_blocked) ab
  where lower(c.login)=lower(trim(coalesce(p_login,'')))
    and (lower(trim(coalesce(p_code,''))) in ('norte-tv','ntv-futebol','ibo','smart-player','vu-player-pro','xciptv','color-play','nova-play','kids-player','norte-player','norte-play','norte-player-pc','anime-play','future-play','ntv-futebol-samsung','ntv-futebol-lg','ntv-futebol-roku','norte-play-samsung','norte-play-lg','norte-play-roku','norte-play-windows') or a.id is not null)
  order by app_blocked asc,
           (r.blocked or c.blocked or (c.expires_at is not null and c.expires_at < now())) asc,
           c.expires_at desc nulls last, c.created_at desc
  limit 1;
$function$;
grant execute on function public.iptv_resolve_app_login(text,text) to anon, authenticated;
