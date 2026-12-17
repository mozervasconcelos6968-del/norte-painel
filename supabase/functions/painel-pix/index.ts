// painel-pix: vendas do Norte Painel.
// - App próprio revenda->Master: Pix direto do Master (manual ou Asaas dele),
//   acerto manual da parte da Norte Coders (sem split automático).
// - App próprio dono<->Master e plano fixo do Master: Pix normal/manual
//   também pode ser automático pela ponte com o Gestor (Asaas do dono).
// - Combo Gestor R$8: ponte com gestor-pagamento (trava lá: combo só via painel).
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, asaas-access-token', 'Access-Control-Allow-Methods': 'POST, OPTIONS' }
const json = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...cors, 'Content-Type': 'application/json' } })
const BASE_PRICES: Record<string, number> = { painel_banner: 120, painel: 100, universal_banner: 100, universal: 80 }
const KIND_NAMES: Record<string, string> = { painel_banner: 'App próprio painel + banner', painel: 'App próprio painel', universal_banner: 'App próprio universal + banner', universal: 'App próprio universal' }
const baseFor = (env: string) => env === 'production' ? 'https://api.asaas.com/v3' : 'https://sandbox.asaas.com/api/v3'

async function cryptoKey(service: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('painel-asaas:' + service))
  return crypto.subtle.importKey('raw', digest, 'AES-GCM', false, ['encrypt', 'decrypt'])
}
const b64 = (buf: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(buf as ArrayBuffer)))
const unb64 = (t: string) => Uint8Array.from(atob(t), c => c.charCodeAt(0))
async function encryptKey(service: string, plain: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await cryptoKey(service), new TextEncoder().encode(plain))
  return b64(iv) + '.' + b64(ct)
}
async function decryptKey(service: string, stored: string) {
  const [iv, ct] = stored.split('.')
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, await cryptoKey(service), unb64(ct))
  return new TextDecoder().decode(pt)
}
async function sha256hex(t: string) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t))
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('')
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  const url = Deno.env.get('SUPABASE_URL')!, anon = Deno.env.get('SUPABASE_ANON_KEY')!, service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  const admin = createClient(url, service)
  const body = await req.json().catch(() => ({})) as Record<string, any>

  async function asaas(key: string, env: string, path: string, method = 'GET', payload?: unknown) {
    const r = await fetch(baseFor(env) + path, { method, headers: { access_token: key, 'Content-Type': 'application/json', 'User-Agent': 'NortePainel' }, body: payload ? JSON.stringify(payload) : undefined })
    const j = await r.json().catch(() => ({}))
    if (!r.ok) throw new Error(j?.errors?.[0]?.description || ('Asaas HTTP ' + r.status))
    return j
  }
  async function masterAsaas(userId: string) {
    const { data } = await admin.from('iptv_asaas_configs').select('*').eq('user_id', userId).maybeSingle()
    if (!data) return null
    try { return { key: await decryptKey(service, data.api_key_encrypted), env: data.env || 'production' } } catch { return null }
  }
  async function bridge(payload: Record<string, any>) {
    const gestorUrl = Deno.env.get('GESTOR_PAGAMENTO_URL') || ''
    const secret = Deno.env.get('PAINEL_BRIDGE_SECRET') || ''
    if (!gestorUrl || !secret) return { error: 'ponte_nao_configurada', message: 'Pix automático do dono ainda não ligado no servidor.' }
    const r = await fetch(gestorUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-painel-secret': secret }, body: JSON.stringify(payload) })
    return await r.json().catch(() => ({ error: 'ponte_falhou', message: 'Falha na ponte de pagamento.' }))
  }
  async function liberarApp(sale: any) {
    if (!sale.buyer_id) return
    const slug = (sale.app_kind || 'app') + '-' + Math.random().toString(36).slice(2, 6) + '-' + Math.floor(1000 + Math.random() * 9000)
    const { data: buyer } = await admin.from('iptv_resellers').select('app_name,apps_liberados').eq('user_id', sale.buyer_id).maybeSingle()
    await admin.from('iptv_apps').insert({
      owner_id: sale.buyer_id, slug, name: sale.app_name || buyer?.app_name || 'Meu App',
      logo_url: sale.app_logo_url || null, color: sale.app_color || '#00C2FF',
      model_slug: sale.app_slug || null, kind: sale.app_kind || null,
      price_base: sale.cost_amount, price_sale: sale.amount, banner_enabled: String(sale.app_kind || '').includes('banner'),
    })
    if (sale.app_slug) {
      const liberados = Array.isArray(buyer?.apps_liberados) ? buyer.apps_liberados : []
      if (!liberados.includes(sale.app_slug)) {
        await admin.from('iptv_resellers').update({ apps_liberados: [...liberados, sale.app_slug] }).eq('user_id', sale.buyer_id)
      }
    }
  }

  async function notifyOwnerApp(sale: any) {
    if (sale.kind !== 'app_proprio' || sale.owner_notified) return
    const { data: buyer } = sale.buyer_id ? await admin.from('iptv_resellers').select('name,email,whatsapp').eq('user_id', sale.buyer_id).maybeSingle() : { data: null }
    const { data: cat } = sale.app_slug ? await admin.from('iptv_catalog').select('name').eq('slug', sale.app_slug).maybeSingle() : { data: null }
    const text = 'Novo aplicativo próprio pago no Norte Painel ✅\nQuem comprou: ' + (buyer?.name || sale.buyer_email || '') + (buyer?.whatsapp ? ' (' + buyer.whatsapp + ')' : '') + '\nModelo: ' + (cat?.name || sale.app_slug || '-') + '\nNome do app: ' + (sale.app_name || '-') + '\nCor: ' + (sale.app_color || '-') + (sale.app_logo_url ? '\nLogo: ' + sale.app_logo_url : '\nLogo: a pessoa envia no WhatsApp') + '\nValor: R$ ' + Number(sale.amount || 0).toFixed(2).replace('.', ',') + '\nGerar o APK do jeito que a pessoa montou.'
    const base = Deno.env.get('SILLYDEV_URL') || '', tok = Deno.env.get('SILLYDEV_TOKEN') || ''
    let ok = false
    if (base && tok) {
      try {
        const r = await fetch(base.replace(/\/$/, '') + '/send', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok }, body: JSON.stringify({ user_id: 'owner', number: '5593992084808', text }) })
        ok = r.ok
      } catch {}
    }
    await admin.from('iptv_sales').update({ owner_notified: ok, note: ok ? sale.note : 'Aviso ao dono pendente: ' + text }).eq('id', sale.id)
  }
  async function aplicarPago(sale: any) {
    if (!sale || ['pago', 'aguardando_acerto', 'acertado'].includes(sale.status)) return sale
    const now = new Date().toISOString()
    if (sale.kind === 'master_plan' && sale.buyer_id) {
      const { data: m } = await admin.from('iptv_resellers').select('master_plan_expires').eq('user_id', sale.buyer_id).maybeSingle()
      const base = m?.master_plan_expires && m.master_plan_expires >= now.slice(0, 10) ? new Date(m.master_plan_expires + 'T12:00:00Z') : new Date()
      base.setMonth(base.getMonth() + 1)
      await admin.from('iptv_resellers').update({ master_plan: sale.app_slug, master_plan_expires: base.toISOString().slice(0, 10), blocked: false }).eq('user_id', sale.buyer_id)
      await admin.from('iptv_sales').update({ status: 'acertado', paid_at: now, settled_at: now }).eq('id', sale.id)
    } else if (sale.kind === 'revenda_access' && sale.buyer_id) {
      const { data: m } = await admin.from('iptv_resellers').select('access_expires').eq('user_id', sale.buyer_id).maybeSingle()
      const base = m?.access_expires && m.access_expires >= now.slice(0, 10) ? new Date(m.access_expires + 'T12:00:00Z') : new Date()
      base.setMonth(base.getMonth() + 1)
      await admin.from('iptv_resellers').update({ access_expires: base.toISOString().slice(0, 10), blocked: false }).eq('user_id', sale.buyer_id)
      await admin.from('iptv_sales').update({ status: 'pago', paid_at: now }).eq('id', sale.id)
    } else if (sale.kind === 'app_proprio') {
      const { data: seller } = sale.seller_id ? await admin.from('iptv_resellers').select('role').eq('user_id', sale.seller_id).maybeSingle() : { data: null }
      if (seller?.role === 'master') {
        // Pagou o Master; libera quando acertar a parte da Norte Coders.
        await admin.from('iptv_sales').update({ status: 'aguardando_acerto', paid_at: now }).eq('id', sale.id)
      } else {
        await liberarApp(sale)
        await admin.from('iptv_sales').update({ status: 'acertado', paid_at: now, settled_at: now }).eq('id', sale.id)
      }
    } else {
      await admin.from('iptv_sales').update({ status: 'pago', paid_at: now }).eq('id', sale.id)
    }
    const { data } = await admin.from('iptv_sales').select('*').eq('id', sale.id).maybeSingle()

    if (data && ['revenda_access','master_plan'].includes(data.kind) && data.buyer_id) {
      const { data: buyer } = await admin.from('iptv_resellers').select('name,whatsapp,access_expires,master_plan_expires').eq('user_id', data.buyer_id).maybeSingle()
      const { data: seller } = data.seller_id ? await admin.from('iptv_resellers').select('renewal_msg').eq('user_id', data.seller_id).maybeSingle() : { data: null }
      const exp = data.kind === 'master_plan' ? buyer?.master_plan_expires : buyer?.access_expires
      if (buyer?.whatsapp && exp) {
        const tpl = seller?.renewal_msg || 'Olá {nome}! Seu acesso ao Norte Painel foi renovado por mais 1 mês. Nova validade: {validade}. Obrigado pela confiança!'
        const text = tpl.replaceAll('{nome}', buyer.name || '').replaceAll('{validade}', String(exp).split('-').reverse().join('/'))
        const base = Deno.env.get('SILLYDEV_URL') || '', tok = Deno.env.get('SILLYDEV_TOKEN') || ''
        if (base && tok) { try { await fetch(base.replace(/\/$/, '') + '/send', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok }, body: JSON.stringify({ user_id: 'owner', number: String(buyer.whatsapp), text }) }) } catch {} }
      }
    }
    if (data?.kind === 'app_proprio') await notifyOwnerApp(data)
    return data
  }

  try {
    // Webhook Asaas do Master
    if (body.event && body.payment) {
      const tok = req.headers.get('asaas-access-token') || ''
      if (!tok) return json({ error: 'nao autorizado' }, 403)
      const { data: cfg } = await admin.from('iptv_asaas_configs').select('user_id').eq('webhook_token_hash', await sha256hex(tok)).maybeSingle()
      if (!cfg) return json({ error: 'nao autorizado' }, 403)
      if (['PAYMENT_RECEIVED', 'PAYMENT_CONFIRMED'].includes(body.event)) {
        const { data: sale } = await admin.from('iptv_sales').select('*').eq('external_id', body.payment.id).maybeSingle()
        if (sale && sale.seller_id === cfg.user_id) await aplicarPago(sale)
      }
      return json({ ok: true })
    }

    const authHeader = req.headers.get('Authorization') || ''
    const checker = createClient(url, anon, { global: { headers: { Authorization: authHeader } } })
    const { data: { user }, error: uerr } = await checker.auth.getUser(authHeader.replace('Bearer ', ''))
    if (uerr || !user) return json({ error: 'nao_autorizado', message: 'Sessão expirada. Saia e entre de novo.' })
    const { data: me } = await admin.from('iptv_resellers').select('*').eq('user_id', user.id).maybeSingle()
    const isOwner = me?.role === 'dono' || String(user.email || '').toLowerCase() === 'mozervasconcelos6968@gmail.com'
    if (!me && !isOwner) return json({ error: 'sem_acesso', message: 'Conta sem acesso ao painel.' })
    const { data: owner } = await admin.from('iptv_resellers').select('*').eq('role', 'dono').limit(1).maybeSingle()

    if (body.action === 'asaas_status') {
      const { data } = await admin.from('iptv_asaas_configs').select('env,status,updated_at').eq('user_id', user.id).maybeSingle()
      return json({ ok: true, connected: !!data, env: data?.env || null })
    }
    if (body.action === 'asaas_connect') {
      if (me?.role !== 'master') return json({ error: 'sem_permissao', message: 'Pix automático próprio é opção do Master.' })
      const apiKey = String(body.api_key || '').replace(/\s+/g, '')
      const env = body.env === 'sandbox' ? 'sandbox' : 'production'
      if (apiKey.length < 20) return json({ error: 'chave_invalida', message: 'Cole a chave de API do Asaas completa.' })
      try { await asaas(apiKey, env, '/customers?limit=1') } catch (e) { return json({ error: 'chave_recusada', message: 'O Asaas recusou essa chave: ' + String((e as Error).message || e) }) }
      const token = [...crypto.getRandomValues(new Uint8Array(32))].map(b => b.toString(16).padStart(2, '0')).join('')
      const hookUrl = url.replace(/\/$/, '') + '/functions/v1/painel-pix'
      try {
        const list = await asaas(apiKey, env, '/webhooks?limit=100')
        const existing = (list?.data || []).find((w: any) => w.url === hookUrl)
        const payload = { name: 'Norte Painel', url: hookUrl, email: me.email || user.email, enabled: true, interrupted: false, apiVersion: 3, authToken: token, sendType: 'SEQUENTIALLY', events: ['PAYMENT_RECEIVED', 'PAYMENT_CONFIRMED'] }
        if (existing?.id) await asaas(apiKey, env, '/webhooks/' + existing.id, 'PUT', payload)
        else await asaas(apiKey, env, '/webhooks', 'POST', payload)
      } catch {}
      const { error } = await admin.from('iptv_asaas_configs').upsert({ user_id: user.id, api_key_encrypted: await encryptKey(service, apiKey), env, webhook_token_hash: await sha256hex(token), status: 'active', updated_at: new Date().toISOString() })
      if (error) return json({ error: 'salvar_falhou', message: 'Não consegui concluir agora. Tente de novo em instantes.' })
      await admin.from('iptv_resellers').update({ pix_auto: true }).eq('user_id', user.id)
      return json({ ok: true, connected: true, message: 'Pix automático conectado.' })
    }
    if (body.action === 'asaas_disconnect') {
      await admin.from('iptv_asaas_configs').delete().eq('user_id', user.id)
      await admin.from('iptv_resellers').update({ pix_auto: false }).eq('user_id', user.id)
      return json({ ok: true, connected: false })
    }

    if (body.action === 'buy_app') {
      const kind = String(body.app_kind || '')
      if (!BASE_PRICES[kind]) return json({ error: 'tipo_invalido', message: 'Escolha o tipo de aplicativo.' })
      const seller = me?.parent_id
        ? (await admin.from('iptv_resellers').select('*').eq('user_id', me.parent_id).maybeSingle()).data
        : owner
      if (!seller) return json({ error: 'sem_vendedor', message: 'Vendedor não encontrado.' })
      const cost = Number(owner?.app_prices?.[kind] ?? BASE_PRICES[kind])
      const amount = seller.role === 'master'
        ? Number(seller.sale_prices?.[kind] ?? seller.app_prices?.[kind] ?? BASE_PRICES[kind])
        : cost
      // Idempotência: gerar de novo cancela cobrança pendente anterior do mesmo comprador.
      await admin.from('iptv_sales').update({ status: 'cancelado', note: 'Substituída por nova cobrança.' }).eq('buyer_id', user.id).eq('kind', 'app_proprio').eq('status', 'pendente')
      const { data: sale, error: sErr } = await admin.from('iptv_sales').insert({
        seller_id: seller.user_id, buyer_id: user.id, buyer_email: user.email,
        kind: 'app_proprio', app_kind: kind, app_slug: body.app_slug || null, app_name: String(body.app_name || '').trim() || null, app_color: String(body.app_color || '').trim() || null, app_logo_url: String(body.app_logo_url || '').trim() || null,
        amount, cost_amount: seller.role === 'master' ? cost : amount, status: 'pendente',
        pix_mode: 'manual',
      }).select().single()
      if (sErr) return json({ error: 'salvar_falhou', message: 'Não consegui gerar o Pix agora. Tente de novo em instantes.' })

      // Master com Pix automático: cobra no Asaas dele.
      if (seller.role === 'master' && seller.pix_auto) {
        const rec = await masterAsaas(seller.user_id)
        const cpf = String(body.cpf_cnpj || me?.cpf_cnpj || '').replace(/\D/g, '')
        if (rec && (cpf.length === 11 || cpf.length === 14)) {
          try {
            const found = await asaas(rec.key, rec.env, '/customers?email=' + encodeURIComponent(user.email || ''))
            let customerId = found?.data?.[0]?.id
            if (!customerId) customerId = (await asaas(rec.key, rec.env, '/customers', 'POST', { name: me?.name || user.email, email: user.email, cpfCnpj: cpf })).id
            const cob = await asaas(rec.key, rec.env, '/payments', 'POST', { customer: customerId, billingType: 'PIX', value: amount, dueDate: new Date().toISOString().slice(0, 10), description: 'Norte Painel — ' + KIND_NAMES[kind], externalReference: sale.id })
            const qr = await asaas(rec.key, rec.env, '/payments/' + cob.id + '/pixQrCode')
            await admin.from('iptv_sales').update({ pix_mode: 'automatico', external_id: cob.id }).eq('id', sale.id)
            return json({ ok: true, sale_id: sale.id, amount, pix_mode: 'automatico', pix_payload: qr.payload, pix_qr_image: qr.encodedImage, message: 'Pague o Pix para liberar. Depois do acerto com a Norte Coders o aplicativo é liberado.' })
          } catch (e) { /* cai pro manual */ }
        }
      }
      // Dono vendendo direto (ou Master comprando do dono): Pix automático do dono via ponte,
      // com opção manual mostrada na tela (Pix normal, sem taxa).
      if (seller.role === 'dono' && body.pix_mode === 'automatico') {
        const r = await bridge({ action: 'painel_create_pix', amount, description: 'Norte Painel — ' + KIND_NAMES[kind], email: user.email, name: me?.name, cpf_cnpj: body.cpf_cnpj || me?.cpf_cnpj, sale_ref: sale.id })
        if (!r.error) {
          await admin.from('iptv_sales').update({ pix_mode: 'automatico', external_id: 'gestor:' + r.payment_id }).eq('id', sale.id)
          return json({ ok: true, sale_id: sale.id, amount, pix_mode: 'automatico', pix_payload: r.pix_payload, pix_qr_image: r.pix_qr_image })
        }
        return json({ ok: true, sale_id: sale.id, amount, pix_mode: 'manual', pix_key: seller.pix_key || null, message: (r.message || 'Pix automático indisponível.') + ' Pague no Pix normal e avise o vendedor.' })
      }
      return json({ ok: true, sale_id: sale.id, amount, pix_mode: 'manual', pix_key: seller.pix_key || null, seller_name: seller.name, message: seller.role === 'master' ? 'Pague no Pix direto do Master. Ele confirma e acerta com a Norte Coders para liberar.' : 'Pague no Pix normal e avise para liberar (sem taxa).' })
    }

    if (body.action === 'buy_master_plan') {
      if (me?.role !== 'master') return json({ error: 'sem_permissao', message: 'Plano fixo é do Master.' })
      const { data: plan } = await admin.from('iptv_master_plans').select('*').eq('id', String(body.plan_id || '')).maybeSingle()
      if (!plan) return json({ error: 'plano_invalido', message: 'Plano não encontrado.' })
      const { data: sale, error: sErr } = await admin.from('iptv_sales').insert({
        seller_id: owner?.user_id || null, buyer_id: user.id, buyer_email: user.email,
        kind: 'master_plan', app_slug: plan.id, amount: plan.price, cost_amount: plan.price, status: 'pendente', pix_mode: 'manual',
      }).select().single()
      if (sErr) return json({ error: 'salvar_falhou', message: 'Não consegui gerar o Pix agora. Tente de novo em instantes.' })
      if (body.pix_mode === 'automatico') {
        const r = await bridge({ action: 'painel_create_pix', amount: Number(plan.price), description: 'Norte Painel — ' + plan.name + ' (1 mês)', email: user.email, name: me?.name, cpf_cnpj: body.cpf_cnpj || me?.cpf_cnpj, sale_ref: sale.id })
        if (!r.error) {
          await admin.from('iptv_sales').update({ pix_mode: 'automatico', external_id: 'gestor:' + r.payment_id }).eq('id', sale.id)
          return json({ ok: true, sale_id: sale.id, amount: plan.price, pix_mode: 'automatico', pix_payload: r.pix_payload, pix_qr_image: r.pix_qr_image })
        }
        return json({ ok: true, sale_id: sale.id, amount: plan.price, pix_mode: 'manual', pix_key: owner?.pix_key || null, message: (r.message || '') + ' Pague no Pix normal e avise o dono.' })
      }
      return json({ ok: true, sale_id: sale.id, amount: plan.price, pix_mode: 'manual', pix_key: owner?.pix_key || null, message: 'Pague no Pix normal e avise o dono para liberar o mês.' })
    }

    if (body.action === 'buy_access') {
      if (me?.role !== 'revenda') return json({ error: 'sem_permissao', message: 'Renovação de acesso é da revenda. Master renova o plano fixo.' })
      const seller = me?.parent_id
        ? (await admin.from('iptv_resellers').select('*').eq('user_id', me.parent_id).maybeSingle()).data
        : owner
      if (!seller) return json({ error: 'sem_vendedor', message: 'Vendedor não encontrado.' })
      const amount = Number(seller.access_price || 0)
      if (!(amount > 0)) return json({ error: 'preco_nao_definido', message: 'Quem te vendeu ainda não definiu o preço mensal do acesso. Peça para ele definir no Menu do painel.' })
      const { data: sale, error: sErr } = await admin.from('iptv_sales').insert({
        seller_id: seller.user_id, buyer_id: user.id, buyer_email: user.email,
        kind: 'revenda_access', amount, cost_amount: 0, status: 'pendente', pix_mode: 'manual',
      }).select().single()
      if (sErr) return json({ error: 'salvar_falhou', message: 'Não consegui gerar o Pix agora. Tente de novo em instantes.' })
      if (seller.role === 'master' && seller.pix_auto) {
        const rec = await masterAsaas(seller.user_id)
        const cpf = String(body.cpf_cnpj || me?.cpf_cnpj || '').replace(/\D/g, '')
        if (rec && (cpf.length === 11 || cpf.length === 14)) {
          try {
            const found = await asaas(rec.key, rec.env, '/customers?email=' + encodeURIComponent(user.email || ''))
            let customerId = found?.data?.[0]?.id
            if (!customerId) customerId = (await asaas(rec.key, rec.env, '/customers', 'POST', { name: me?.name || user.email, email: user.email, cpfCnpj: cpf })).id
            const cob = await asaas(rec.key, rec.env, '/payments', 'POST', { customer: customerId, billingType: 'PIX', value: amount, dueDate: new Date().toISOString().slice(0, 10), description: 'Norte Painel — renovação de acesso (1 mês)', externalReference: sale.id })
            const qr = await asaas(rec.key, rec.env, '/payments/' + cob.id + '/pixQrCode')
            await admin.from('iptv_sales').update({ pix_mode: 'automatico', external_id: cob.id }).eq('id', sale.id)
            return json({ ok: true, sale_id: sale.id, amount, pix_mode: 'automatico', pix_payload: qr.payload, pix_qr_image: qr.encodedImage, message: 'Pagou, seu acesso renova sozinho por mais 1 mês.' })
          } catch (e) { /* cai pro manual */ }
        }
      }
      if (seller.role === 'dono') {
        const r = await bridge({ action: 'painel_create_pix', amount, description: 'Norte Painel — renovação de acesso (1 mês)', email: user.email, name: me?.name, cpf_cnpj: body.cpf_cnpj || me?.cpf_cnpj, sale_ref: sale.id })
        if (!r.error) {
          await admin.from('iptv_sales').update({ pix_mode: 'automatico', external_id: 'gestor:' + r.payment_id }).eq('id', sale.id)
          return json({ ok: true, sale_id: sale.id, amount, pix_mode: 'automatico', pix_payload: r.pix_payload, pix_qr_image: r.pix_qr_image, message: 'Pagou, seu acesso renova sozinho por mais 1 mês.' })
        }
        return json({ ok: true, sale_id: sale.id, amount, pix_mode: 'manual', pix_key: seller.pix_key || null, message: (r.message || 'Pix automático indisponível.') + ' Pague no Pix normal e avise o dono.' })
      }
      return json({ ok: true, sale_id: sale.id, amount, pix_mode: 'manual', pix_key: seller.pix_key || null, seller_name: seller.name, message: 'Pague no Pix direto do Master. Ele confirma e seu acesso renova por mais 1 mês.' })
    }

    if (body.action === 'buy_combo') {
      const gestorEmail = String(body.gestor_email || user.email || '').trim().toLowerCase()
      const { data: sale, error: sErr } = await admin.from('iptv_sales').insert({
        seller_id: owner?.user_id || null, buyer_id: user.id, buyer_email: gestorEmail,
        kind: 'combo_gestor', amount: Number(owner?.combo_price || 8), cost_amount: Number(owner?.combo_price || 8), status: 'pendente', pix_mode: 'automatico',
      }).select().single()
      if (sErr) return json({ error: 'salvar_falhou', message: 'Não consegui gerar o Pix agora. Tente de novo em instantes.' })
      const r = await bridge({ action: 'painel_create_combo', gestor_email: gestorEmail, name: me?.name, cpf_cnpj: body.cpf_cnpj || me?.cpf_cnpj, sale_ref: sale.id })
      if (r.error) { await admin.from('iptv_sales').update({ status: 'cancelado', note: r.message || r.error }).eq('id', sale.id); return json(r) }
      await admin.from('iptv_sales').update({ external_id: 'gestor:' + r.payment_id }).eq('id', sale.id)
      return json({ ok: true, sale_id: sale.id, amount: Number(owner?.combo_price || 8), pix_mode: 'automatico', pix_payload: r.pix_payload, pix_qr_image: r.pix_qr_image, message: 'Pagou, o Norte Gestor libera 1 mês no e-mail ' + gestorEmail + '.' })
    }

    if (body.action === 'check_sale') {
      const { data: sale } = await admin.from('iptv_sales').select('*').eq('id', String(body.sale_id || '')).maybeSingle()
      if (!sale) return json({ error: 'nao_encontrada', message: 'Venda não encontrada.' })
      if (!isOwner && sale.buyer_id !== user.id && sale.seller_id !== user.id) return json({ error: 'sem_permissao', message: 'Sem permissão.' })
      if (sale.status !== 'pendente') return json({ ok: true, status: sale.status })
      if (String(sale.external_id || '').startsWith('gestor:')) {
        const r = await bridge({ action: 'painel_check_pix', payment_id: String(sale.external_id).slice(7) })
        if (r.paid) { const s = await aplicarPago(sale); return json({ ok: true, status: s?.status, paid: true }) }
        return json({ ok: true, status: 'pendente', paid: false })
      }
      if (sale.external_id && sale.seller_id) {
        const rec = await masterAsaas(sale.seller_id)
        if (rec) {
          try {
            const cob = await asaas(rec.key, rec.env, '/payments/' + sale.external_id)
            if (['RECEIVED', 'CONFIRMED'].includes(cob.status)) { const s = await aplicarPago(sale); return json({ ok: true, status: s?.status, paid: true }) }
          } catch {}
        }
      }
      return json({ ok: true, status: 'pendente', paid: false })
    }

    if (body.action === 'mark_manual_paid') {
      const { data: sale } = await admin.from('iptv_sales').select('*').eq('id', String(body.sale_id || '')).maybeSingle()
      if (!sale) return json({ error: 'nao_encontrada', message: 'Venda não encontrada.' })
      if (!isOwner && sale.seller_id !== user.id) return json({ error: 'sem_permissao', message: 'Só quem vendeu confirma o Pix manual.' })
      const s = await aplicarPago(sale)
      return json({ ok: true, status: s?.status, message: s?.status === 'aguardando_acerto' ? 'Pagamento confirmado. Falta acertar a parte da Norte Coders para liberar.' : 'Pagamento confirmado e liberado.' })
    }

    if (body.action === 'settle') {
      if (!isOwner) return json({ error: 'sem_permissao', message: 'Acerto é com a Norte Coders.' })
      const { data: sale } = await admin.from('iptv_sales').select('*').eq('id', String(body.sale_id || '')).maybeSingle()
      if (!sale) return json({ error: 'nao_encontrada', message: 'Venda não encontrada.' })
      if (sale.status === 'aguardando_acerto') await liberarApp(sale)
      await admin.from('iptv_sales').update({ status: 'acertado', settled_at: new Date().toISOString(), paid_at: sale.paid_at || new Date().toISOString() }).eq('id', sale.id)
      return json({ ok: true, status: 'acertado', message: 'Acerto marcado e aplicativo liberado.' })
    }


    if (body.action === 'cancel_sale' || body.action === 'delete_sale') {
      const { data: sale } = await admin.from('iptv_sales').select('*').eq('id', String(body.sale_id || '')).maybeSingle()
      if (!sale) return json({ error: 'nao_encontrada', message: 'Venda não encontrada.' })
      if (!isOwner && sale.seller_id !== user.id && sale.buyer_id !== user.id) return json({ error: 'sem_permissao', message: 'Sem permissão.' })
      if (body.action === 'cancel_sale') {
        if (sale.status !== 'pendente') return json({ error: 'nao_pendente', message: 'Só venda pendente pode cancelar.' })
        await admin.from('iptv_sales').update({ status: 'cancelado' }).eq('id', sale.id)
        return json({ ok: true, status: 'cancelado', message: 'Venda cancelada.' })
      }
      if (sale.status !== 'cancelado') return json({ error: 'nao_cancelada', message: 'Cancele a venda antes de excluir.' })
      await admin.from('iptv_sales').delete().eq('id', sale.id)
      return json({ ok: true, deleted: true, message: 'Venda excluída.' })
    }

    return json({ error: 'acao_desconhecida', message: 'Ação desconhecida.' })
  } catch (e) {
    return json({ error: 'falha', message: String((e as Error).message || e) })
  }
})
