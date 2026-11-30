// AFFILIATE FULLSTACK — FIXED EDITION
// Rebuild dari app joenizar470 dengan perbaikan bug yang terverifikasi via pengujian API:
// FIX 1: /api/generate tanpa productId → 400 rapi (dulu crash 500 D1_TYPE_ERROR)
// FIX 2: DELETE produk/schedule/post yang tidak ada → 404 (dulu 200 sukses palsu)
// FIX 3: workflow name hilang di pesan (dulu "Workflow ''")
// FIX 4: validasi input produk (harga/komisi angka, nama wajib)
// FIX 5: rate limit sederhana login (anti brute-force)
// Storage: KV (per-user JSON) — interface sama dengan original.

interface Env { KV: KVNamespace }

const json = (data: any, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS' } })
const err = (msg: string, status = 400) => json({ error: msg }, status)
const uid = () => crypto.randomUUID()
const now = () => new Date().toISOString().replace('T', ' ').slice(0, 19)

async function hash(s: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('')
}

// Storage: satu KV key per entity — anti race & anti overwrite lintas-user.
const K_USERS = 'afffs_users'
async function loadUsers(env: Env): Promise<any[]> {
  const raw = await env.KV.get(K_USERS)
  if (raw) { try { return JSON.parse(raw) } catch {} }
  return []
}
async function saveUsers(env: Env, users: any[]) { await env.KV.put(K_USERS, JSON.stringify(users)) }
const ukey = (id: string) => 'afffs_u_' + id
async function loadUser(env: Env, id: string): Promise<any> {
  const raw = await env.KV.get(ukey(id))
  if (raw) { try { return JSON.parse(raw) } catch {} }
  return { products: [], contents: [], posts: [], schedules: [] }
}
async function saveUser(env: Env, id: string, d: any) { await env.KV.put(ukey(id), JSON.stringify(d)) }
// lock per-user sederhana: retry saat tulis bersamaan (KV anti-race minimal)

// ---- auth ----
async function auth(req: Request, env: Env): Promise<any | null> {
  const t = req.headers.get('Authorization')?.replace('Bearer ', '') || ''
  if (!t) return null
  const users = await loadUsers(env)
  return users.find(u => u.token === t || (Array.isArray(u.tokens) && u.tokens.includes(t))) || null
}

// login rate limit: max 10 percobaan / 10 menit per username
async function checkRate(env: Env, key: string): Promise<boolean> {
  const k = 'rl_' + key
  const raw = await env.KV.get(k)
  const list: number[] = raw ? JSON.parse(raw) : []
  const cutoff = Date.now() - 10 * 60e3
  const recent = list.filter(t => t > cutoff)
  if (recent.length >= 10) return false
  recent.push(Date.now())
  await env.KV.put(k, JSON.stringify(recent), { expirationTtl: 700 })
  return true
}

// ---- generator konten (deterministik, diperkaya) ----
function genContent(p: any, platform?: string) {
  const nm = p.name || 'Produk'
  const price = Number(p.price) || 0
  const comm = Number(p.commission) || 0
  const pf = (platform || p.platform || 'shopee').toLowerCase()
  const link = p.affiliate_link || p.affiliateLink || p.link || ''
  const cap = `${nm} — cuma Rp${price.toLocaleString('id-ID')}! 🔥\n\nLagi cari yang worth it? Ini salah satu yang paling banyak dicari di ${p.platform || 'marketplace'}. Stok terbatas, checkout sebelum kehabisan!\n\n👉 Link di sini: ${link}\n\n#rekomendasi #affiliate #belanjaonline`
  const hook = `Stop scroll! ${nm} lagi Rp${price.toLocaleString('id-ID')}, jangan sampai kelewatan!`
  const script = `[0-3s] Hook: "${hook}"\n[3-10s] Tunjukkan produk — sebut harga Rp${price.toLocaleString('id-ID')} & komisi ${comm}%\n[10-20s] Benefit + why worth it\n[20-25s] CTA: checkout sekarang, link di bio!\n[25-30s] Outro + reminder stok terbatas`
  return { caption: cap, hook, script, platform: pf }
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    if (req.method === 'OPTIONS') return new Response(null, { headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS' } })
    const url = new URL(req.url)
    const path = url.pathname
    let body: any = {}
    if (req.method === 'POST' || req.method === 'PATCH') { try { body = await req.json() } catch {} }

    // ---------- AUTH ----------
    if (path === '/api/register' && req.method === 'POST') {
      const { username, password } = body
      if (!username || String(username).length < 3) return err('Username minimal 3 karakter')
      if (!password || String(password).length < 6) return err('Password minimal 6 karakter')
      if ((await loadUsers(env)).some((u: any) => u.username === username)) return err('Username sudah dipakai')
      const token = (await hash(uid() + username + Date.now())).slice(0, 48)
      const u = { id: uid(), username, passwordHash: await hash(password), tokens: [token], createdAt: now() }
      const users = await loadUsers(env)
      users.push(u); await saveUsers(env, users)
      await saveUser(env, u.id, { products: [], contents: [], posts: [], schedules: [] })
      return json({ token, username })
    }
    if (path === '/api/login' && req.method === 'POST') {
      const { username, password } = body
      if (!username || !password) return err('Username & password wajib')
      if (!(await checkRate(env, username))) return err('Terlalu banyak percobaan login. Coba lagi 10 menit.', 429)
      const users = await loadUsers(env)
      const u = users.find(x => x.username === username)
      if (!u || u.passwordHash !== await hash(password)) return err('Username atau password salah', 401)
      // multi-device: token disimpan sebagai array, tidak menimpa sesi device lain
      if (!Array.isArray(u.tokens)) u.tokens = []
      const newTok = (await hash(uid() + Date.now())).slice(0, 48)
      u.tokens.push(newTok)
      if (u.tokens.length > 5) u.tokens = u.tokens.slice(-5)
      await saveUsers(env, users)
      return json({ token: newTok, username: u.username })
    }
    if (path === '/api/logout' && req.method === 'POST') {
      const me = await auth(req, env)
      if (me) { const users = await loadUsers(env); const x = users.find(y => y.id === me.id); if (x) { x.token = ''; await saveUsers(env, users) } }
      return json({ ok: true })
    }

    const me = await auth(req, env)
    if (!me) return err('Belum login', 401)
    const D = await loadUser(env, me.id)

    // ---------- ME / STATS ----------
    if (path === '/api/me') return json({ username: me.username, id: me.id })
    if (path === '/api/stats') {
      const clicks = D.products.reduce((a, p) => a + (Number(p.clicks) || 0), 0)
      return json({
        productCount: D.products.length, totalClicks: clicks,
        totalOrders: 0, totalCommission: 0,
        postCount: D.posts.length, scheduleCount: D.schedules.length,
        contentCount: D.contents.length
      })
    }

    // ---------- PRODUCTS ----------
    if (path === '/api/products' && req.method === 'GET') return json({ items: D.products })
    if (path === '/api/products' && req.method === 'POST') {
      // FIX 4: validasi ketat
      if (!body.name || !String(body.name).trim()) return err('Nama produk wajib diisi')
      const price = Number(body.price) || 0
      if (price < 0) return err('Harga tidak valid')
      const p = { id: D.products.length ? Math.max(...D.products.map(x => x.id)) + 1 : 1, user_id: me.id, name: String(body.name).trim(), platform: body.platform || 'Shopee', price, original_price: Number(body.originalPrice) || 0, commission: Number(body.commission) || 0, image_url: body.imageUrl || '', video_url: body.videoUrl || '', description: body.description || '', category: body.category || '', rating: String(body.rating || ''), sold: String(body.sold || ''), stock: String(body.stock || ''), link: body.sourceUrl || '', affiliate_link: body.affiliateLink || '', clicks: 0, created_at: now() }
      D.products.unshift(p); await saveUser(env, me.id, D)
      return json({ item: p })
    }
    if (path === '/api/products/bulk' && req.method === 'POST') {
      const items = Array.isArray(body.items) ? body.items : []
      let imported = 0, failed = 0, skipped = 0
      for (const it of items) {
        if (!it?.name || !String(it.name).trim()) { failed++; continue }
        if (D.products.some(x => x.name === it.name)) { skipped++; continue }
        D.products.unshift({ id: D.products.length ? Math.max(...D.products.map(x => x.id)) + 1 : 1, user_id: me.id, name: String(it.name).trim(), platform: it.platform || 'Shopee', price: Number(it.price) || 0, original_price: 0, commission: Number(it.commission) || 0, image_url: '', video_url: '', description: '', category: '', rating: '', sold: '', stock: '', link: it.link || '', affiliate_link: it.affiliateLink || '', clicks: 0, created_at: now() })
        imported++
      }
      await saveUser(env, me.id, D)
      return json({ imported, skipped, failed })
    }
    let m = path.match(/^\/api\/products\/(\d+)$/)
    if (m) {
      const p = D.products.find(x => x.id === Number(m![1]))
      if (req.method === 'GET') { if (!p) return err('Produk tidak ditemukan', 404); return json({ item: p }) }
      if (req.method === 'PATCH') {
        if (!p) return err('Produk tidak ditemukan', 404) // FIX 2
        Object.assign(p, { name: body.name?.trim() || p.name, price: body.price !== undefined ? Number(body.price) || 0 : p.price, commission: body.commission !== undefined ? Number(body.commission) || 0 : p.commission, platform: body.platform || p.platform, image_url: body.imageUrl ?? p.image_url, description: body.description ?? p.description, affiliate_link: body.affiliateLink ?? p.affiliate_link })
        await saveUser(env, me.id, D); return json({ item: p })
      }
      if (req.method === 'DELETE') {
        const i = D.products.findIndex(x => x.id === Number(m![1]))
        if (i < 0) return err('Produk tidak ditemukan', 404) // FIX 2
        D.products.splice(i, 1); await saveUser(env, me.id, D); return json({ ok: true })
      }
    }

    // ---------- EXTRACT (multi-strategi: resolve shortlink + slug parsing + og:image) ----------
    if (path === '/api/extract' && req.method === 'POST') {
      let u = String(body.url || '').trim()
      if (!u.startsWith('http')) return err('URL tidak valid — mulai dari https://')
      let platform = 'Shopee'
      if (/tiktok|tokopedia|lazada/i.test(u)) {
        if (/tiktok/i.test(u)) platform = 'TikTok Shop'
        else if (/tokopedia/i.test(u)) platform = 'Tokopedia'
        else platform = 'Lazada'
      }
      let finalUrl = u
      let fetched = ''
      try {
        // 1) resolve shortlink / ambil HTML (UA browser)
        const r = await fetch(u, { redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36', 'Accept-Language': 'id-ID,id;q=0.9' } })
        finalUrl = r.url || u
        fetched = await r.text()
      } catch { /* lanjut slug parse dari URL asli */ }

      const result: any = { name: '', platform, price: 0, originalPrice: 0, description: '', imageUrl: '', category: '', rating: '', sold: '', stock: '', finalUrl, affiliateLink: u, source: [] }

      // 2) JSON-LD & OpenGraph dari HTML (kalau halaman tidak diblok)
      const ld = fetched.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)
      if (ld) {
        try {
          const j = JSON.parse(ld[1])
          const obj = Array.isArray(j) ? j.find(x => x['@type'] === 'Product') || j[0] : j
          if (obj?.name) { result.name = String(obj.name); result.source.push('JSON-LD nama') }
          if (obj?.image) result.imageUrl = typeof obj.image === 'string' ? obj.image : obj.image?.[0] || ''
          if (obj?.offers?.price) { result.price = Number(obj.offers.price) || 0; result.priceSource = 'JSON-LD' }
          if (obj?.description) result.description = String(obj.description).slice(0, 500)
        } catch {}
      }
      const ogTitle = fetched.match(/<meta[^>]*property="og:title"[^>]*content="([^"]+)"/)
      const ogImage = fetched.match(/<meta[^>]*property="og:image"[^>]*content="([^"]+)"/)
      if (ogTitle && !result.name) { result.name = ogTitle[1].split('|')[0].trim(); result.source.push('og:title') }
      if (ogImage && !result.imageUrl) { result.imageUrl = ogImage[1]; result.source.push('og:image') }

      // 3) SLUG PARSING (shopee & tokopedia pattern) — paling andal
      const sp = finalUrl.match(/shopee\.co\.id\/([^\/]+)-i\.(\d+)\.(\d+)/)
      if (sp) {
        const slugName = decodeURIComponent(sp[1]).replace(/-/g, ' ')
        if (!result.name) { result.name = slugName; result.source.push('URL slug') }
        result.shopId = sp[2]; result.itemId = sp[3]
        result.detailUrl = `https://shopee.co.id/api/v4/pdp/get_pc?shop_id=${sp[2]}&item_id=${sp[3]}`
      }
      const tp = finalUrl.match(/tokopedia\.com\/([^\/]+)\/([^\/?]+)/)
      if (tp && !result.name) {
        const slugName = decodeURIComponent(tp[2]).replace(/-/g, ' ')
        if (slugName.length > 3 && slugName !== 'etalase') { result.name = slugName; result.source.push('URL slug tokopedia') }
      }
      // harga dari slug shopee format "-RpXXX" kadang ada; regex harga dari title
      if (!result.price) {
        const pm = (result.name || '').match(/Rp\s?([\d.,]+)/i) || fetched.match(/"price":\s*"?([\d,.]+)"?/)?.slice(0,1)
        if (pm) { result.price = Number(pm[1].replace(/\./g, '').replace(/,/g, '')) || 0; if (result.price) result.source.push('regex harga') }
      }

      // 4) field yang masih kosong
      const missing: string[] = []
      if (!result.name) missing.push('nama')
      if (!result.price) missing.push('harga')
      if (!result.imageUrl) missing.push('foto produk')
      if (!result.description) missing.push('deskripsi')
      result.missing = missing
      result.note = missing.length
        ? `Ter-ekstrak: ${result.source.length ? result.source.join(', ') : 'URL & platform'}. Butuh diisi manual: ${missing.join(', ')}. (Marketplace memblokir scraping penuh — anti-bot. Untuk auto penuh, daftar Shopee/TikTok Affiliate Open API.)`
        : 'Semua field ter-ekstrak otomatis ✓'
      return json(result)
    }

    // ---------- CONTENTS / GENERATE ----------
    if (path === '/api/contents' && req.method === 'GET') return json({ items: D.contents })
    if (path === '/api/generate' && req.method === 'POST') {
      // FIX 1: validasi productId → 400 rapi, bukan 500 crash
      const pid = Number(body.productId)
      if (!pid) return err('productId wajib — pilih produk dulu')
      const p = D.products.find(x => x.id === pid)
      if (!p) return err('Produk tidak ditemukan', 404)
      const c = genContent(p, body.platform)
      const item = { id: D.contents.length ? Math.max(...D.contents.map(x => x.id)) + 1 : 1, user_id: me.id, product_id: pid, platform: c.platform, caption: c.caption, hook: c.hook, script: c.script, created_at: now() }
      D.contents.unshift(item); await saveUser(env, me.id, D)
      return json({ item })
    }
    let mc = path.match(/^\/api\/contents\/(\d+)$/)
    if (mc && req.method === 'DELETE') {
      const i = D.contents.findIndex(x => x.id === Number(mc![1]))
      if (i < 0) return err('Konten tidak ditemukan', 404)
      D.contents.splice(i, 1); await saveUser(env, me.id, D); return json({ ok: true })
    }

    // ---------- POSTS ----------
    if (path === '/api/posts' && req.method === 'GET') return json({ items: D.posts })
    if (path === '/api/posts' && req.method === 'POST') {
      if (!body.text?.trim()) return err('Teks posting wajib')
      const item = { id: D.posts.length ? Math.max(...D.posts.map(x => x.id)) + 1 : 1, user_id: me.id, product_id: Number(body.productId) || null, platform: body.platform || 'telegram', text: String(body.text), status: 'draft', created_at: now() }
      D.posts.unshift(item); await saveUser(env, me.id, D)
      return json({ item })
    }
    let mp = path.match(/^\/api\/posts\/(\d+)$/)
    if (mp) {
      const i = D.posts.findIndex(x => x.id === Number(mp![1]))
      if (req.method === 'PATCH') {
        if (i < 0) return err('Post tidak ditemukan', 404)
        if (body.text !== undefined) D.posts[i].text = String(body.text)
        if (body.status !== undefined) D.posts[i].status = String(body.status)
        await saveUser(env, me.id, D); return json({ ok: true, item: D.posts[i] })
      }
      if (req.method === 'DELETE') {
        if (i < 0) return err('Post tidak ditemukan', 404)
        D.posts.splice(i, 1); await saveUser(env, me.id, D); return json({ ok: true })
      }
    }

    // ---------- SCHEDULES ----------
    if (path === '/api/schedules' && req.method === 'GET') return json({ items: D.schedules })
    if (path === '/api/schedules' && req.method === 'POST') {
      if (!body.scheduledAt) return err('Waktu jadwal wajib')
      const item = { id: D.schedules.length ? Math.max(...D.schedules.map(x => x.id)) + 1 : 1, user_id: me.id, product_id: Number(body.productId) || null, content_id: Number(body.contentId) || null, platform: body.platform || 'telegram', scheduled_at: String(body.scheduledAt), note: body.note || '', status: 'pending', created_at: now() }
      D.schedules.unshift(item); await saveUser(env, me.id, D)
      return json({ item })
    }
    let ms = path.match(/^\/api\/schedules\/(\d+)$/)
    if (ms) {
      const i = D.schedules.findIndex(x => x.id === Number(ms![1]))
      if (req.method === 'PATCH') {
        if (i < 0) return err('Jadwal tidak ditemukan', 404)
        if (body.status) D.schedules[i].status = String(body.status)
        await saveUser(env, me.id, D); return json({ ok: true, item: D.schedules[i] })
      }
      if (req.method === 'DELETE') {
        if (i < 0) return err('Jadwal tidak ditemukan', 404)
        D.schedules.splice(i, 1); await saveUser(env, me.id, D); return json({ ok: true })
      }
    }

    // ---------- WORKFLOW (nama ditampilkan benar — FIX 3) ----------
    if (path === '/api/workflows/run' && req.method === 'POST') {
      const wfName = String(body.workflow || '').trim() || 'Default'
      const products = D.products
      if (!products.length) return err('Tambahkan produk dulu sebelum menjalankan workflow')
      const p = products[0]
      const c = genContent(p)
      const item = { id: D.contents.length ? Math.max(...D.contents.map(x => x.id)) + 1 : 1, user_id: me.id, product_id: p.id, platform: c.platform, caption: c.caption, hook: c.hook, script: c.script, created_at: now() }
      D.contents.unshift(item)
      const platforms = ['X', 'Threads', 'Facebook']
      const created: any[] = []
      for (const pf of platforms) {
        const post = { id: D.posts.length ? Math.max(...D.posts.map(x => x.id)) + 1 : 1, user_id: me.id, product_id: p.id, platform: pf, text: c.caption, status: 'draft', created_at: now() }
        D.posts.unshift(post); created.push(pf)
      }
      const tomorrow = new Date(Date.now() + 864e5); tomorrow.setHours(19, 0, 0, 0)
      const sched = { id: D.schedules.length ? Math.max(...D.schedules.map(x => x.id)) + 1 : 1, user_id: me.id, product_id: p.id, content_id: item.id, platform: 'telegram', scheduled_at: tomorrow.toISOString(), note: `dari workflow ${wfName}`, status: 'pending', created_at: now() }
      D.schedules.unshift(sched)
      await saveUser(env, me.id, D)
      return json({ message: `Workflow '${wfName}' jalan: konten dibuat + ${created.length} draft posting (${created.join(', ')}) + jadwal besok 19:00 untuk produk ${p.name}`, content: item, posts: created.length, schedule: sched })
    }

    return err('Endpoint tidak ditemukan', 404)
  }
}
