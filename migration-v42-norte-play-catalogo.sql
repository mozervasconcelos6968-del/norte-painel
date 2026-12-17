-- v42: Norte Play (Samsung/LG/Roku/Windows) no catálogo do Norte Painel.
-- Sem venda separada: mensal já incluso no plano do painel, anual R$ 15 à parte.
-- Teste grátis de 3 horas só do aplicativo, sem lista de reprodução.
alter table public.iptv_catalog add column if not exists sale_mode text not null default 'proprio';
alter table public.iptv_catalog add column if not exists note text;
insert into public.iptv_catalog(slug,name,platform,status,price_base,sort,sale_mode,note) values
  ('norte-play-samsung','Norte Play','samsung','em_breve',15,40,'painel','Mensal já incluso no plano do painel · Anual R$ 15,00 · Teste grátis de 3 horas só do aplicativo, sem lista de reprodução. Não tem lista de reprodução? Contate seu revendedor.'),
  ('norte-play-lg','Norte Play','lg','em_breve',15,41,'painel','Mensal já incluso no plano do painel · Anual R$ 15,00 · Teste grátis de 3 horas só do aplicativo, sem lista de reprodução. Não tem lista de reprodução? Contate seu revendedor.'),
  ('norte-play-roku','Norte Play','roku','em_breve',15,42,'painel','Mensal já incluso no plano do painel · Anual R$ 15,00 · Teste grátis de 3 horas só do aplicativo, sem lista de reprodução. Não tem lista de reprodução? Contate seu revendedor.'),
  ('norte-play-windows','Norte Play','windows','em_breve',15,43,'painel','Mensal já incluso no plano do painel · Anual R$ 15,00 · Teste grátis de 3 horas só do aplicativo, sem lista de reprodução. Não tem lista de reprodução? Contate seu revendedor.')
on conflict (slug) do update set name=excluded.name, platform=excluded.platform,
  price_base=excluded.price_base, sort=excluded.sort, sale_mode=excluded.sale_mode, note=excluded.note;
