/* ===== YAREAH GESTÃO — adaptador Supabase (login no servidor + banco com tempo real) ===== */
(() => {
  const SB_URL = '__SB_URL__', SB_KEY = '__SB_KEY__', ADMIN = 'luigihurtado0204@gmail.com';
  const sb = window.supabase.createClient(SB_URL, SB_KEY, { auth: { persistSession: true, autoRefreshToken: true } });
  let session = null, readyRes; const ready = new Promise(r => readyRes = r);
  const fire = () => window.dispatchEvent(new Event('yauth'));
  const email = u => { u = String(u || '').trim().toLowerCase(); if (u === 'yareah2026') return ADMIN; return u.includes('@') ? u : u + '@yareah.com.br'; };
  async function registra() { try { const u = session.user; await sb.from('docs').upsert({ col: 'usuarios', id: u.id, data: { email: u.email, nome: u.email.split('@')[0], ultimo: Date.now() } }); } catch (e) { } }
  sb.auth.getSession().then(({ data }) => { session = data.session; if (session) { readyRes(); registra(); } fire(); });
  sb.auth.onAuthStateChange((ev, s) => { const had = !!session; session = s; if (s) readyRes(); if (had !== !!s) fire(); });
  const err = e => ({ code: /JWT|auth/i.test(e.message || '') ? 'revoked' : 'invalid_argument', message: e.message || String(e) });

  /* ---- banco: coleções em memória, alimentadas por consulta inicial + tempo real ---- */
  const cols = {}; // col -> {map, subs:Set, loaded, opts}
  let channel = null;
  const snapOf = (c, list) => { const docs = list.map(([id, d]) => ({ id, exists: true, data: () => d, metadata: { fromCache: false, hasPendingWrites: false } })); return { docs, size: docs.length, empty: !docs.length, docChanges: () => [], metadata: { fromCache: false, hasPendingWrites: false } }; };
  function emit(c) { const C = cols[c]; if (!C || !C.loaded) return; for (const s of C.subs) { let list = [...C.map.entries()]; if (s.order) { const [f, dir] = s.order; list.sort((a, b) => ((a[1][f] ?? 0) < (b[1][f] ?? 0) ? -1 : 1) * (dir === 'desc' ? -1 : 1)); } if (s.limit) list = list.slice(0, s.limit); try { s.next(snapOf(c, list)); } catch (e) { console.error(e); } } }
  function ensureChannel() {
    if (channel) return; channel = sb.channel('docs-all').on('postgres_changes', { event: '*', schema: 'public', table: 'docs' }, p => {
      const row = p.eventType === 'DELETE' ? p.old : p.new; const C = cols[row.col]; if (!C) return;
      if (p.eventType === 'DELETE') C.map.delete(row.id); else C.map.set(row.id, row.data); emit(row.col);
    }).subscribe();
  }
  async function load(c, opts) {
    const C = cols[c]; const all = []; let from = 0; const page = 1000;
    for (;;) { let q = sb.from('docs').select('id,data').eq('col', c); if (opts && opts.order) q = q.order('data->' + opts.order[0], { ascending: opts.order[1] !== 'desc' }); else q = q.order('id'); q = q.range(from, from + page - 1); const { data, error } = await q; if (error) throw error; all.push(...data); if (data.length < page || (opts && opts.limit && all.length >= opts.limit)) break; from += page; }
    for (const r of all) C.map.set(r.id, r.data); C.loaded = true;
  }
  function subscribe(c, s) {
    const C = cols[c] = cols[c] || { map: new Map(), subs: new Set(), loaded: false, loading: null };
    C.subs.add(s);
    ready.then(() => { ensureChannel(); if (!C.loading) C.loading = load(c, s.order ? { order: s.order, limit: s.limit } : null).catch(e => { C.loading = null; s.error && s.error(err(e)); throw e; }); return C.loading; }).then(() => emit(c)).catch(() => { });
    return () => C.subs.delete(s);
  }
  function docRef(c, id) {
    return { id, path: c + '/' + id,
      async set(data) { const C = cols[c]; if (C) { C.map.set(id, data); emit(c); } const { error } = await sb.from('docs').upsert({ col: c, id, data, updated_at: new Date().toISOString() }); if (error) throw err(error); },
      async update(p) { const C = cols[c]; const cur = (C && C.map.get(id)) || {}; return this.set({ ...cur, ...p }); },
      async delete() { const C = cols[c]; if (C) { C.map.delete(id); emit(c); } const { error } = await sb.from('docs').delete().eq('col', c).eq('id', id); if (error) throw err(error); },
      async get() { const { data } = await sb.from('docs').select('data').eq('col', c).eq('id', id).maybeSingle(); return { id, exists: !!data, data: () => data ? data.data : undefined, metadata: { fromCache: false } }; },
      onSnapshot(next, error) { return subscribe(c, { next: s => { const d = s.docs.find(x => x.id === id); next(d || { id, exists: false, data: () => undefined, metadata: { fromCache: false } }); }, error }); }
    };
  }
  function colRef(c, o = {}) { return { path: c, doc: id => docRef(c, id || (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2))), orderBy: (f, d) => colRef(c, { ...o, order: [f, d || 'asc'] }), limit: n => colRef(c, { ...o, limit: n }), where: () => colRef(c, o), onSnapshot: (next, error) => subscribe(c, { next, error, order: o.order, limit: o.limit }), async add(data) { const r = docRef(c, crypto.randomUUID()); await r.set(data); return r; } }; }
  const db = { collection: p => colRef(p), doc: p => { const s = p.split('/'); if (s[0] === 'data' && s[1] === 'users') return docRef('prefs', s[2]); return docRef(s.slice(0, -1).join('_'), s[s.length - 1]); } };

  /* ---- pessoas ---- */
  async function usuarios() { const { data } = await sb.from('docs').select('id,data').eq('col', 'usuarios'); return data || []; }
  const user = {
    id: async () => { await ready; return session.user.id; },
    me: async () => ({ id: session.user.id, name: session.user.email.split('@')[0] }),
    isOwner: async () => { await ready; return session.user.email === ADMIN; },
    canEdit: async () => true, can: async () => true,
    profiles: async ids => { const us = await usuarios(); const o = {}; ids.forEach(i => { const u = us.find(x => x.id === i); o[i] = { id: i, name: u ? u.data.nome : '' }; }); return o; },
    search: async q => { q = String(q || '').toLowerCase(); return (await usuarios()).filter(u => (u.data.email || '').includes(q)).map(u => ({ id: u.id, name: u.data.nome + ' (' + u.data.email + ')' })); }
  };

  window.YAUTH = {
    sb, ready, ok: () => !!session, email: () => session && session.user.email,
    async signIn(u, p) { const { data, error } = await sb.auth.signInWithPassword({ email: email(u), password: p }); if (error) throw Object.assign(new Error(/invalid/i.test(error.message) ? 'Usuário ou senha incorretos.' : error.message), { user: 1 }); session = data.session; readyRes(); await registra(); },
    async signOut() { await sb.auth.signOut(); session = null; },
    async updatePassword(p) { const { error } = await sb.auth.updateUser({ password: p }); if (error) throw Object.assign(new Error(error.message), { user: 1 }); }
  };
  window.claude = { use: async n => n === 'db' ? (await ready, db) : n === 'user' ? (await ready, user) : null };
})();
