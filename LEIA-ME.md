# Norte Painel

Painel do revendedor (GitHub Pages: https://mozervasconcelos6968-del.github.io/norte-painel/),
ligado ao Supabase `pqmozmtdzljyqgupyevn`.

## Logo do revendedor (19/12/2026)

- Onde troca: aba **Menu > Meu perfil > "Logo do meu aplicativo (Norte Play e Norte Max)"**.
  O revendedor toca em **Enviar logo** (ou **Trocar logo**), escolhe a imagem do celular
  e ela salva na hora — não precisa tocar em "Salvar perfil".
- Aceita **PNG ou JPG de até 5 MB**. PNG com fundo transparente fica melhor.
- A imagem é reduzida no próprio navegador para no máximo **512x512** (mantendo a
  proporção) e, se o PNG passar de ~350 KB, vai diminuindo até caber.
- A logo reduzida é guardada como data URL (base64) na coluna
  `iptv_resellers.logo_url` do próprio revendedor — sem bucket de storage e sem
  migração. As RPCs `iptv_resolve_login`, `iptv_resolve_login_pw` e
  `iptv_resolve_app_login` já devolvem esse `logo_url`, então a logo aparece para
  os clientes do revendedor no **Norte Play** e no **Norte Max** depois que eles
  entram com o login.
- **Remover logo (voltar ao padrão)** grava `logo_url = null`; sem logo, os
  aplicativos mostram a logo padrão Norte Play/Norte Max.
- Logo antiga guardada como URL http continua aparecendo na prévia, e salvar o
  perfil não apaga a logo (o campo de texto "URL da logo" foi removido).
- Cada revendedor só altera a própria logo (`eq user_id` da conta logada, com a
  RLS já existente).
