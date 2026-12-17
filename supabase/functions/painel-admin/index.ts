// painel-admin: dono cadastra Master/revenda, Master cadastra revenda dele.
// Master NÃO cadastra Master. Senha definida por quem cadastra, nunca logada.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' }
const json = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...cors, 'Content-Type': 'application/json' } })

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  const url = Deno.env.get('SUPABASE_URL')!, anon = Deno.env.get('SUPABASE_ANON_KEY')!, service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  const admin = createClient(url, service)
  const body = await req.json().catch(() => ({})) as Record<string, any>
  const authHeader = req.headers.get('Authorization') || ''
  const checker = createClient(url, anon, { global: { headers: { Authorization: authHeader } } })
  const { data: { user }, error: uerr } = await checker.auth.getUser(authHeader.replace('Bearer ', ''))
  if (uerr || !user) return json({ error: 'nao_autorizado', message: 'Sessão expirada. Saia e entre de novo.' })
  const { data: me } = await admin.from('iptv_resellers').select('*').eq('user_id', user.id).maybeSingle()
  const isOwner = me?.role === 'dono' || String(user.email || '').toLowerCase() === 'mozervasconcelos6968@gmail.com'
  const myRole = isOwner ? 'dono' : (me?.role || 'sem_acesso')
  if (!me && !isOwner) return json({ error: 'sem_acesso', message: 'Conta sem acesso ao painel.' })


  async function sendWhats(number: string, text: string) {
    const base = Deno.env.get('SILLYDEV_URL') || '', tok = Deno.env.get('SILLYDEV_TOKEN') || ''
    if (!base || !tok || !number) return false
    try {
      const r = await fetch(base.replace(/\/$/, '') + '/send', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok }, body: JSON.stringify({ user_id: 'owner', number, text }) })
      return r.ok
    } catch { return false }
  }
  const DEFAULT_RENEWAL = 'Olá {nome}! Seu acesso ao Norte Painel foi renovado por mais 1 mês. Nova validade: {validade}. Obrigado pela confiança!'
  try {
    if (body.action === 'create_account') {
      const role = String(body.role || 'revenda')
      const email = String(body.email || '').trim().toLowerCase()
      const password = String(body.password || '')
      const name = String(body.name || '').trim()
      if (!email.includes('@')) return json({ error: 'email_invalido', message: 'Informe um e-mail válido.' })
      if (password.length < 6) return json({ error: 'senha_curta', message: 'Senha com pelo menos 6 caracteres.' })
      if (role === 'master' && !isOwner) return json({ error: 'sem_permissao', message: 'Só o dono cadastra Master.' })
      if (role === 'revenda' && !isOwner && myRole !== 'master') return json({ error: 'sem_permissao', message: 'Revenda não cadastra conta.' })
      if (!['master', 'revenda'].includes(role)) return json({ error: 'papel_invalido', message: 'Papel inválido.' })
      const parentId = role === 'revenda' && myRole === 'master' ? user.id : (body.parent_id || null)
      // limite do plano do Master
      if (parentId) {
        const { data: master } = await admin.from('iptv_resellers').select('master_plan').eq('user_id', parentId).maybeSingle()
        const { data: plan } = await admin.from('iptv_master_plans').select('max_resellers').eq('id', master?.master_plan || 'master_100').maybeSingle()
        if (plan?.max_resellers) {
          const { count } = await admin.from('iptv_resellers').select('user_id', { count: 'exact', head: true }).eq('parent_id', parentId).eq('role', 'revenda')
          if ((count || 0) >= plan.max_resellers) return json({ error: 'limite_master', message: 'Plano do Master cheio (' + plan.max_resellers + ' revendas). Faça upgrade do plano.' })
        }
      }
      let userId = ''
      let reused = false
      const { data: created, error: cErr } = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { name } })
      if (created?.user) userId = created.user.id
      else {
        // E-mail já tem conta: aproveita a existente e só liga no nível certo.
        const { data: list } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 })
        const found = (list?.users || []).find((u: any) => String(u.email || '').toLowerCase() === email)
        if (!found) return json({ error: 'criar_falhou', message: 'Não foi possível criar a conta. Confira o e-mail e tente de novo.' })
        userId = found.id; reused = true
      }
      const row: Record<string, any> = {
        user_id: userId, name: name || email, email,
        whatsapp: String(body.whatsapp || '').replace(/\D/g, '') || null,
        role, parent_id: parentId, app_name: String(body.app_name || 'NORTE TV'),
        plano: 'mensal', creditos: 0, apps_liberados: [],
      }
      if (role === 'master') {
        row.master_plan = ['master_100', 'master_200', 'master_ilimitado'].includes(body.master_plan) ? body.master_plan : 'master_100'
        const d = new Date(); d.setMonth(d.getMonth() + 1)
        row.master_plan_expires = d.toISOString().slice(0, 10)
      }
      const { error: iErr } = await admin.from('iptv_resellers').upsert(row, { onConflict: 'user_id' })
      if (iErr) { if (!reused) await admin.auth.admin.deleteUser(userId); return json({ error: 'salvar_falhou', message: 'Não foi possível salvar o cadastro. Tente de novo.' }) }
      return json({ ok: true, user_id: userId, role, message: (role === 'master' ? 'Master' : 'Revenda') + ' cadastrado(a).' })
    }

    if (body.action === 'delete_account' || body.action === 'set_blocked') {
      const targetId = String(body.user_id || '')
      const { data: target } = await admin.from('iptv_resellers').select('user_id,role,parent_id').eq('user_id', targetId).maybeSingle()
      if (!target) return json({ error: 'nao_encontrado', message: 'Conta não encontrada.' })
      if (target.role === 'dono') return json({ error: 'sem_permissao', message: 'A conta do dono não pode ser alterada.' })
      if (!isOwner && target.parent_id !== user.id) return json({ error: 'sem_permissao', message: 'Você só gerencia as suas revendas.' })
      if (body.action === 'set_blocked') {
        const { error } = await admin.from('iptv_resellers').update({ blocked: !!body.blocked }).eq('user_id', targetId)
        if (error) return json({ error: 'falhou', message: 'Não consegui concluir agora. Tente de novo em instantes.' })
        return json({ ok: true, message: body.blocked ? 'Conta bloqueada.' : 'Conta desbloqueada.' })
      }
      await admin.from('iptv_resellers').delete().eq('user_id', targetId)
      await admin.auth.admin.deleteUser(targetId)
      return json({ ok: true, message: 'Conta excluída.' })
    }

    if (body.action === 'set_expires') {
      const targetId = String(body.user_id || '')
      const date = String(body.date || '')
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return json({ error: 'data_invalida', message: 'Informe a data no formato AAAA-MM-DD.' })
      const { data: target } = await admin.from('iptv_resellers').select('user_id,role,parent_id').eq('user_id', targetId).maybeSingle()
      if (!target || target.role === 'dono') return json({ error: 'sem_permissao', message: 'Conta não pode ser alterada.' })
      if (!isOwner && target.parent_id !== user.id) return json({ error: 'sem_permissao', message: 'Você só gerencia as suas revendas.' })
      const col = target.role === 'master' ? 'master_plan_expires' : 'access_expires'
      const { error } = await admin.from('iptv_resellers').update({ [col]: date }).eq('user_id', targetId)
      if (error) return json({ error: 'falhou', message: 'Não consegui concluir agora. Tente de novo em instantes.' })
      return json({ ok: true, message: 'Validade atualizada para ' + date.split('-').reverse().join('/') + '.' })
    }

    if (body.action === 'renew_1m' || body.action === 'set_role' || body.action === 'set_renewal_msg') {
      if (body.action === 'set_renewal_msg') {
        if (!isOwner && myRole !== 'master') return json({ error: 'sem_permissao', message: 'Só dono ou Master edita a mensagem.' })
        const { error } = await admin.from('iptv_resellers').update({ renewal_msg: String(body.message || '').trim() || null }).eq('user_id', user.id)
        if (error) return json({ error: 'falhou', message: 'Não consegui salvar a mensagem.' })
        return json({ ok: true, message: 'Mensagem de renovação salva.' })
      }
      const targetId = String(body.user_id || '')
      const { data: target } = await admin.from('iptv_resellers').select('*').eq('user_id', targetId).maybeSingle()
      if (!target || target.role === 'dono') return json({ error: 'sem_permissao', message: 'Conta não pode ser alterada.' })
      if (body.action === 'set_role') {
        if (!isOwner) return json({ error: 'sem_permissao', message: 'Só o dono transforma revenda em Master.' })
        const role = body.role === 'master' ? 'master' : 'revenda'
        const patch: Record<string, any> = { role }
        if (role === 'master') {
          patch.parent_id = null
          patch.master_plan = target.master_plan || 'master_100'
          if (!target.master_plan_expires) { const d = new Date(); d.setMonth(d.getMonth() + 1); patch.master_plan_expires = d.toISOString().slice(0, 10) }
        }
        const { error } = await admin.from('iptv_resellers').update(patch).eq('user_id', targetId)
        if (error) return json({ error: 'falhou', message: 'Não consegui concluir agora.' })
        return json({ ok: true, role, message: role === 'master' ? 'Agora é Master. Clientes, DNS e aplicativos foram mantidos.' : 'Voltou a ser revenda. Clientes, DNS e aplicativos foram mantidos.' })
      }
      if (!isOwner && target.parent_id !== user.id) return json({ error: 'sem_permissao', message: 'Você só gerencia as suas revendas.' })
      const col = target.role === 'master' ? 'master_plan_expires' : 'access_expires'
      const today = new Date().toISOString().slice(0, 10)
      const base = target[col] && target[col] >= today ? new Date(target[col] + 'T12:00:00Z') : new Date()
      base.setMonth(base.getMonth() + 1)
      const nova = base.toISOString().slice(0, 10)
      const { error } = await admin.from('iptv_resellers').update({ [col]: nova, blocked: false }).eq('user_id', targetId)
      if (error) return json({ error: 'falhou', message: 'Não consegui renovar agora.' })
      const { data: sender } = await admin.from('iptv_resellers').select('renewal_msg').eq('user_id', user.id).maybeSingle()
      const tpl = sender?.renewal_msg || DEFAULT_RENEWAL
      const text = tpl.replaceAll('{nome}', target.name || '').replaceAll('{validade}', nova.split('-').reverse().join('/'))
      const sent = target.whatsapp ? await sendWhats(String(target.whatsapp), text) : false
      return json({ ok: true, expires: nova, message: 'Renovado por 1 mês. Nova validade: ' + nova.split('-').reverse().join('/') + '.' + (sent ? ' Mensagem enviada no WhatsApp ✅' : '') })
    }
    if (body.action === 'owner_settings') {
      if (!isOwner) return json({ error: 'sem_permissao', message: 'Só o dono edita valores.' })
      if (body.plan_prices) {
        for (const [id, price] of Object.entries(body.plan_prices)) {
          const v = Number(price)
          if (v > 0) await admin.from('iptv_master_plans').update({ price: v }).eq('id', id)
        }
      }
      const patch: Record<string, any> = {}
      if (body.combo_price != null && Number(body.combo_price) > 0) patch.combo_price = Number(body.combo_price)
      if (body.app_prices) patch.app_prices = body.app_prices
      if (body.access_price != null) patch.access_price = Number(body.access_price) || null
      if (Object.keys(patch).length) {
        const { error } = await admin.from('iptv_resellers').update(patch).eq('user_id', user.id)
        if (error) return json({ error: 'falhou', message: 'Não consegui concluir agora. Tente de novo em instantes.' })
      }
      return json({ ok: true, message: 'Valores salvos ✅ valem na hora, sem atualizar o app.' })
    }
    return json({ error: 'acao_desconhecida', message: 'Ação desconhecida.' })
  } catch (e) {
    return json({ error: 'falha', message: String((e as Error).message || e) })
  }
})
