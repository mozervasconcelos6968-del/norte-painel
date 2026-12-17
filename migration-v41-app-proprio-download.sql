-- v41: especificações do app próprio no pedido + download no catálogo
alter table public.iptv_sales add column if not exists app_name text;
alter table public.iptv_sales add column if not exists app_color text;
alter table public.iptv_sales add column if not exists app_logo_url text;
alter table public.iptv_sales add column if not exists owner_notified boolean not null default false;
alter table public.iptv_catalog add column if not exists download_url text;
alter table public.iptv_catalog add column if not exists downloader_code text;
update public.iptv_catalog c set
  download_url = a.download_url,
  downloader_code = nullif(a.downloader_code,'')
from public.iptv_apps a
where a.slug = c.slug and a.download_url is not null;
