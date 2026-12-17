-- v40: permite venda de renovação de acesso da revenda (17/12/2026)
alter table public.iptv_sales drop constraint if exists iptv_sales_kind_check;
alter table public.iptv_sales add constraint iptv_sales_kind_check
  check (kind in ('app_proprio','master_plan','combo_gestor','revenda_access'));
