-- v44: Norte Play Web (iPhone/Android) no catálogo do Norte Painel.
-- Aplicativo web/PWA: cliente abre o link, instala na tela de início e
-- entra com login/senha do painel. Sem venda separada (sale_mode painel).
insert into public.iptv_catalog(slug,name,platform,status,price_base,sort,download_url,sale_mode,note) values
  ('norte-play-web','Norte Play Web','web','disponivel',15,44,
   'https://nortecoders.com.br/norte-play/','painel',
   'Compatível com iPhone e Android: mande o link para a pessoa clicar, abrir e adicionar à tela de início. Entra com o login e a senha cadastrados no painel. Mensal já incluso no plano do painel · Anual R$ 15,00. Não tem lista de reprodução? Contate seu revendedor.')
on conflict (slug) do update set name=excluded.name, platform=excluded.platform,
  status=excluded.status, price_base=excluded.price_base, sort=excluded.sort,
  download_url=excluded.download_url, sale_mode=excluded.sale_mode, note=excluded.note;
