-- v43: aplicativo(s) que o cliente vai usar.
-- app_slugs nulo/vazio = cliente antigo, entra em tudo (não bloquear na virada).
alter table public.iptv_clients add column if not exists app_slugs text[];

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
  limit 1;
$function$;
grant execute on function public.iptv_resolve_app_login(text,text) to anon, authenticated;
