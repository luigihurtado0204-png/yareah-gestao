/* ===== YAREAH GESTÃO — camada de regras de negócio (sem DOM) ===== */
const Y = (() => {
  const COLS = ['clientes','fornecedores','materiais','produtos','fichas','orcamentos','pedidos','mov','ops','compras','fin','audit','cfg','rolos','faccoes','os','vendedores'];
  const S = {}; COLS.forEach(c => S[c] = new Map());
  const ctx = { db: null, me: { id: null, perfil: 'Proprietário', owner: true }, demo: false, onChange: null };
  const DEF = {
    empresa: 'YAREAH Confecção de Roupas e Estamparia', cnpj: '', regime: 'Simples Nacional', tz: 'America/Sao_Paulo',
    margemMin: 25, custoMin: 0.45, cifMin: 0.30, impostos: 6, comissao: 3, taxaCartao: 0,
    metaDia: 300, capMin: 4800, sabado: false, rateio: 'minutos', cifPeca: 2.5, baseComissao: 'recebido', centros: 'Produção,Corte,Costura,Acabamento,Administrativo,Comercial,Logística', alcadaCompra: 5000, prazoPagto: 30, limDesp: 8, limRej: 5,
    contas: [{ nome: 'Caixa', saldo: 0 }, { nome: 'Banco principal', saldo: 0 }],
    tamanhos: 'PP,P,M,G,GG,XG', setores: 'Corte,Costura,Personalização,Acabamento,Qualidade'
  };
  const PERFIS = {
    'Proprietário': { m: '*', custos: 1, aprova: 1 },
    'Administrador': { m: '*', custos: 1, aprova: 1 },
    'Gerente industrial': { m: ['dashboard','tv','agenda','cadastros','produtos','pcp','ops','faccoes','custos','estoque','compras','progresso'], custos: 1, aprova: 1 },
    'Financeiro': { m: ['dashboard','financeiro','custos','faccoes','compras','pedidos','cadastros','auditoria'], custos: 1 },
    'Vendedor': { m: ['agenda','orcamentos','pedidos','cadastros','produtos'], custos: 0 },
    'Comprador': { m: ['compras','estoque','faccoes','cadastros'], custos: 1 },
    'PCP': { m: ['tv','agenda','pcp','ops','faccoes','pedidos','estoque','produtos'], custos: 0 },
    'Operador': { m: ['tv','agenda','ops'], custos: 0 },
    'Qualidade': { m: ['tv','agenda','ops'], custos: 0 },
    'Expedição': { m: ['agenda','pedidos','estoque'], custos: 0 }
  };
  const CATS = {
    'Vendas': 'rec', 'Serviços de confecção': 'rec', 'Outras receitas': 'rec',
    'Impostos sobre vendas': 'ded',
    'Matéria-prima': 'cpv', 'Mão de obra direta': 'cpv', 'Terceirização/Facção': 'cpv', 'Estamparia/Bordado': 'cpv',
    'Aluguel': 'cif', 'Energia': 'cif', 'Água': 'cif', 'Manutenção': 'cif',
    'Salários administrativos': 'adm', 'Encargos': 'adm', 'Pró-labore': 'adm', 'Despesas administrativas': 'adm', 'Internet/Telefone': 'adm',
    'Despesas comerciais': 'com', 'Fretes': 'com', 'Marketing': 'com',
    'Aporte de capital': 'socio', 'Distribuição de lucros': 'socio', 'Retirada de sócio': 'socio', 'Empréstimos': 'socio', 'Juros e multas': 'adm'
  };
  const OP_FLUXO = ['Planejada','Liberada','Corte','Costura','Personalização','Acabamento','Qualidade','Concluída'];
  const PED_ST = ['Aguardando aprovação','Aguardando pagamento','Aprovado','Aguardando matéria-prima','Em planejamento','Em corte','Em costura','Em personalização','Em acabamento','Em revisão','Aguardando expedição','Parcialmente enviado','Enviado','Entregue','Cancelado'];

  const cfg = () => { const g = S.cfg.get('geral') || {}; const c = { ...DEF, ...g }; ['cifPeca','margemMin','custoMin','cifMin','impostos','comissao','taxaCartao','metaDia','capMin','alcadaCompra','prazoPagto','limDesp','limRej'].forEach(k => c[k] = +c[k] || 0); return c; };
  const r2 = n => Math.round((+n || 0) * 100 + Number.EPSILON * 100) / 100;
  const r3 = n => Math.round((+n || 0) * 1000) / 1000;
  const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: cfg().tz }).format(new Date());
  const addDays = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const all = c => [...S[c].values()];
  const get = (c, id) => S[c].get(id);
  const tl = msg => ({ t: Date.now(), u: ctx.me.id || '', msg });
  const perm = () => PERFIS[ctx.me.perfil] || PERFIS.Operador;
  const pode = mod => { const m = perm().m; return m === '*' || m.includes(mod); };
  const podeAprovar = () => !!perm().aprova;
  const verCustos = () => !!perm().custos;
  const err = m => { const e = new Error(m); e.user = true; throw e; };
  let stCache = null;
  const bump = () => { stCache = null; ctx.onChange && ctx.onChange(); };

  /* ---------- persistência ---------- */
  function diff(a, b) {
    const out = {}; const skip = ['upd','updBy','cri','criBy','timeline','apont','baixas','envios','recebimentos'];
    const keys = new Set([...Object.keys(a || {}), ...Object.keys(b || {})]);
    for (const k of keys) { if (skip.includes(k) || k === 'id') continue; const x = JSON.stringify(a ? a[k] : undefined), y = JSON.stringify(b ? b[k] : undefined); if (x !== y) out[k] = [String(x ?? '—').slice(0, 140), String(y ?? '—').slice(0, 140)]; }
    return out;
  }
  async function audit(acao, col, ref, before, after, motivo) {
    const id = 'a' + uid(); const body = { t: Date.now(), u: ctx.me.id || '', acao, col, ref, mud: diff(before, after), motivo: motivo || '' };
    if (ctx.demo) body.demo = true;
    S.audit.set(id, { id, ...body });
    if (ctx.db) await ctx.db.collection('audit').doc(id).set(body);
  }
  async function save(col, id, data, acao, motivo) {
    id = id || uid(); const before = S[col].get(id);
    const body = JSON.parse(JSON.stringify(data)); delete body.id;
    body.upd = Date.now(); body.updBy = ctx.me.id || '';
    if (!before) { body.cri = Date.now(); body.criBy = ctx.me.id || ''; } else { body.cri = before.cri; body.criBy = before.criBy; }
    if (ctx.demo) body.demo = true;
    S[col].set(id, { id, ...body });
    if (ctx.db) await ctx.db.collection(col).doc(id).set(body);
    await audit(acao || (before ? 'Edição' : 'Criação'), col, id, before, body, motivo);
    bump(); return id;
  }
  async function patch(col, id, p, acao, motivo) { const cur = get(col, id); if (!cur) err('Registro não encontrado'); return save(col, id, { ...cur, ...p }, acao, motivo); }
  async function mov(id, o) { // lançamento idempotente: o mesmo id nunca é gravado duas vezes
    if (S.mov.has(id)) return false;
    const body = { tipo: '', fis: 0, res: 0, ...o, t: Date.now(), u: ctx.me.id || '', dia: today() };
    body.fis = r3(body.fis); body.res = r3(body.res);
    if (ctx.demo) body.demo = true;
    S.mov.set(id, { id, ...body }); stCache = null;
    if (ctx.db) await ctx.db.collection('mov').doc(id).set(body);
    return true;
  }
  function nextNum(col, pre) {
    const y = today().slice(0, 4); let mx = 0;
    for (const d of S[col].values()) { const m = String(d.num || d.cod || '').match(new RegExp('^' + pre + '-' + y + '-(\\d+)$')); if (m) mx = Math.max(mx, +m[1]); }
    return `${pre}-${y}-${String(mx + 1).padStart(4, '0')}`;
  }

  /* ---------- validações ---------- */
  function cpfOk(v) { const s = String(v).replace(/\D/g, ''); if (s.length !== 11 || /^(\d)\1+$/.test(s)) return false; let t = 0; for (let i = 0; i < 9; i++) t += +s[i] * (10 - i); let d = (t * 10) % 11 % 10; if (d !== +s[9]) return false; t = 0; for (let i = 0; i < 10; i++) t += +s[i] * (11 - i); d = (t * 10) % 11 % 10; return d === +s[10]; }
  function cnpjDv(b) { const w = b.length === 12 ? [5,4,3,2,9,8,7,6,5,4,3,2] : [6,5,4,3,2,9,8,7,6,5,4,3,2]; const t = b.split('').reduce((a, c, i) => a + +c * w[i], 0) % 11; return t < 2 ? 0 : 11 - t; }
  function cnpjOk(v) { const s = String(v).replace(/\D/g, ''); if (s.length !== 14 || /^(\d)\1+$/.test(s)) return false; const d1 = cnpjDv(s.slice(0, 12)); const d2 = cnpjDv(s.slice(0, 12) + d1); return s.endsWith('' + d1 + d2); }
  const docOk = v => { const s = String(v || '').replace(/\D/g, ''); if (!s) return true; return s.length === 11 ? cpfOk(s) : s.length === 14 ? cnpjOk(s) : false; };
  function dupDoc(col, doc, id) { const s = String(doc || '').replace(/\D/g, ''); if (!s) return null; return all(col).find(x => x.id !== id && String(x.doc || '').replace(/\D/g, '') === s) || null; }

  /* ---------- estoque ---------- */
  const matKey = id => 'M:' + id;
  const prodKey = (p, cell) => 'P:' + p + '|' + cell;
  const segKey = p => 'Q2:' + p;
  function estoque() {
    if (stCache) return stCache; const m = new Map();
    for (const v of S.mov.values()) { let e = m.get(v.item); if (!e) { e = { fis: 0, res: 0, valIn: 0, qIn: 0 }; m.set(v.item, e); } e.fis += +v.fis || 0; e.res += +v.res || 0; if ((+v.fis || 0) > 0 && v.custo != null) { e.valIn += v.fis * v.custo; e.qIn += +v.fis; } }
    for (const e of m.values()) { e.fis = r3(e.fis); e.res = r3(e.res); e.disp = r3(e.fis - e.res); e.cm = e.qIn ? e.valIn / e.qIn : 0; }
    return stCache = m;
  }
  const st = k => estoque().get(k) || { fis: 0, res: 0, disp: 0, cm: 0 };
  function valorEstoque() {
    let mat = 0, acab = 0;
    for (const m of all('materiais')) mat += Math.max(0, st(matKey(m.id)).fis) * (+m.custo || 0);
    for (const [k, e] of estoque()) if (k.startsWith('P:') || k.startsWith('Q2:')) acab += Math.max(0, e.fis) * e.cm;
    return { mat: r2(mat), acab: r2(acab), total: r2(mat + acab) };
  }
  async function ajusteEstoque(item, qtd, just, tipo) {
    qtd = r3(qtd); if (!qtd) err('Informe uma quantidade diferente de zero');
    if (!just || just.trim().length < 5) err('Justificativa obrigatória (mínimo 5 caracteres)');
    const s = st(item); if (s.fis + qtd < 0 && !podeAprovar()) err('Estoque ficaria negativo. Somente Proprietário/Administrador pode autorizar.');
    const m = item.startsWith('M:') ? get('materiais', item.slice(2)) : null;
    await mov('aj-' + uid(), { item, fis: qtd, tipo: tipo || 'Ajuste', just, custo: qtd > 0 && m ? +m.custo || 0 : undefined });
    await audit(tipo || 'Ajuste de estoque', 'mov', item, { saldo: s.fis }, { saldo: r3(s.fis + qtd) }, just); bump();
  }
  async function entradaManual(matId, qtd, custo, doc) {
    qtd = r3(qtd); if (qtd <= 0) err('Quantidade deve ser positiva'); const m = get('materiais', matId); if (!m) err('Material não encontrado');
    await atualizaCustoMedio(m, qtd, +custo || +m.custo || 0);
    await mov('ent-' + uid(), { item: matKey(matId), fis: qtd, tipo: 'Entrada manual', custo: +custo || +m.custo || 0, just: doc || '' }); bump();
  }
  async function atualizaCustoMedio(m, q, preco) {
    const f = Math.max(0, st(matKey(m.id)).fis); const novo = f + q > 0 ? (f * (+m.custo || 0) + q * preco) / (f + q) : preco;
    if (Math.abs(novo - (+m.custo || 0)) > 0.0001) await save('materiais', m.id, { ...m, custo: r3(novo), custoHist: [...(m.custoHist || []).slice(-19), { d: today(), v: r3(preco) }] }, 'Custo médio atualizado');
  }

  /* ---------- ficha técnica e custos ---------- */
  function fichaAprovada(p) { return p && p.fichaV ? get('fichas', p.id + '-v' + p.fichaV) : null; }
  function custoFicha(f) {
    const c = cfg(); let mat = 0, min = 0; const linhas = [];
    for (const b of (f && f.bom) || []) { const m = get('materiais', b.mat); const q = (+b.cons || 0) * (1 + (+b.perda || 0) / 100); const v = q * (+(m && m.custo) || 0); mat += v; linhas.push({ ...b, q: r3(q), v: r2(v), nome: m ? m.nome : '(material removido)', un: m ? m.un : '' }); }
    for (const o of (f && f.ops) || []) min += +o.min || 0;
    const mo = min * c.custoMin, cif = c.rateio === 'pecas' ? c.cifPeca : min * c.cifMin, terc = +(f && f.terc) || 0;
    return { mat: r2(mat), mo: r2(mo), cif: r2(cif), terc: r2(terc), min: r2(min), total: r2(mat + mo + cif + terc), linhas };
  }
  const custoProd = p => custoFicha(fichaAprovada(p) || (p && p.ficha));
  function precoSugerido(custo, pcts, margem) { const d = 1 - (pcts + margem) / 100; return d > 0 ? r2(custo / d) : null; }
  async function aprovarFicha(pid) {
    const p = get('produtos', pid); if (!p) err('Produto não encontrado');
    if (!podeAprovar()) err('Aprovação de ficha técnica exige perfil com alçada de aprovação');
    const f = p.ficha || {}; if (!(f.bom || []).length) err('A ficha precisa ter ao menos um material na lista (BOM)');
    if (!(f.ops || []).length) err('A ficha precisa ter ao menos uma operação com tempo padrão');
    const v = (p.fichaV || 0) + 1; const custo = custoFicha(f);
    await save('fichas', pid + '-v' + v, { prod: pid, versao: v, bom: f.bom, ops: f.ops, terc: f.terc || 0, medidas: f.medidas || '', instr: f.instr || '', qualidade: f.qualidade || '', custo, aprovadaEm: today(), aprovadaPor: ctx.me.id || '' }, 'Ficha técnica aprovada');
    await save('produtos', pid, { ...p, fichaV: v, ficha: { ...f, status: 'aprovada', versao: v }, custo: custo.total }, 'Ficha v' + v + ' vinculada');
    return v;
  }

  /* ---------- vendas ---------- */
  const qtdGrade = g => Object.values(g || {}).reduce((a, b) => a + (+b || 0), 0);
  function calcVenda(o) {
    const c = cfg(); let bruto = 0, custo = 0, qtd = 0; const abaixoPreco = [], semFicha = [];
    for (const it of o.itens || []) {
      const q = qtdGrade(it.grade); const p = get('produtos', it.prod); qtd += q;
      bruto += q * ((+it.preco || 0) + (+it.pers || 0));
      custo += q * (custoProd(p).total + (+it.persCusto || 0));
      if (p && (+it.preco || 0) < (+p.precoMin || 0)) abaixoPreco.push(p.nome);
      if (p && !p.fichaV) semFicha.push(p.nome);
    }
    const desc = bruto * (+o.desc || 0) / 100; const liq = bruto - desc; const frete = +o.frete || 0;
    const despVar = liq * (c.impostos + c.comissao + c.taxaCartao) / 100;
    const mc = liq - custo - despVar;
    return { qtd, bruto: r2(bruto), desc: r2(desc), liq: r2(liq), frete: r2(frete), total: r2(liq + frete), custo: r2(custo), despVar: r2(despVar), mc: r2(mc), mcPct: liq ? r2(mc / liq * 100) : 0, abaixoMin: liq > 0 && mc / liq * 100 < c.margemMin, abaixoCusto: liq < custo, abaixoPreco, semFicha };
  }
  function parseCond(s) { s = String(s || '').toLowerCase(); if (!s || s.includes('vista')) return [0]; const d = s.match(/\d+/g); return d ? d.map(Number) : [0]; }
  async function orcParaPedido(oid) {
    const o = get('orcamentos', oid); if (!o) err('Orçamento não encontrado');
    if (o.pedido && get('pedidos', o.pedido)) return o.pedido;
    if (!['Aprovado'].includes(o.status)) err('Marque o orçamento como aprovado pelo cliente antes de gerar o pedido');
    const pid = 'ped-' + oid; const v = calcVenda(o);
    await save('pedidos', pid, { num: nextNum('pedidos', 'PV'), cli: o.cli, orc: oid, orcNum: o.num, vend: o.vend || '', itens: o.itens, desc: +o.desc || 0, frete: +o.frete || 0, cond: o.cond || '', entradaPct: +o.entradaPct || 0, entrega: addDays(today(), +o.prazo || 30), prior: 'Normal', status: 'Aguardando aprovação', obs: o.obs || '', valor: v.total, enviado: {}, envios: [], timeline: [tl('Pedido gerado a partir do orçamento ' + o.num)] }, 'Pedido gerado');
    await patch('orcamentos', oid, { status: 'Pedido gerado', pedido: pid }, 'Orçamento convertido em pedido');
    return pid;
  }
  async function pedPatch(pid, p, msg) { const cur = get('pedidos', pid); await save('pedidos', pid, { ...cur, ...p, timeline: [...(cur.timeline || []), tl(msg)] }, msg); }
  async function aprovarPedido(pid) {
    const p = get('pedidos', pid); if (!p) err('Pedido não encontrado');
    if (!['Aguardando aprovação','Aguardando pagamento'].includes(p.status)) err('Este pedido não está aguardando aprovação');
    if (!(p.itens || []).length || !calcVenda(p).qtd) err('Pedido sem itens');
    const v = calcVenda(p);
    if (v.abaixoPreco.length && !podeAprovar()) err('Preço abaixo do mínimo autorizado em: ' + v.abaixoPreco.join(', ') + '. Requer aprovação de Proprietário/Administrador.');
    const ent = r2(v.total * (+p.entradaPct || 0) / 100); const rest = r2(v.total - ent); const dias = parseCond(p.cond); const base = today();
    if (ent > 0) await save('fin', 'rec-' + pid + '-e', { tipo: 'receber', cat: 'Vendas', desc: 'Entrada/sinal ' + p.num, valor: ent, venc: base, comp: base, ref: pid, cli: p.cli, status: 'aberto', baixas: [] }, 'Título a receber gerado');
    if (rest > 0) { let acc = 0; for (let i = 0; i < dias.length; i++) { const val = i === dias.length - 1 ? r2(rest - acc) : r2(rest / dias.length); acc = r2(acc + val); await save('fin', 'rec-' + pid + '-' + (i + 1), { tipo: 'receber', cat: 'Vendas', desc: `${p.num} parcela ${i + 1}/${dias.length}`, valor: val, venc: addDays(base, dias[i]), comp: base, ref: pid, cli: p.cli, status: 'aberto', baixas: [] }, 'Título a receber gerado'); } }
    await pedPatch(pid, { status: 'Aprovado', aprovadoEm: base, valor: v.total, custoPrev: v.custo, mcPrev: v.mcPct }, `Pedido aprovado: ${dias.length + (ent > 0 ? 1 : 0)} título(s) a receber gerado(s)`);
  }

  /* ---------- MRP / PCP ---------- */
  function necessidades(itens) {
    const need = new Map();
    for (const it of itens || []) { const p = get('produtos', it.prod); const f = fichaAprovada(p) || (p && p.ficha); const q = qtdGrade(it.grade); for (const b of (f && f.bom) || []) need.set(b.mat, (need.get(b.mat) || 0) + q * (+b.cons || 0) * (1 + (+b.perda || 0) / 100)); }
    return need;
  }
  function pendenteCompra(mat) { let t = 0; for (const c of all('compras')) { if (['Cancelada','Recebida'].includes(c.status)) continue; for (const i of c.itens || []) if (i.mat === mat) t += Math.max(0, (+i.qtd || 0) - (+i.rec || 0)); } return r3(t); }
  function mrp(itens, opsJaReservando) {
    const rows = [];
    for (const [mat, q] of necessidades(itens)) {
      const m = get('materiais', mat) || {}; const s = st(matKey(mat)); const res = opsJaReservando ? opsJaReservando(mat) : 0;
      const falta = Math.max(0, q - res - s.disp); const ec = pendenteCompra(mat);
      rows.push({ mat, nome: m.nome || '?', un: m.un || '', forn: m.forn || '', need: r3(q), jaRes: r3(res), fis: s.fis, res: s.res, disp: s.disp, emCompra: ec, falta: r3(falta), comprar: r3(Math.max(0, falta - ec)), custo: +m.custo || 0 });
    }
    return rows.sort((a, b) => b.falta - a.falta);
  }
  const opsDoPedido = pid => all('ops').filter(o => o.ped === pid && o.status !== 'Cancelada');
  function reservado(opId, mat) { let t = 0; for (const v of S.mov.values()) if (v.op === opId && v.item === matKey(mat)) t += +v.res || 0; return r3(t); }
  const needOP = (op, b) => r3(op.qtd * (+b.cons || 0) * (1 + (+b.perda || 0) / 100));
  function mrpPedido(pid) { const p = get('pedidos', pid); const ops = opsDoPedido(pid); return mrp(p.itens, mat => ops.reduce((a, o) => a + reservado(o.id, mat), 0)); }
  function opFaltas(op) { return ((op.ficha && op.ficha.bom) || []).map(b => ({ mat: b.mat, need: needOP(op, b), res: reservado(op.id, b.mat) })).filter(x => x.res + 0.0005 < x.need); }
  async function reservarOP(opId) {
    const op = get('ops', opId); if (!op || ['Concluída','Cancelada'].includes(op.status)) return;
    if (OP_FLUXO.indexOf(op.status) >= OP_FLUXO.indexOf('Corte')) return;
    for (const b of op.ficha.bom || []) { const falta = r3(needOP(op, b) - reservado(opId, b.mat)); if (falta <= 0) continue; const q = r3(Math.min(falta, st(matKey(b.mat)).disp)); if (q > 0) await mov('res-' + opId + '-' + b.mat + '-' + uid(), { item: matKey(b.mat), res: q, op: opId, ref: op.ped, tipo: 'Reserva para OP ' + op.num }); }
    const falt = opFaltas(op); const novo = falt.length ? 'Aguardando matéria-prima' : (op.status === 'Aguardando matéria-prima' ? 'Planejada' : op.status);
    if (novo !== op.status) await patch('ops', opId, { status: novo, hist: [...(op.hist || []), tl(novo === 'Planejada' ? 'Materiais totalmente reservados' : 'Reserva parcial: faltam materiais')] }, 'Status da OP: ' + novo);
    bump();
  }
  async function planejarPedido(pid, excecao) {
    const p = get('pedidos', pid); if (!p) err('Pedido não encontrado');
    if (!['Aprovado','Aguardando matéria-prima','Em planejamento'].includes(p.status)) err('Só é possível planejar pedidos aprovados');
    const c = cfg(); let criadas = 0;
    for (let i = 0; i < (p.itens || []).length; i++) {
      const it = p.itens[i]; const opId = 'op-' + pid + '-' + i; if (S.ops.has(opId)) continue;
      const prod = get('produtos', it.prod); let f = fichaAprovada(prod);
      if (!f) { if (!excecao || !podeAprovar()) err(`"${prod ? prod.nome : 'Produto'}" não tem ficha técnica aprovada. Aprove a ficha ou libere por exceção (Proprietário/Administrador, com justificativa).`); f = { versao: 0, ...(prod.ficha || {}), excecao }; }
      const qtd = qtdGrade(it.grade); if (!qtd) continue;
      const custo = custoFicha(f);
      await save('ops', opId, { num: nextNum('ops', 'OP'), ped: pid, pedNum: p.num, cli: p.cli, prod: it.prod, item: i, grade: it.grade, qtd, ficha: { versao: f.versao, bom: f.bom || [], ops: f.ops || [], terc: f.terc || 0, excecao: f.excecao || '' }, custoPrevUnit: custo.total, custoPrev: r2(custo.total * qtd + (+it.persCusto || 0) * qtd), pers: !!(+it.pers || +it.persCusto), prior: p.prior || 'Normal', prevista: addDays(p.entrega || today(), -3), status: 'Planejada', apont: [], hist: [tl('OP criada a partir do pedido ' + p.num + ' — ficha v' + f.versao)] }, 'OP criada', excecao || '');
      criadas++;
      await reservarOP(opId);
    }
    await syncPedido(pid, `Planejamento: ${criadas} OP(s) criada(s), materiais reservados conforme disponibilidade`);
    void c; return criadas;
  }
  async function gerarCompras(pid) {
    const rows = mrpPedido(pid).filter(r => r.comprar > 0); if (!rows.length) err('Não há necessidade de compra: estoque e compras em aberto cobrem o pedido');
    const by = {}; rows.forEach(r => (by[r.forn || 'sem'] = by[r.forn || 'sem'] || []).push(r)); const ids = [];
    for (const f in by) {
      const id = 'cp-' + pid + '-' + f + '-' + today().replace(/-/g, ''); if (S.compras.has(id)) { ids.push(id); continue; }
      const fo = get('fornecedores', f);
      await save('compras', id, { num: nextNum('compras', 'PC'), forn: f === 'sem' ? '' : f, origem: pid, itens: by[f].map(r => ({ mat: r.mat, qtd: r.comprar, preco: r.custo, rec: 0 })), status: 'Solicitada', prev: addDays(today(), +(fo && fo.prazo) || 7), recebimentos: [], obs: 'Sugestão automática do MRP' }, 'Solicitação de compra (MRP)');
      ids.push(id);
    }
    return ids;
  }
  const ST_MAP = { 'Aguardando matéria-prima': 'Aguardando matéria-prima', 'Planejada': 'Em planejamento', 'Liberada': 'Em planejamento', 'Corte': 'Em corte', 'Costura': 'Em costura', 'Personalização': 'Em personalização', 'Acabamento': 'Em acabamento', 'Qualidade': 'Em revisão', 'Concluída': 'Aguardando expedição' };
  const ORD = ['Aguardando matéria-prima','Planejada','Liberada','Corte','Costura','Personalização','Acabamento','Qualidade','Concluída'];
  async function syncPedido(pid, msg) {
    const p = get('pedidos', pid); if (!p || ['Parcialmente enviado','Enviado','Entregue','Cancelado'].includes(p.status)) { if (msg && p) await pedPatch(pid, {}, msg); return; }
    const ops = opsDoPedido(pid); let novo = p.status;
    if (ops.length) { const min = ops.map(o => ORD.indexOf(o.status)).reduce((a, b) => Math.min(a, b), 99); novo = ST_MAP[ORD[min]] || p.status; }
    if (novo !== p.status || msg) await pedPatch(pid, { status: novo }, msg || 'Status: ' + novo);
  }
  async function opHist(opId, p, msg) { const op = get('ops', opId); await save('ops', opId, { ...op, ...p, hist: [...(op.hist || []), tl(msg)] }, msg); }
  async function liberarOP(opId, just) {
    const op = get('ops', opId); if (!['Planejada','Aguardando matéria-prima'].includes(op.status)) err('A OP não está planejada');
    await reservarOP(opId); const f = opFaltas(get('ops', opId));
    if (f.length && !(just && podeAprovar())) err('Há materiais sem reserva completa. Compre/receba os materiais ou libere por exceção (Proprietário/Administrador, com justificativa).');
    await opHist(opId, { status: 'Liberada', liberadaEm: today() }, f.length ? 'OP liberada por exceção: ' + just : 'OP liberada para o corte');
    await syncPedido(op.ped);
  }
  async function registrarCorte(opId, d) {
    const op = get('ops', opId); if (op.status !== 'Liberada') err('O corte só pode ser registrado em OP liberada');
    validaRolos(op, d);
    const linhas = []; let prevV = 0, realV = 0;
    for (const b of op.ficha.bom || []) {
      const real = r3(d.consumos[b.mat]); if (!(real >= 0)) err('Informe o consumo real de todos os materiais');
      const res = reservado(opId, b.mat); const livre = st(matKey(b.mat)).disp;
      if (real > res + livre + 0.0005 && !(d.just && podeAprovar())) err('Consumo maior que o estoque disponível de ' + ((get('materiais', b.mat) || {}).nome || b.mat) + '. Exige justificativa e autorização.');
      const m = get('materiais', b.mat) || {}; const prev = needOP(op, b);
      await mov('cons-' + opId + '-' + b.mat, { item: matKey(b.mat), fis: -real, res: -res, op: opId, ref: op.ped, tipo: 'Consumo no corte — OP ' + op.num, custo: +m.custo || 0, just: d.just || '' });
      prevV += prev * (+m.custo || 0); realV += real * (+m.custo || 0);
      linhas.push({ mat: b.mat, prev, real, dif: r3(real - prev), pct: prev ? r2((real - prev) / prev * 100) : 0, custoUn: +m.custo || 0 });
    }
    const rolosUsados = await consumirRolos(op, d, linhas);
    const corte = { rolos: rolosUsados, dia: today(), resp: d.resp || '', folhas: +d.folhas || 0, cortadas: +d.cortadas || op.qtd, lote: d.lote || '', min: +d.min || 0, linhas, custoMat: r2(realV), desvioPct: prevV ? r2((realV - prevV) / prevV * 100) : 0 };
    await opHist(opId, { status: 'Costura', corte }, `Corte registrado: ${corte.cortadas} peças, desvio de consumo ${corte.desvioPct}%`);
    await syncPedido(op.ped);
  }
  async function apontar(opId, a) {
    const op = get('ops', opId); if (!['Costura','Personalização','Acabamento'].includes(op.status)) err('Apontamentos são feitos nas etapas de costura, personalização e acabamento');
    const qtd = +a.qtd || 0, min = +a.min || 0; if (qtd <= 0) err('Informe a quantidade produzida');
    const feito = (op.apont || []).filter(x => x.etapa === op.status).reduce((s, x) => s + x.qtd, 0);
    if (feito + qtd > (op.corte ? op.corte.cortadas : op.qtd)) err('Quantidade apontada maior que o saldo da etapa');
    const padrao = (op.ficha.ops || []).filter(o => (o.setor || 'Costura') === op.status).reduce((s, o) => s + (+o.min || 0), 0);
    const ap = { t: Date.now(), dia: today(), etapa: op.status, lote: a.lote || '', oper: a.oper || '', maq: a.maq || '', turno: a.turno || '', qtd, def: +a.def || 0, min, ef: min ? r2(qtd * padrao / min * 100) : null, u: ctx.me.id || '' };
    await save('ops', opId, { ...op, apont: [...(op.apont || []), ap] }, `Apontamento ${op.status}: ${qtd} pç`);
  }
  async function avancarOP(opId) {
    const op = get('ops', opId); const seq = ['Costura', op.pers ? 'Personalização' : null, 'Acabamento', 'Qualidade'].filter(Boolean);
    const i = seq.indexOf(op.status); if (i < 0 || i === seq.length - 1) err('Esta etapa não avança por aqui');
    if (osAbertas(opId, op.status).length) err('Há ordem de serviço de facção/terceiro em aberto nesta etapa. Registre o retorno antes de transferir.');
    await opHist(opId, { status: seq[i + 1] }, `Lote transferido: ${op.status} → ${seq[i + 1]}`); await syncPedido(op.ped);
  }
  function custoRealOP(op, aprov) {
    const c = cfg(); const mat = op.corte ? op.corte.custoMat : 0; const minPad = (op.ficha.ops || []).reduce((s, o) => s + (+o.min || 0), 0);
    const prod = op.corte ? op.corte.cortadas : op.qtd; const oss = all('os').filter(x => x.op === op.id && x.status !== 'Cancelada');
    let minFora = 0; for (const x of oss) { const q = (x.rets || []).reduce((s, r) => s + (+r.ok || 0) + (+r.def || 0), 0) || x.qtd; minFora += (op.ficha.ops || []).filter(o => (o.setor || 'Costura') === x.etapa).reduce((s, o) => s + (+o.min || 0), 0) * q; }
    const minInt = Math.max(0, minPad * prod - minFora); const mo = minInt * c.custoMin, cif = c.rateio === 'pecas' ? c.cifPeca * prod : minInt * c.cifMin;
    const terc = oss.length ? oss.reduce((s, x) => s + valorOS(x), 0) : (+op.ficha.terc || 0) * prod;
    const total = r2(mat + mo + cif + terc); return { mat, mo: r2(mo), cif: r2(cif), terc: r2(terc), total, unit: aprov ? r2(total / aprov) : 0 };
  }
  async function inspecionar(opId, d) {
    const op = get('ops', opId); if (op.status !== 'Qualidade') err('A OP não está em inspeção de qualidade');
    if (osAbertas(opId).length) err('Há ordem de serviço de facção/terceiro em aberto para esta OP');
    const aprovG = {}; let aprov = 0; for (const k in d.aprov) { const q = Math.max(0, Math.floor(+d.aprov[k] || 0)); if (q) { aprovG[k] = q; aprov += q; } }
    const rej = Math.max(0, Math.floor(+d.rej || 0)); const base = op.corte ? op.corte.cortadas : op.qtd;
    if (aprov + rej > base) err(`Aprovadas + rejeitadas (${aprov + rej}) excedem as peças produzidas (${base})`);
    if (rej && !d.defeito) err('Classifique o defeito das peças rejeitadas');
    const cr = custoRealOP(op, aprov);
    for (const k in aprovG) await mov('out-' + opId + '-' + k, { item: prodKey(op.prod, k), fis: aprovG[k], op: opId, ref: op.ped, tipo: 'Produção aprovada — OP ' + op.num, custo: cr.unit });
    if (rej && d.destino === 'Segunda qualidade') await mov('q2-' + opId, { item: segKey(op.prod), fis: rej, op: opId, ref: op.ped, tipo: 'Segunda qualidade — OP ' + op.num, custo: 0 });
    const qual = { dia: today(), resp: d.resp || '', aprov, aprovG, rej, defeito: d.defeito || '', grav: d.grav || '', setorOrig: d.setorOrig || '', destino: rej ? d.destino || 'Descarte' : '', obs: d.obs || '' };
    await opHist(opId, { status: 'Concluída', qual, custoReal: cr.total, custoRealUnit: cr.unit, concluidaEm: today() }, `Inspeção final: ${aprov} aprovadas, ${rej} rejeitadas. Entrada no estoque de acabados.`);
    await syncPedido(op.ped);
  }
  async function cancelarOP(opId, motivo) {
    const op = get('ops', opId); if (['Concluída','Cancelada'].includes(op.status)) return;
    for (const b of op.ficha.bom || []) { const r = reservado(opId, b.mat); if (r > 0) await mov('lib-' + opId + '-' + b.mat, { item: matKey(b.mat), res: -r, op: opId, ref: op.ped, tipo: 'Liberação de reserva — OP ' + op.num + ' cancelada' }); }
    await opHist(opId, { status: 'Cancelada', motivo }, 'OP cancelada: ' + motivo);
  }

  /* ---------- expedição ---------- */
  function saldoPedido(p) { const out = []; (p.itens || []).forEach((it, i) => { for (const k in it.grade || {}) { const q = +it.grade[k] || 0; const env = +(p.enviado || {})[i + '|' + k] || 0; out.push({ i, cell: k, prod: it.prod, q, env, saldo: q - env, est: st(prodKey(it.prod, k)).disp }); } }); return out; }
  async function expedir(pid, qtds, info) {
    const p = get('pedidos', pid); if (['Cancelado','Entregue','Aguardando aprovação'].includes(p.status)) err('Pedido não pode ser expedido neste status');
    const linhas = saldoPedido(p); let tot = 0; const n = (p.envios || []).length + 1; const env = { ...(p.enviado || {}) }; const det = {};
    for (const l of linhas) { const q = Math.floor(+qtds[l.i + '|' + l.cell] || 0); if (!q) continue; if (q > l.saldo) err('Quantidade maior que o saldo do pedido em ' + l.cell); if (q > l.est) err('Estoque de acabados aprovados insuficiente em ' + l.cell + ' (disponível ' + l.est + ')'); tot += q; }
    if (!tot) err('Informe as quantidades a enviar');
    if (!info.check) err('Conclua o checklist de conferência antes da liberação');
    for (const l of linhas) { const q = Math.floor(+qtds[l.i + '|' + l.cell] || 0); if (!q) continue; await mov('exp-' + pid + '-' + n + '-' + l.i + '-' + l.cell, { item: prodKey(l.prod, l.cell), fis: -q, ref: pid, tipo: 'Expedição ' + p.num + ' (envio ' + n + ')' }); env[l.i + '|' + l.cell] = (env[l.i + '|' + l.cell] || 0) + q; det[l.i + '|' + l.cell] = q; }
    const resta = saldoPedido({ ...p, enviado: env }).reduce((s, l) => s + l.saldo, 0);
    await pedPatch(pid, { enviado: env, envios: [...(p.envios || []), { n, dia: today(), qtd: tot, det, transp: info.transp || '', rastreio: info.rastreio || '', volumes: +info.volumes || 0, frete: +info.frete || 0 }], status: resta ? 'Parcialmente enviado' : 'Enviado' }, `Envio ${n}: ${tot} peças${info.rastreio ? ' — rastreio ' + info.rastreio : ''}`);
    if (+info.frete) await save('fin', 'frete-' + pid + '-' + n, { tipo: 'pagar', cat: 'Fretes', desc: 'Frete envio ' + n + ' ' + p.num, valor: r2(info.frete), venc: addDays(today(), 15), comp: today(), ref: pid, status: 'aberto', baixas: [] }, 'Frete a pagar');
  }
  async function cancelarPedido(pid, motivo) {
    if (!motivo || motivo.trim().length < 5) err('Informe o motivo do cancelamento');
    const p = get('pedidos', pid); if (['Cancelado','Entregue'].includes(p.status)) err('Pedido já encerrado');
    if ((p.envios || []).length) err('Pedido com envios registrados: registre a devolução antes de cancelar');
    for (const o of opsDoPedido(pid)) await cancelarOP(o.id, 'Pedido cancelado: ' + motivo);
    for (const f of all('fin').filter(f => f.ref === pid && f.tipo === 'receber' && f.status === 'aberto')) await patch('fin', f.id, { status: 'cancelado', motivo }, 'Título cancelado', motivo);
    await pedPatch(pid, { status: 'Cancelado', motivo }, 'Pedido cancelado: ' + motivo);
  }

  /* ---------- compras ---------- */
  const totalCompra = c => r2((c.itens || []).reduce((s, i) => s + (+i.qtd || 0) * (+i.preco || 0), 0));
  async function aprovarCompra(cid) {
    const c = get('compras', cid); if (c.status !== 'Solicitada') err('Compra não está aguardando aprovação');
    const t = totalCompra(c); if (t > cfg().alcadaCompra && !podeAprovar()) err('Valor acima da alçada de ' + t.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) + '. Requer Proprietário/Administrador.');
    await patch('compras', cid, { status: 'Aprovada', aprovadaEm: today(), aprovadaPor: ctx.me.id || '' }, 'Pedido de compra aprovado');
  }
  async function receberCompra(cid, d) {
    const c = get('compras', cid); if (!['Aprovada','Recebida parcialmente'].includes(c.status)) err('Só é possível receber compras aprovadas');
    if (!d.conferido) err('Confirme a conferência e a inspeção do material');
    const n = (c.recebimentos || []).length + 1; const itens = c.itens.map(i => ({ ...i })); let val = 0; const det = [];
    for (let i = 0; i < itens.length; i++) { const q = r3(d.qtds[i]); if (!q) continue; const pend = r3(itens[i].qtd - (itens[i].rec || 0)); if (q > pend + 0.0005) err('Quantidade recebida maior que a pendente'); if (q < 0) err('Quantidade inválida'); }
    for (let i = 0; i < itens.length; i++) {
      const q = r3(d.qtds[i]); if (!q) continue; const m = get('materiais', itens[i].mat);
      if (m) await atualizaCustoMedio(get('materiais', itens[i].mat), q, +itens[i].preco || 0);
      await mov('rcv-' + cid + '-' + n + '-' + i, { item: matKey(itens[i].mat), fis: q, ref: cid, tipo: 'Entrada por compra ' + c.num + (d.nf ? ' NF ' + d.nf : ''), custo: +itens[i].preco || 0 });
      itens[i].rec = r3((itens[i].rec || 0) + q); val += q * (+itens[i].preco || 0); det.push({ mat: itens[i].mat, q });
    }
    if (!det.length) err('Informe as quantidades recebidas');
    const done = itens.every(i => (i.rec || 0) + 0.0005 >= i.qtd);
    const fo = get('fornecedores', c.forn);
    await save('fin', 'pag-' + cid + '-' + n, { tipo: 'pagar', cat: 'Matéria-prima', desc: `${c.num} recebimento ${n}${d.nf ? ' NF ' + d.nf : ''}`, valor: r2(val), venc: addDays(today(), +(fo && fo.prazoPag) || cfg().prazoPagto), comp: today(), ref: cid, forn: c.forn, status: 'aberto', baixas: [] }, 'Conta a pagar gerada no recebimento');
    await save('compras', cid, { ...c, itens, status: done ? 'Recebida' : 'Recebida parcialmente', recebimentos: [...(c.recebimentos || []), { n, dia: today(), nf: d.nf || '', det, valor: r2(val) }] }, 'Recebimento ' + n);
    for (const o of all('ops').filter(o => o.status === 'Aguardando matéria-prima')) await reservarOP(o.id);
    for (const pid of new Set(all('ops').map(o => o.ped))) { const p = get('pedidos', pid); if (p && p.status === 'Aguardando matéria-prima') await syncPedido(pid); }
  }

  /* ---------- financeiro ---------- */
  const pagoFin = f => r2((f.baixas || []).reduce((s, b) => s + (+b.v || 0), 0));
  const abertoFin = f => f.status === 'cancelado' ? 0 : r2((+f.valor || 0) - pagoFin(f));
  async function baixar(fid, d) {
    const f = get('fin', fid); if (!f || f.status === 'cancelado') err('Título cancelado ou inexistente');
    const v = r2(d.valor); if (v <= 0) err('Valor inválido'); if (v > abertoFin(f) + 0.004) err('Valor maior que o saldo em aberto (' + abertoFin(f).toFixed(2) + ')');
    if (!d.conta) err('Escolha a conta financeira');
    const baixas = [...(f.baixas || []), { v, d: d.data || today(), conta: d.conta, forma: d.forma || '', u: ctx.me.id || '', t: Date.now() }];
    const pago = baixas.reduce((s, b) => s + b.v, 0);
    await save('fin', fid, { ...f, baixas, status: pago + 0.004 >= f.valor ? 'pago' : 'parcial' }, f.tipo === 'receber' ? 'Recebimento registrado' : 'Pagamento registrado');
  }
  async function estornar(fid, motivo) {
    const f = get('fin', fid); if (!(f.baixas || []).length) err('Não há baixas para estornar'); if (!motivo) err('Informe o motivo');
    const last = f.baixas[f.baixas.length - 1]; if (last.v < 0) err('A última baixa já é um estorno');
    const baixas = [...f.baixas, { v: -last.v, d: today(), conta: last.conta, estorno: true, u: ctx.me.id || '', t: Date.now() }];
    const pago = baixas.reduce((s, b) => s + b.v, 0);
    await save('fin', fid, { ...f, baixas, status: pago <= 0.004 ? 'aberto' : 'parcial' }, 'Estorno de baixa', motivo);
  }
  async function transferir(d) {
    const v = r2(d.valor); if (v <= 0) err('Valor inválido'); if (!d.de || !d.para || d.de === d.para) err('Escolha contas de origem e destino diferentes');
    await save('fin', 'tr-' + uid(), { tipo: 'transf', desc: 'Transferência ' + d.de + ' → ' + d.para, valor: v, de: d.de, para: d.para, venc: d.data || today(), comp: d.data || today(), status: 'pago', baixas: [] }, 'Transferência entre contas');
  }
  function saldoContas() {
    const out = {}; for (const c of cfg().contas || []) out[c.nome] = +c.saldo || 0;
    for (const f of all('fin')) { if (f.tipo === 'transf') { out[f.de] = (out[f.de] || 0) - f.valor; out[f.para] = (out[f.para] || 0) + f.valor; continue; } const sg = f.tipo === 'receber' ? 1 : -1; for (const b of f.baixas || []) out[b.conta] = (out[b.conta] || 0) + sg * b.v; }
    for (const k in out) out[k] = r2(out[k]); return out;
  }
  function dre(ini, fim, regime) {
    const g = { rec: 0, ded: 0, cpv: 0, cif: 0, adm: 0, com: 0, socio: 0 }; const det = {};
    for (const f of all('fin')) {
      if (f.tipo === 'transf' || f.status === 'cancelado') continue; const grp = CATS[f.cat] || (f.tipo === 'receber' ? 'rec' : 'adm'); const sg = f.tipo === 'receber' ? 1 : -1;
      let v = 0; if (regime === 'caixa') { for (const b of f.baixas || []) if (b.d >= ini && b.d <= fim) v += b.v; } else if ((f.comp || f.venc) >= ini && (f.comp || f.venc) <= fim) v = +f.valor;
      if (!v) continue; g[grp] += grp === 'socio' ? sg * v : v; det[f.cat] = (det[f.cat] || 0) + v;
    }
    const liq = g.rec - g.ded, bruto = liq - g.cpv - g.cif, oper = bruto - g.adm - g.com;
    return { ...Object.fromEntries(Object.entries(g).map(([k, v]) => [k, r2(v)])), liq: r2(liq), bruto: r2(bruto), oper: r2(oper), mb: liq ? r2(bruto / liq * 100) : 0, mo: liq ? r2(oper / liq * 100) : 0, det };
  }
  function fluxo(dias) {
    const hoje = today(); const fim = addDays(hoje, dias); const sc = saldoContas(); let saldo = Object.values(sc).reduce((a, b) => a + b, 0);
    const sem = []; for (let i = 0; i < Math.ceil(dias / 7); i++) sem.push({ ini: addDays(hoje, i * 7), fim: addDays(hoje, i * 7 + 6), ent: 0, sai: 0 });
    let vencR = 0, vencP = 0;
    for (const f of all('fin')) { if (f.tipo === 'transf') continue; const a = abertoFin(f); if (a <= 0) continue; if (f.venc < hoje) { f.tipo === 'receber' ? vencR += a : vencP += a; continue; } if (f.venc > fim) continue; const w = sem.find(s => f.venc >= s.ini && f.venc <= s.fim); if (w) f.tipo === 'receber' ? w.ent += a : w.sai += a; }
    const saldoIni = r2(saldo); for (const w of sem) { saldo += w.ent - w.sai; w.saldo = r2(saldo); w.ent = r2(w.ent); w.sai = r2(w.sai); }
    return { saldoIni, sem, vencR: r2(vencR), vencP: r2(vencP), negativo: sem.some(w => w.saldo < 0) };
  }



  /* ---------- rolos de tecido ---------- */
  const saldoRolo = r => r3((+r.ini || 0) - (r.cons || []).reduce((s, c) => s + (+c.q || 0), 0));
  const mPorKgR = r => { const m = get('materiais', r.mat) || {}; const l = +r.larg || +m.larg, g = +r.gram || +m.gram; return l && g ? 1000 / (g * l / 100) : null; };
  function convRolo(r, q) { const k = mPorKgR(r); const un = (get('materiais', r.mat) || {}).un; if (!k) return null; return un === 'kg' ? { q: r2(q * k), un: 'm' } : un === 'm' ? { q: r3(q / k), un: 'kg' } : null; }
  const rolosAtivos = mat => all('rolos').filter(r => r.mat === mat && r.status !== 'Esgotado' && saldoRolo(r) > 0.0005);
  async function cadastrarRolos(d) {
    const m = get('materiais', d.mat); if (!m) err('Escolha o tecido'); if (m.tipo !== 'Tecido') err('Rolos são controlados apenas para materiais do tipo Tecido');
    const qs = (d.qtds || []).map(Number).filter(q => q > 0); if (!qs.length) err('Informe o peso ou a metragem de cada rolo');
    if (!d.lote) err('Informe o lote do fornecedor'); if (!d.ton) err('Informe a tonalidade (ex.: A, B, ou código do fornecedor)');
    const tot = qs.reduce((a, b) => a + b, 0); const ja = rolosAtivos(m.id).reduce((s, r) => s + saldoRolo(r), 0); const fis = st(matKey(m.id)).fis;
    if (ja + tot > fis + 0.001) err(`Os rolos somariam ${r3(ja + tot)} ${m.un}, mais que o estoque físico do tecido (${fis} ${m.un}). Registre a entrada (compra ou entrada manual) antes de identificar os rolos.`);
    const outrosTons = [...new Set(rolosAtivos(m.id).filter(r => r.lote === d.lote && r.ton !== d.ton).map(r => r.ton))];
    const ids = []; for (const q of qs) { const id = 'rl' + uid(); await save('rolos', id, { cod: nextNum('rolos', 'RL'), mat: m.id, forn: d.forn || m.forn || '', lote: d.lote, ton: d.ton, larg: +d.larg || +m.larg || 0, gram: +d.gram || +m.gram || 0, ini: r3(q), local: d.local || '', entrada: today(), defeitos: '', cons: [], status: 'Ativo' }, 'Rolo cadastrado'); ids.push(id); }
    return { ids, aviso: outrosTons.length ? `Atenção: o lote ${d.lote} já tem rolos com tonalidade ${outrosTons.join(', ')}.` : '' };
  }
  function validaRolos(op, d) {
    for (const b of op.ficha.bom || []) if (rolosAtivos(b.mat).length && (+d.consumos[b.mat] || 0) > 0 && !(d.rolos || []).some(u => (get('rolos', u.rolo) || {}).mat === b.mat)) err(`Informe de quais rolos saiu o ${(get('materiais', b.mat) || {}).nome} (o tecido tem rolos identificados)`);
    if (!d.rolos || !d.rolos.length) return;
    const porMat = {};
    for (const u of d.rolos) { const r = get('rolos', u.rolo); if (!r) err('Rolo não encontrado'); if (!(op.ficha.bom || []).some(b => b.mat === r.mat)) err(`O rolo ${r.cod} não é de um tecido desta ficha`); if (u.q > saldoRolo(r) + 0.0005) err(`O rolo ${r.cod} tem apenas ${saldoRolo(r)} disponível`); (porMat[r.mat] = porMat[r.mat] || []).push({ r, q: +u.q }); }
    for (const mat in porMat) {
      const soma = porMat[mat].reduce((s, x) => s + x.q, 0); const real = +d.consumos[mat] || 0;
      if (Math.abs(soma - real) > Math.max(0.01, real * 0.005)) err(`A soma retirada dos rolos de ${(get('materiais', mat) || {}).nome} (${r3(soma)}) difere do consumo real informado (${real}). Ajuste um dos dois.`);
      const tons = new Set(porMat[mat].map(x => x.r.lote + '/' + x.r.ton)); if (tons.size > 1 && !d.justTon) err(`Mistura de lotes/tonalidades em ${(get('materiais', mat) || {}).nome}: ${[...tons].join(', ')}. Justifique para continuar (risco de diferença de cor na peça).`);
    }
  }
  async function consumirRolos(op, d) {
    const out = []; for (const u of d.rolos || []) { const r = get('rolos', u.rolo); const q = r3(u.q); if (!q) continue; const cons = [...(r.cons || []), { op: op.id, num: op.num, q, t: Date.now(), dia: today() }]; const novo = { ...r, cons }; novo.status = saldoRolo(novo) <= 0.0005 ? 'Esgotado' : 'Ativo'; await save('rolos', r.id, novo, 'Consumo do rolo ' + r.cod + ' na OP ' + op.num); out.push({ rolo: r.id, cod: r.cod, mat: r.mat, lote: r.lote, ton: r.ton, forn: r.forn, q }); }
    if (out.length && d.justTon) out.push({ just: d.justTon }); return out.filter(x => x.rolo);
  }
  async function ajustarRolo(id, d) { const r = get('rolos', id); if (!r) err('Rolo não encontrado'); await save('rolos', id, { ...r, defeitos: d.defeitos ?? r.defeitos, local: d.local ?? r.local, status: d.status || r.status }, 'Rolo atualizado', d.motivo || ''); }

  /* ---------- lotes da OP ---------- */
  async function gerarLotes(opId, tam) {
    const op = get('ops', opId); if (!op.corte) err('Gere os lotes depois do corte'); if (['Concluída','Cancelada'].includes(op.status)) err('OP encerrada');
    if ((op.lotes || []).some(l => l.local !== 'Interno')) err('Há lotes em facção; não é possível redividir');
    tam = Math.floor(+tam); if (tam < 1) err('Tamanho do lote inválido'); const base = op.corte.cortadas; const n = Math.ceil(base / tam);
    const lotes = []; for (let i = 0; i < n; i++) lotes.push({ n: i + 1, cod: op.num + '-L' + (i + 1), qtd: i === n - 1 ? base - tam * (n - 1) : tam, local: 'Interno' });
    await opHist(opId, { lotes }, `OP dividida em ${n} lote(s)/pacote(s) de até ${tam} peças`); return n;
  }

  /* ---------- facções e ordens de serviço ---------- */
  const SERVICOS = ['Costura','Estamparia','Bordado','Lavanderia','Acabamento'];
  const retOS = x => (x.rets || []).reduce((a, r) => ({ ok: a.ok + (+r.ok || 0), def: a.def + (+r.def || 0), perda: a.perda + (+r.perda || 0) }), { ok: 0, def: 0, perda: 0 });
  const pendOS = x => { const r = retOS(x); return x.qtd - r.ok - r.def - r.perda; };
  const valorOS = x => r2(retOS(x).ok * (+x.preco || 0) + (+x.setup || 0) + (x.ajustes || []).reduce((s, a) => s + (+a.v || 0), 0));
  const osAbertas = (opId, etapa) => all('os').filter(x => x.op === opId && !['Concluída','Cancelada'].includes(x.status) && (!etapa || x.etapa === etapa));
  const terKey = (fac, mat) => 'T:' + fac + '|' + mat;
  async function criarOS(d) {
    const op = get('ops', d.op); if (!op) err('OP não encontrada'); if (!['Costura','Personalização','Acabamento'].includes(op.status)) err('Envio a terceiros é feito nas etapas de costura, personalização ou acabamento');
    const fac = get('faccoes', d.fac); if (!fac) err('Escolha a facção / prestador'); if (fac.ativo === false) err('Facção inativa');
    const qtd = Math.floor(+d.qtd); const preco = +d.preco; if (qtd < 1) err('Quantidade inválida'); if (!(preco >= 0)) err('Informe o preço por peça');
    const base = op.corte ? op.corte.cortadas : op.qtd; const feito = (op.apont || []).filter(a => a.etapa === op.status && !a.os).reduce((s, a) => s + a.qtd, 0);
    const emTerc = all('os').filter(x => x.op === op.id && x.etapa === op.status && x.status !== 'Cancelada').reduce((s, x) => s + x.qtd, 0);
    if (qtd > base - feito - emTerc) err(`Saldo disponível para envio nesta etapa: ${base - feito - emTerc} peças`);
    if (['Estamparia','Bordado'].includes(d.servico) && !d.arteAprov) err('A arte precisa estar aprovada antes do envio para estamparia/bordado');
    const mats = (d.mats || []).filter(x => x.mat && +x.q > 0);
    for (const x of mats) if (+x.q > st(matKey(x.mat)).disp + 0.0005) err(`Estoque disponível insuficiente de ${(get('materiais', x.mat) || {}).nome}`);
    const id = 'os' + uid(); const num = nextNum('os', 'OS');
    for (const x of mats) { const m = get('materiais', x.mat) || {}; await mov('rem-' + id + '-' + x.mat, { item: matKey(x.mat), fis: -x.q, ref: id, op: null, tipo: `Remessa para ${fac.nome} (${num})`, custo: +m.custo || 0 }); await mov('ter-' + id + '-' + x.mat, { item: terKey(fac.id, x.mat), fis: +x.q, ref: id, tipo: `Em poder de ${fac.nome} (${num})`, custo: +m.custo || 0 }); }
    await save('os', id, { num, fac: fac.id, op: op.id, opNum: op.num, ped: op.ped, prod: op.prod, etapa: op.status, servico: d.servico || 'Costura', qtd, preco, setup: +d.setup || 0, prazo: d.prazo || addDays(today(), +fac.prazo || 7), envio: today(), lotes: d.lotes || [], mats, rets: [], ajustes: [], status: 'Enviada', arte: d.arte || '', arteAprov: !!d.arteAprov, posicao: d.posicao || '', dimensoes: d.dimensoes || '', cores: d.cores || '', tecnica: d.tecnica || '', obs: d.obs || '' }, 'Ordem de serviço enviada a terceiro');
    const lotes = (op.lotes || []).map(l => (d.lotes || []).includes(l.cod) ? { ...l, local: fac.nome, os: id } : l);
    await opHist(op.id, { lotes }, `${qtd} peças enviadas para ${fac.nome} (${d.servico}) — ${num}`); return id;
  }
  async function retornoOS(id, d) {
    const x = get('os', id); if (!x || ['Concluída','Cancelada'].includes(x.status)) err('OS encerrada');
    const ok = Math.max(0, Math.floor(+d.ok || 0)), def = Math.max(0, Math.floor(+d.def || 0)), perda = Math.max(0, Math.floor(+d.perda || 0));
    if (!(ok + def + perda)) err('Informe as quantidades retornadas'); if (ok + def + perda > pendOS(x)) err(`Retorno maior que o pendente (${pendOS(x)})`);
    if (def && !d.defeito) err('Classifique o defeito das peças devolvidas com problema');
    const rets = [...(x.rets || []), { dia: today(), t: Date.now(), ok, def, perda, defeito: d.defeito || '', obs: d.obs || '', u: ctx.me.id || '' }];
    const nx = { ...x, rets }; const conc = pendOS(nx) === 0; nx.status = conc ? 'Concluída' : 'Retorno parcial'; if (conc) nx.concluidaEm = today();
    const fac = get('faccoes', x.fac) || {}; const atras = today() > x.prazo;
    if (conc) {
      for (const m of x.mats || []) { const sobra = r3(st(terKey(x.fac, m.mat)).fis); const usado = r3(Math.min(+m.q, sobra)); if (usado > 0) await mov('tcons-' + id + '-' + m.mat, { item: terKey(x.fac, m.mat), fis: -usado, ref: id, tipo: `Consumido por ${fac.nome} (${x.num})` }); }
      nx.valor = valorOS(nx);
      if (nx.valor > 0) await save('fin', 'pag-os-' + id, { tipo: 'pagar', cat: ['Estamparia','Bordado'].includes(x.servico) ? 'Estamparia/Bordado' : 'Terceirização/Facção', desc: `${x.num} ${fac.nome} — ${ok + retOS(x).ok} pç aprovadas`, valor: nx.valor, venc: addDays(today(), +fac.prazoPag || cfg().prazoPagto), comp: today(), ref: id, fac: x.fac, status: 'aberto', baixas: [], cc: 'Produção' }, 'Conta a pagar da facção');
    }
    await save('os', id, nx, `Retorno ${x.num}: ${ok} ok, ${def} com defeito, ${perda} perdidas${atras ? ' (após o prazo)' : ''}`);
    const op = get('ops', x.op);
    if (op && op.status === x.etapa && ok) await save('ops', op.id, { ...op, apont: [...(op.apont || []), { t: Date.now(), dia: today(), etapa: x.etapa, oper: fac.nome + ' (facção)', os: id, lote: '', maq: '', turno: '', qtd: ok, def, min: 0, ef: null, u: ctx.me.id || '' }], lotes: conc ? (op.lotes || []).map(l => l.os === id ? { ...l, local: 'Interno' } : l) : op.lotes }, `Retorno da facção ${fac.nome}: ${ok} peças`);
  }
  async function ajusteOS(id, v, motivo) { if (!podeAprovar()) err('Ajustes de valor exigem Proprietário/Administrador'); if (!motivo || motivo.length < 5) err('Justifique o ajuste'); const x = get('os', id); if (x.status === 'Concluída') err('OS já concluída: lance o ajuste no financeiro'); await save('os', id, { ...x, ajustes: [...(x.ajustes || []), { v: r2(v), motivo, dia: today(), u: ctx.me.id || '' }] }, 'Ajuste autorizado na OS', motivo); }
  async function cancelarOS(id, motivo) { const x = get('os', id); if (!x || x.status === 'Concluída') err('OS concluída não pode ser cancelada'); if ((x.rets || []).length) err('OS com retornos registrados: conclua pelo retorno'); if (!motivo) err('Informe o motivo');
    for (const m of x.mats || []) { const q = r3(st(terKey(x.fac, m.mat)).fis); if (q > 0) { await mov('tdev-' + id + '-' + m.mat, { item: terKey(x.fac, m.mat), fis: -q, ref: id, tipo: 'Devolução de terceiro (' + x.num + ')' }); await mov('dev-' + id + '-' + m.mat, { item: matKey(m.mat), fis: q, ref: id, tipo: 'Retorno de material de terceiro (' + x.num + ')', custo: +((get('materiais', m.mat) || {}).custo) || 0 }); } }
    await save('os', id, { ...x, status: 'Cancelada', motivo }, 'OS cancelada', motivo); const op = get('ops', x.op); if (op) await save('ops', op.id, { ...op, lotes: (op.lotes || []).map(l => l.os === id ? { ...l, local: 'Interno', os: '' } : l) }, 'Lotes de volta à fábrica'); }
  function indFaccao(fid) {
    const L = all('os').filter(x => x.fac === fid && x.status !== 'Cancelada'); let env = 0, ok = 0, def = 0, perda = 0, atras = 0, conc = 0, valor = 0;
    for (const x of L) { env += x.qtd; const r = retOS(x); ok += r.ok; def += r.def; perda += r.perda; if (x.status === 'Concluída') { conc++; valor += x.valor || valorOS(x); if (x.concluidaEm > x.prazo) atras++; } else if (today() > x.prazo) atras++; }
    const aPagar = all('fin').filter(f => f.fac === fid).reduce((s, f) => s + abertoFin(f), 0); const emAberto = L.filter(x => !['Concluída'].includes(x.status)).reduce((s, x) => s + pendOS(x), 0);
    const defPct = ok + def + perda ? r2((def + perda) / (ok + def + perda) * 100) : 0; const pont = L.length ? r2((1 - atras / L.length) * 100) : 100;
    return { n: L.length, env, ok, def, perda, defPct, pont, conc, valor: r2(valor), aPagar: r2(aPagar), emAberto, nota: L.length ? r2(Math.max(0, 5 - defPct / 4) * 0.6 + pont / 20 * 0.4) : null };
  }

  /* ---------- custos, rateio e rentabilidade ---------- */
  function taxaCIF(meses) {
    const h = today(); const ini = addDays(h, -30 * (meses || 3)); const d = dre(ini, h, 'competencia'); let min = 0, pecas = 0;
    for (const o of all('ops')) if (o.qual && o.qual.dia >= ini) { pecas += o.qual.aprov; min += (o.ficha.ops || []).reduce((s, x) => s + (+x.min || 0), 0) * (o.corte ? o.corte.cortadas : o.qtd); }
    return { ini, fim: h, cif: d.cif, min: r2(min), pecas, porMin: min ? r3(d.cif / min) : null, porPeca: pecas ? r2(d.cif / pecas) : null };
  }
  function rentPedidos() {
    return all('pedidos').filter(p => p.status !== 'Cancelado' && p.aprovadoEm).map(p => {
      const v = calcVenda(p); const ops = opsDoPedido(p.id); const conc = ops.filter(o => o.status === 'Concluída'); const fechado = ops.length > 0 && conc.length === ops.length;
      const custoReal = r2(conc.reduce((s, o) => s + (+o.custoReal || 0), 0)); const mr = fechado && v.liq ? r2((v.liq - custoReal - v.despVar) / v.liq * 100) : null;
      return { id: p.id, num: p.num, cli: p.cli, liq: v.liq, custoPrev: v.custo, custoReal: fechado ? custoReal : null, despVar: v.despVar, mcPrev: v.mcPct, mcReal: mr, lucroReal: fechado ? r2(v.liq - custoReal - v.despVar) : null, fechado, itens: p.itens, aprovadoEm: p.aprovadoEm };
    });
  }
  function rentAgrupada(chave) {
    const g = {};
    for (const r of rentPedidos()) {
      const linhas = chave === 'cliente' ? [[r.cli, r.liq, r.fechado ? r.custoReal + r.despVar : r.custoPrev + r.despVar]] : (r.itens || []).map(it => { const q = qtdGrade(it.grade); const rec = q * ((+it.preco || 0) + (+it.pers || 0)); const pr = get('produtos', it.prod) || {}; const op = all('ops').find(o => o.ped === r.id && o.item === r.itens.indexOf(it) && o.status === 'Concluída'); const custo = (op ? +op.custoReal : q * custoProd(pr).total) + rec * (r.liq ? r.despVar / r.liq : 0); return [chave === 'produto' ? it.prod : (pr.colecao || 'Sem coleção'), rec, custo]; });
      for (const [k, rec, custo] of linhas) { const e = g[k] = g[k] || { k, rec: 0, custo: 0, n: 0 }; e.rec += rec; e.custo += custo; e.n++; }
    }
    return Object.values(g).map(e => ({ ...e, rec: r2(e.rec), custo: r2(e.custo), lucro: r2(e.rec - e.custo), mg: e.rec ? r2((e.rec - e.custo) / e.rec * 100) : 0 })).sort((a, b) => b.lucro - a.lucro);
  }
  function propriaVsTerc() {
    const c = cfg(); const out = [];
    for (const p of all('produtos')) { const f = fichaAprovada(p) || p.ficha || {}; for (const set of ['Costura','Acabamento','Personalização']) { const min = (f.ops || []).filter(o => (o.setor || 'Costura') === set).reduce((s, o) => s + (+o.min || 0), 0); if (!min) continue; const interno = r2(min * (c.custoMin + (c.rateio === 'pecas' ? 0 : c.cifMin))); const oss = all('os').filter(x => x.prod === p.id && x.etapa === set && x.status === 'Concluída'); const q = oss.reduce((s, x) => s + retOS(x).ok, 0); const terc = q ? r2(oss.reduce((s, x) => s + valorOS(x), 0) / q) : null; const defT = oss.length ? r2(oss.reduce((s, x) => s + retOS(x).def + retOS(x).perda, 0) / Math.max(1, oss.reduce((s, x) => s + x.qtd, 0)) * 100) : null; out.push({ prod: p.id, setor: set, min: r2(min), interno, terc, dif: terc != null ? r2(terc - interno) : null, defT, n: oss.length }); } }
    return out;
  }
  function orcamentoAno(ano) { return (S.cfg.get('orc-' + ano) || {}).v || {}; }
  function orcVsReal(mes) {
    const ano = mes.slice(0, 4), m = mes.slice(5, 7); const plan = orcamentoAno(ano); const d = dre(mes + '-01', mes + '-31', 'competencia');
    const cats = [...new Set([...Object.keys(plan), ...Object.keys(d.det)])].filter(k => CATS[k] !== 'socio');
    return cats.map(k => { const prev = +((plan[k] || {})[m]) || 0, real = r2(d.det[k] || 0); const rec = (CATS[k] || '') === 'rec'; const vari = r2(real - prev); return { cat: k, grp: CATS[k] || '', prev, real, vari, pct: prev ? r2(vari / prev * 100) : null, ruim: prev ? (rec ? real < prev : real > prev) : false }; }).sort((a, b) => (a.grp === 'rec' ? 0 : 1) - (b.grp === 'rec' ? 0 : 1) || b.prev - a.prev);
  }
  async function salvarOrcamento(ano, v) { await save('cfg', 'orc-' + ano, { ano, v }, 'Orçamento empresarial ' + ano); }
  function porCentro(ini, fim) {
    const g = {}; for (const f of all('fin')) { if (f.tipo === 'transf' || f.status === 'cancelado' || (CATS[f.cat] === 'socio')) continue; const d = f.comp || f.venc; if (d < ini || d > fim) continue; const k = f.cc || 'Sem centro de custo'; const e = g[k] = g[k] || { cc: k, rec: 0, desp: 0, cats: {} }; if (f.tipo === 'receber') e.rec += +f.valor; else { e.desp += +f.valor; e.cats[f.cat] = (e.cats[f.cat] || 0) + +f.valor; } }
    return Object.values(g).map(e => ({ ...e, rec: r2(e.rec), desp: r2(e.desp) })).sort((a, b) => b.desp - a.desp);
  }
  function comissoes(mes) {
    const c = cfg(); const ini = mes + '-01', fim = mes + '-31';
    return all('vendedores').map(v => {
      const peds = all('pedidos').filter(p => p.vend === v.id && p.status !== 'Cancelado'); const ids = new Set(peds.map(p => p.id));
      const vendas = r2(peds.filter(p => p.aprovadoEm >= ini && p.aprovadoEm <= fim).reduce((s, p) => s + (+p.valor || 0), 0));
      let receb = 0; for (const f of all('fin')) if (f.tipo === 'receber' && ids.has(f.ref)) for (const b of f.baixas || []) if (b.d >= ini && b.d <= fim) receb += b.v;
      const base = c.baseComissao === 'faturado' ? vendas : r2(receb); const valor = r2(base * (+v.pct || 0) / 100); const lanc = get('fin', 'com-' + v.id + '-' + mes);
      return { id: v.id, nome: v.nome, pct: +v.pct || 0, meta: +v.meta || 0, vendas, receb: r2(receb), base, valor, metaPct: +v.meta ? r2(vendas / v.meta * 100) : null, lancado: !!lanc, nPed: peds.filter(p => p.aprovadoEm >= ini && p.aprovadoEm <= fim).length };
    }).sort((a, b) => b.vendas - a.vendas);
  }
  async function lancarComissao(vid, mes) {
    const r = comissoes(mes).find(x => x.id === vid); if (!r) err('Vendedor não encontrado'); if (r.lancado) err('Comissão deste mês já lançada'); if (r.valor <= 0) err('Não há comissão a lançar neste mês');
    const [y, m] = mes.split('-').map(Number); const venc = `${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, '0')}-10`;
    await save('fin', 'com-' + vid + '-' + mes, { tipo: 'pagar', cat: 'Despesas comerciais', desc: `Comissão ${r.nome} — ${mes.slice(5)}/${mes.slice(0, 4)}`, valor: r.valor, venc, comp: mes + '-28', ref: vid, cc: 'Comercial', status: 'aberto', baixas: [] }, 'Comissão lançada');
  }

  /* ---------- agenda de produção ---------- */
  const diaUtil = d => { const w = new Date(d + 'T12:00:00Z').getUTCDay(); return w !== 0 && (w !== 6 || !!cfg().sabado); };
  const proxUtil = d => { let x = d; while (!diaUtil(x)) x = addDays(x, 1); return x; };
  const diasEntre = (a, b) => Math.round((new Date(b + 'T12:00:00Z') - new Date(a + 'T12:00:00Z')) / 864e5);
  function restMin(o) {
    const done = {}; (o.apont || []).forEach(a => done[a.etapa] = (done[a.etapa] || 0) + a.qtd); const idx = OP_FLUXO.indexOf(o.status); const base = o.corte ? o.corte.cortadas : o.qtd;
    return r2((o.ficha.ops || []).reduce((s, op) => { const si = OP_FLUXO.indexOf(op.setor || 'Costura'); if (si >= 0 && idx >= 0 && si < idx) return s; const q = si === idx ? Math.max(0, base - (done[op.setor] || 0)) : base; return s + (+op.min || 0) * q; }, 0));
  }
  function progOP(o) {
    if (o.status === 'Concluída') return 100; const tot = (o.ficha.ops || []).reduce((s, x) => s + (+x.min || 0), 0) * o.qtd; if (!tot) return 0;
    return Math.max(0, Math.min(99, Math.round((1 - restMin(o) / tot) * 100)));
  }
  function agenda(opts = {}) {
    const c = cfg(), cap = Math.max(1, c.capMin), h = today(); const carga = {}; let dia = proxUtil(h), usado = 0; const itens = [];
    const consumir = (min, iniConf) => {
      if (iniConf && iniConf > dia) { dia = proxUtil(iniConf); usado = 0; }
      if (usado >= cap) { dia = proxUtil(addDays(dia, 1)); usado = 0; }
      const ini = dia; let rem = min;
      while (rem > 0.0001) { const take = Math.min(rem, cap - usado); usado += take; rem -= take; carga[dia] = (carga[dia] || 0) + take; if (rem > 0.0001) { dia = proxUtil(addDays(dia, 1)); usado = 0; } }
      return { ini, fim: dia };
    };
    const PR = { Urgente: 0, Alta: 1, Normal: 2 }; const ANDA = ['Liberada','Corte','Costura','Personalização','Acabamento','Qualidade'];
    const ops = all('ops').filter(o => !['Concluída','Cancelada'].includes(o.status)).sort((a, b) => (ANDA.includes(b.status) - ANDA.includes(a.status)) || ((PR[a.prior] ?? 2) - (PR[b.prior] ?? 2)) || String(a.iniConf || a.prevista).localeCompare(String(b.iniConf || b.prevista)));
    for (const o of ops) {
      const min = restMin(o); const { ini, fim } = consumir(min, o.iniConf); const p = get('pedidos', o.ped) || {}; const prazo = o.prevista || p.entrega;
      itens.push({ tipo: 'op', id: o.id, ref: o.num, nome: prodN(o.prod), cli: o.cli, ped: o.ped, pedNum: o.pedNum, qtd: o.qtd, status: o.status, prior: o.prior || 'Normal', fase: ANDA.includes(o.status) ? 'andamento' : 'fila', ini: o.liberadaEm && ANDA.includes(o.status) ? o.liberadaEm : ini, iniCalc: ini, fim, prazo, entrega: p.entrega, min, conf: !!o.dataConf, iniConf: o.iniConf || '', folga: prazo ? diasEntre(fim, prazo) : null, prog: progOP(o), mp: o.status === 'Aguardando matéria-prima' });
    }
    const peds = all('pedidos').filter(p => p.status === 'Aprovado' && !opsDoPedido(p.id).length).sort((a, b) => ((PR[a.prior] ?? 2) - (PR[b.prior] ?? 2)) || String(a.entrega).localeCompare(String(b.entrega)));
    const minItens = its => r2((its || []).reduce((s, it) => { const pr = get('produtos', it.prod); const f = fichaAprovada(pr) || (pr && pr.ficha) || {}; return s + (f.ops || []).reduce((x, o) => x + (+o.min || 0), 0) * qtdGrade(it.grade); }, 0));
    for (const p of peds) { const min = minItens(p.itens); const { ini, fim } = consumir(min); itens.push({ tipo: 'ped', id: p.id, ref: p.num, nome: (p.itens || []).map(it => prodN(it.prod)).join(', '), cli: p.cli, ped: p.id, pedNum: p.num, qtd: calcVenda(p).qtd, status: 'A planejar', prior: p.prior || 'Normal', fase: 'planejar', ini, iniCalc: ini, fim, prazo: p.entrega, entrega: p.entrega, min, conf: false, folga: p.entrega ? diasEntre(fim, p.entrega) : null, prog: 0 }); }
    if (opts.pipeline) for (const o of all('orcamentos').filter(o => ['Enviado','Aprovado'].includes(o.status) && !o.pedido)) { const min = minItens(o.itens); const { ini, fim } = consumir(min); const ent = addDays(h, +o.prazo || 30); itens.push({ tipo: 'orc', id: o.id, ref: o.num, nome: (o.itens || []).map(it => prodN(it.prod)).join(', '), cli: o.cli, qtd: calcVenda(o).qtd, status: 'Orçamento ' + o.status.toLowerCase(), prior: 'Normal', fase: 'possivel', ini, iniCalc: ini, fim, prazo: ent, entrega: ent, min, conf: false, folga: diasEntre(fim, ent), prog: 0 }); }
    const eventos = [];
    for (const p of all('pedidos')) if (p.entrega && !['Cancelado','Entregue','Enviado'].includes(p.status)) eventos.push({ d: p.entrega, t: 'entrega', ref: p.num, txt: 'Entrega ' + p.num + ' — ' + ((get('clientes', p.cli) || {}).nome || ''), go: 'pedidos/' + p.id, late: p.entrega < h, conf: !!p.entregaConf });
    for (const cp of all('compras')) if (cp.prev && ['Solicitada','Aprovada','Recebida parcialmente'].includes(cp.status)) eventos.push({ d: cp.prev, t: 'compra', ref: cp.num, txt: 'Chegada de material ' + cp.num, go: 'compras', late: cp.prev < h });
    for (const i of itens) { eventos.push({ d: i.iniCalc, t: 'inicio', ref: i.ref, txt: (i.fase === 'andamento' ? 'Em produção: ' : 'Início previsto ') + i.ref + ' · ' + i.nome, go: i.tipo === 'op' ? 'ops/' + i.id : i.tipo === 'ped' ? 'pedidos/' + i.id : 'orcamentos/' + i.id, fase: i.fase }); eventos.push({ d: i.fim, t: 'fim', ref: i.ref, txt: 'Término previsto ' + i.ref + ' · ' + i.nome, go: i.tipo === 'op' ? 'ops/' + i.id : i.tipo === 'ped' ? 'pedidos/' + i.id : 'orcamentos/' + i.id, late: i.folga != null && i.folga < 0, fase: i.fase }); }
    const fimFila = itens.filter(i => i.fase !== 'possivel').reduce((m, i) => i.fim > m ? i.fim : m, h);
    return { itens, eventos, carga, cap, fimFila, hoje: h };
  }
  async function reprogramarOP(opId, d) {
    const op = get('ops', opId); if (!op || ['Concluída','Cancelada'].includes(op.status)) err('OP encerrada');
    if (d.prevista && d.iniConf && d.prevista < d.iniConf) err('O término não pode ser antes do início');
    const p = { prior: d.prior || op.prior, prevista: d.prevista || op.prevista, iniConf: d.iniConf || '', dataConf: !!d.conf };
    await opHist(opId, p, `Reprogramada: início ${d.iniConf ? d.iniConf.split('-').reverse().join('/') : 'pela fila'}, prazo ${p.prevista.split('-').reverse().join('/')}, prioridade ${p.prior}${p.dataConf ? ' (datas confirmadas pela gestão)' : ' (datas calculadas)'}`);
  }
  const prodN = id => (get('produtos', id) || {}).nome || '(produto removido)';

  /* ---------- indicadores ---------- */
  function kpis(ini, fim) {
    const hoje = today(); const k = { fat: 0, receb: 0, pago: 0, aRec: 0, vencRec: 0, aPag: 0, vencPag: 0, nPedAprov: 0 };
    for (const f of all('fin')) {
      if (f.tipo === 'transf' || f.status === 'cancelado') continue; const a = abertoFin(f);
      if (f.tipo === 'receber') { if (f.cat === 'Vendas' && f.comp >= ini && f.comp <= fim) k.fat += +f.valor; k.aRec += a; if (f.venc < hoje) k.vencRec += a; }
      else { k.aPag += a; if (f.venc < hoje) k.vencPag += a; }
      for (const b of f.baixas || []) if (b.d >= ini && b.d <= fim) f.tipo === 'receber' ? k.receb += b.v : k.pago += b.v;
    }
    const peds = all('pedidos'); const ativos = peds.filter(p => p.status !== 'Cancelado');
    k.nPedAprov = ativos.filter(p => p.aprovadoEm && p.aprovadoEm >= ini && p.aprovadoEm <= fim).length;
    k.ticket = k.nPedAprov ? r2(k.fat / k.nPedAprov) : 0;
    k.pedStatus = {}; for (const p of peds) k.pedStatus[p.status] = (k.pedStatus[p.status] || 0) + 1;
    k.pedAtras = ativos.filter(p => p.entrega < hoje && !['Enviado','Entregue'].includes(p.status) && p.status !== 'Cancelado');
    k.saldo = r2(Object.values(saldoContas()).reduce((a, b) => a + b, 0));
    k.estoque = valorEstoque();
    const ops = all('ops'); k.opsAbertas = ops.filter(o => !['Concluída','Cancelada'].includes(o.status)); k.opsAtras = k.opsAbertas.filter(o => o.prevista < hoje);
    let aprov = 0, rej = 0, hojeAp = 0, custoR = 0, aprovC = 0, desp = [], min = 0, minPad = 0;
    for (const o of ops) {
      if (o.qual && o.qual.dia >= ini && o.qual.dia <= fim) { aprov += o.qual.aprov; rej += o.qual.rej; custoR += +o.custoReal || 0; aprovC += o.qual.aprov; }
      if (o.qual && o.qual.dia === hoje) hojeAp += o.qual.aprov;
      if (o.corte && o.corte.dia >= ini && o.corte.dia <= fim) desp.push(o.corte.desvioPct);
      for (const a of o.apont || []) if (a.dia >= ini && a.dia <= fim && a.min) { min += a.min; minPad += a.ef != null ? a.ef / 100 * a.min : 0; }
    }
    Object.assign(k, { aprov, rej, hojeAp, rejPct: aprov + rej ? r2(rej / (aprov + rej) * 100) : 0, custoPeca: aprovC ? r2(custoR / aprovC) : 0, despMedio: desp.length ? r2(desp.reduce((a, b) => a + b, 0) / desp.length) : 0, efic: min ? r2(minPad / min * 100) : null });
    const t = new Date(today() + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() - 180); const lim = t.toISOString().slice(0, 10);
    k.cliAtivos = new Set(ativos.filter(p => (p.aprovadoEm || '') >= lim).map(p => p.cli)).size;
    k.cliNovos = all('clientes').filter(c => c.cri && new Date(c.cri).toISOString().slice(0, 10) >= ini).length;
    const top = {}; for (const p of ativos.filter(p => p.aprovadoEm >= ini && p.aprovadoEm <= fim)) for (const it of p.itens || []) { const q = qtdGrade(it.grade); const e = top[it.prod] = top[it.prod] || { q: 0, rec: 0, mc: 0 }; e.q += q; e.rec += q * (+it.preco || 0); e.mc += q * ((+it.preco || 0) - custoProd(get('produtos', it.prod)).total); }
    k.top = Object.entries(top).map(([id, v]) => ({ id, ...v })).sort((a, b) => b.rec - a.rec);
    k.baixo = all('materiais').filter(m => m.ativo !== false && (+m.min || 0) > 0 && st(matKey(m.id)).disp < +m.min);
    const d = dre(ini, fim, 'competencia'); k.dre = d;
    const fixas = d.cif + d.adm + d.com; const mcPct = k.fat ? (k.fat - d.ded - d.cpv) / k.fat : 0; k.pe = mcPct > 0 ? r2(fixas / mcPct) : null;
    for (const x of ['fat','receb','pago','aRec','vencRec','aPag','vencPag']) k[x] = r2(k[x]);
    return k;
  }
  function serieMensal(n) {
    const out = []; const h = today(); let y = +h.slice(0, 4), m = +h.slice(5, 7);
    for (let i = 0; i < n; i++) { const ini = `${y}-${String(m).padStart(2, '0')}-01`; const fim = `${y}-${String(m).padStart(2, '0')}-31`; const d = dre(ini, fim, 'competencia'); out.unshift({ mes: ini.slice(0, 7), rec: d.rec, desp: r2(d.ded + d.cpv + d.cif + d.adm + d.com), oper: d.oper, liq: d.liq }); m--; if (!m) { m = 12; y--; } }
    return out;
  }
  function producaoDiaria(n) { const h = today(); const out = []; for (let i = n - 1; i >= 0; i--) out.push({ d: addDays(h, -i), aprov: 0, rej: 0, costura: 0 }); const ix = Object.fromEntries(out.map((o, i) => [o.d, i]));
    for (const o of all('ops')) { if (o.qual && ix[o.qual.dia] != null) { out[ix[o.qual.dia]].aprov += o.qual.aprov; out[ix[o.qual.dia]].rej += o.qual.rej; } for (const a of o.apont || []) if (ix[a.dia] != null && a.etapa === 'Costura') out[ix[a.dia]].costura += a.qtd; }
    return out; }
  function comprasPorForn(dias) { const ini = addDays(today(), -dias); const g = {}; for (const c of all('compras')) for (const r of c.recebimentos || []) if (r.dia >= ini) g[c.forn || ''] = (g[c.forn || ''] || 0) + (+r.valor || 0); return Object.entries(g).map(([f, v]) => ({ f, v: r2(v) })).sort((a, b) => b.v - a.v); }
  function estoquePorTipo() { const g = {}; for (const m of all('materiais')) { const v = Math.max(0, st(matKey(m.id)).fis) * (+m.custo || 0); if (v) g[m.tipo || 'Outros'] = (g[m.tipo || 'Outros'] || 0) + v; } let ac = 0, q2 = 0; for (const [k, e] of estoque()) { if (k.startsWith('P:')) ac += Math.max(0, e.fis) * e.cm; if (k.startsWith('T:')) g['Em poder de terceiros'] = (g['Em poder de terceiros'] || 0) + Math.max(0, e.fis) * e.cm; } if (ac) g['Produtos acabados'] = ac; return Object.entries(g).map(([t, v]) => ({ t, v: r2(v) })).sort((a, b) => b.v - a.v); }
  function alertas() {
    const c = cfg(), h = today(), em3 = addDays(h, 3), A = [];
    for (const m of all('materiais')) { if (m.ativo === false || !(+m.min)) continue; const s = st(matKey(m.id)); if (s.disp < +m.min) A.push({ key: 'est-' + m.id + '-' + h, sev: s.disp <= 0 ? 'alta' : 'media', msg: `${m.nome}: disponível ${s.disp} ${m.un} (mínimo ${m.min})`, go: 'estoque' }); }
    for (const p of all('pedidos')) { if (['Enviado','Entregue','Cancelado'].includes(p.status) || !p.entrega) continue; if (p.entrega < h) A.push({ key: 'patr-' + p.id, sev: 'alta', msg: `Pedido ${p.num} atrasado (entrega ${p.entrega.split('-').reverse().join('/')})`, go: 'pedidos/' + p.id }); else if (p.entrega <= em3) A.push({ key: 'pprox-' + p.id, sev: 'media', msg: `Pedido ${p.num} vence em até 3 dias`, go: 'pedidos/' + p.id }); }
    for (const o of all('ops')) { if (o.status === 'Aguardando matéria-prima') A.push({ key: 'opmp-' + o.id, sev: 'media', msg: `OP ${o.num} aguardando matéria-prima`, go: 'ops/' + o.id }); else if (!['Concluída','Cancelada'].includes(o.status) && o.prevista < h) A.push({ key: 'opatr-' + o.id, sev: 'alta', msg: `OP ${o.num} atrasada`, go: 'ops/' + o.id }); if (o.corte && o.corte.desvioPct > c.limDesp && o.corte.dia >= addDays(h, -7)) A.push({ key: 'desp-' + o.id, sev: 'media', msg: `Corte da OP ${o.num}: consumo ${o.corte.desvioPct}% acima do previsto`, go: 'ops/' + o.id }); if (o.qual && o.qual.aprov + o.qual.rej && o.qual.rej / (o.qual.aprov + o.qual.rej) * 100 > c.limRej && o.qual.dia >= addDays(h, -7)) A.push({ key: 'rej-' + o.id, sev: 'media', msg: `OP ${o.num}: rejeição acima do limite de ${c.limRej}%`, go: 'ops/' + o.id }); }
    for (const f of all('fin')) { const a = abertoFin(f); if (a <= 0 || f.tipo === 'transf') continue; if (f.tipo === 'pagar') { if (f.venc < h) A.push({ key: 'pvenc-' + f.id, sev: 'alta', msg: `Conta vencida: ${f.desc}`, go: 'financeiro' }); else if (f.venc <= em3) A.push({ key: 'pprox-' + f.id, sev: 'media', msg: `Conta a pagar vence em breve: ${f.desc}`, go: 'financeiro' }); } else if (f.venc < h) { const cl = get('clientes', f.cli); A.push({ key: 'inad-' + f.id, sev: 'alta', msg: `Recebimento vencido${cl ? ' — ' + cl.nome : ''}: ${f.desc}`, go: 'financeiro' }); } }
    for (const x of all('os')) if (!['Concluída','Cancelada'].includes(x.status) && x.prazo < h) A.push({ key: 'osatr-' + x.id, sev: 'alta', msg: `${x.num} na facção ${(get('faccoes', x.fac) || {}).nome || ''} atrasada (${pendOS(x)} peças pendentes)`, go: 'faccoes' });
    for (const r of rentPedidos()) if (r.fechado && r.mcReal != null && r.mcReal < c.margemMin && (get('pedidos', r.id).upd || 0) > Date.now() - 30 * 864e5) A.push({ key: 'mreal-' + r.id, sev: r.mcReal < 0 ? 'alta' : 'media', msg: `Pedido ${r.num}: margem realizada ${r.mcReal}% (mínimo ${c.margemMin}%)`, go: 'pedidos/' + r.id });
    if (fluxo(30).negativo) A.push({ key: 'fluxo-' + h, sev: 'alta', msg: 'Fluxo de caixa projetado fica negativo nos próximos 30 dias', go: 'financeiro' });
    for (const o of all('orcamentos')) { if (!['Rascunho','Enviado'].includes(o.status)) continue; const v = calcVenda(o); if (v.abaixoCusto) A.push({ key: 'orcc-' + o.id, sev: 'alta', msg: `Orçamento ${o.num} abaixo do custo`, go: 'orcamentos/' + o.id }); else if (v.abaixoMin) A.push({ key: 'orcm-' + o.id, sev: 'media', msg: `Orçamento ${o.num} com margem ${v.mcPct}% (mínimo ${c.margemMin}%)`, go: 'orcamentos/' + o.id }); }
    return A;
  }

  /* ---------- dados de demonstração ---------- */
  function cnpjDemo(b) { const d1 = cnpjDv(b); return b + d1 + cnpjDv(b + d1); }
  async function seedDemo() {
    if (all('produtos').some(p => p.demo)) err('Os dados de demonstração já foram carregados');
    ctx.demo = true;
    try {
      const F = [['fn1', 'Malharia Fio Nobre Ltda', cnpjDemo('112223330001'), 10, 28], ['fn2', 'Aviamentos Central Ltda', cnpjDemo('445556660001'), 5, 21]];
      for (const [id, nome, doc, prazo, prazoPag] of F) await save('fornecedores', 'demo-' + id, { nome, fantasia: nome.split(' Ltda')[0], doc, contato: 'Comercial', tel: '', email: '', prazo, prazoPag, pedMin: 0, avalQ: 4, avalP: 4, avalC: 4, ativo: true }, 'Cadastro (demonstração)');
      const M = [['malha', 'Malha 100% algodão 30.1', 'Tecido', 'kg', 42, 40, 'fn1', 90], ['molet', 'Moletom flanelado 50/50', 'Tecido', 'kg', 48, 40, 'fn1', 35], ['ribana', 'Ribana 1x1', 'Tecido', 'kg', 38, 8, 'fn1', 14], ['linha', 'Linha poliéster 120 (cone 2.000 m)', 'Linha', 'cone', 9.5, 20, 'fn2', 60], ['etq', 'Etiqueta tecida YAREAH', 'Etiqueta', 'un', 0.18, 1000, 'fn2', 3000], ['etqc', 'Etiqueta de composição', 'Etiqueta', 'un', 0.06, 1000, 'fn2', 3000], ['saco', 'Saco plástico 30x40', 'Embalagem', 'un', 0.15, 500, 'fn2', 1500], ['elast', 'Elástico 30 mm', 'Aviamento', 'm', 1.2, 100, 'fn2', 150], ['cord', 'Cordão roliço 6 mm', 'Aviamento', 'm', 0.9, 100, 'fn2', 200]];
      for (const [id, nome, tipo, un, custo, min, forn, ini] of M) { await save('materiais', 'demo-' + id, { nome, cod: id.toUpperCase(), tipo, un, custo, min, forn: 'demo-' + forn, ativo: true }, 'Cadastro (demonstração)'); await mov('demo-ini-' + id, { item: matKey('demo-' + id), fis: ini, tipo: 'Saldo inicial (demonstração)', custo }); }
      const m = id => 'demo-' + id;
      const P = [
        ['cam', 'Camiseta Básica YAREAH', 'CB-001', 'Camisetas', ['Preto','Branco','Off-white'], ['P','M','G','GG'], 34.9, 59.9, 29.9, [[m('malha'), 0.21, 6], [m('linha'), 0.02, 0], [m('ribana'), 0.012, 4], [m('etq'), 1, 0], [m('etqc'), 1, 0], [m('saco'), 1, 0]], [['Encaixe e corte', 'Corte', 0.6], ['Fechar ombros', 'Costura', 0.6], ['Pregar gola', 'Costura', 1.2], ['Pregar mangas', 'Costura', 1.4], ['Fechar laterais', 'Costura', 1.2], ['Bainhas', 'Costura', 1.5], ['Pregar etiquetas', 'Costura', 0.4], ['Arremate e revisão', 'Acabamento', 0.8], ['Passadoria, dobra e embalagem', 'Acabamento', 0.6]]],
        ['mol', 'Moletom Canguru YAREAH', 'MC-010', 'Moletons', ['Preto','Cinza mescla'], ['P','M','G','GG'], 89.9, 159.9, 79.9, [[m('molet'), 0.62, 7], [m('ribana'), 0.08, 4], [m('linha'), 0.04, 0], [m('cord'), 1.3, 0], [m('etq'), 1, 0], [m('etqc'), 1, 0], [m('saco'), 1, 0]], [['Encaixe e corte', 'Corte', 1.2], ['Bolso canguru', 'Costura', 2.5], ['Fechar ombros e capuz', 'Costura', 3.0], ['Pregar mangas', 'Costura', 2.2], ['Fechar laterais', 'Costura', 1.8], ['Punhos e barra', 'Costura', 3.2], ['Ilhoses e cordão', 'Acabamento', 1.5], ['Revisão e embalagem', 'Acabamento', 1.4]]],
        ['jog', 'Calça Jogger YAREAH', 'CJ-020', 'Calças', ['Preto'], ['P','M','G','GG'], 74.9, 129.9, 64.9, [[m('molet'), 0.55, 7], [m('elast'), 0.8, 2], [m('cord'), 1.2, 0], [m('linha'), 0.035, 0], [m('etq'), 1, 0], [m('etqc'), 1, 0], [m('saco'), 1, 0]], [['Encaixe e corte', 'Corte', 1.0], ['Bolsos', 'Costura', 3.0], ['Fechar entrepernas e laterais', 'Costura', 3.2], ['Cós com elástico', 'Costura', 2.8], ['Punhos', 'Costura', 2.0], ['Revisão e embalagem', 'Acabamento', 1.4]]]
      ];
      for (const [id, nome, ref, cat, cores, tams, atac, varj, pmin, bom, ops] of P) {
        await save('produtos', 'demo-' + id, { nome, ref, sku: ref, cat, colecao: 'Essenciais 2026', marca: 'YAREAH', cores, tams, precoAtac: atac, precoVar: varj, precoMin: pmin, prazo: 15, comp: cat === 'Camisetas' ? '100% algodão' : '50% algodão 50% poliéster', lavagem: 'Lavar à mão ou máquina em água fria; não usar alvejante', estMin: 0, ativo: true, ficha: { bom: bom.map(([mat, cons, perda]) => ({ mat, cons, perda })), ops: ops.map(([op, setor, min]) => ({ op, setor, min })), medidas: 'Tabela de medidas conforme molde base', status: 'rascunho' } }, 'Cadastro (demonstração)');
        await aprovarFicha('demo-' + id);
      }
      await save('vendedores', 'demo-v1', { nome: 'Carla Mendes', pct: 4, meta: 40000, email: '', ativo: true }, 'Cadastro (demonstração)');
      await save('faccoes', 'demo-fa1', { nome: 'Facção Costura Fina Ltda', doc: cnpjDemo('334445550001'), contato: 'Dona Lúcia', tel: '', servicos: 'Costura, acabamento', preco: 4.2, prazo: 6, prazoPag: 15, ativo: true }, 'Cadastro (demonstração)');
      await save('faccoes', 'demo-fa2', { nome: 'Estamparia Silk Rio ME', doc: cnpjDemo('667778880001'), contato: 'Marcos', tel: '', servicos: 'Estamparia silk, transfer', preco: 3.5, prazo: 5, prazoPag: 15, ativo: true }, 'Cadastro (demonstração)');
      await cadastrarRolos({ mat: 'demo-malha', lote: 'L2311', ton: 'A', larg: 180, gram: 160, qtds: [25, 25, 20, 20], local: 'Galpão 1 · P2' });
      await cadastrarRolos({ mat: 'demo-molet', lote: 'M0907', ton: 'B', larg: 170, gram: 300, qtds: [18, 17], local: 'Galpão 1 · P3' });
      const C = [['c1', 'Loja Vila Mar Moda Ltda', cnpjDemo('223334440001'), 'Atacado', 'Rio de Janeiro/RJ', 30000], ['c2', 'Coletivo Urbano Streetwear Ltda', cnpjDemo('556667770001'), 'Private label', 'Niterói/RJ', 20000], ['c3', 'Boutique Aurora ME', cnpjDemo('778889990001'), 'Varejo', 'Petrópolis/RJ', 8000]];
      for (const [id, nome, doc, seg, cidade, limite] of C) await save('clientes', 'demo-' + id, { nome, doc, tipo: 'PJ', seg, cidade, contato: 'Compras', tel: '', email: '', limite, ativo: true }, 'Cadastro (demonstração)');
      const g = (cores, tams, q) => Object.fromEntries(cores.flatMap(c => tams.map(t => [c + '|' + t, q(c, t)])));
      await save('orcamentos', 'demo-o1', { num: nextNum('orcamentos', 'OR'), cli: 'demo-c1', itens: [{ prod: 'demo-cam', preco: 34.9, grade: g(['Preto','Branco'], ['P','M','G','GG'], (c, t) => ({ P: 40, M: 80, G: 80, GG: 50 })[t]) }, { prod: 'demo-mol', preco: 89.9, grade: g(['Preto'], ['M','G'], () => 25) }], desc: 3, frete: 180, vend: 'demo-v1', cond: '30/60/90', entradaPct: 30, prazo: 25, validade: addDays(today(), 10), status: 'Aprovado', obs: '500 camisetas + 50 moletons' }, 'Orçamento (demonstração)');
      const pid = await orcParaPedido('demo-o1'); await aprovarPedido(pid); await planejarPedido(pid);
      await save('orcamentos', 'demo-o2', { num: nextNum('orcamentos', 'OR'), cli: 'demo-c2', itens: [{ prod: 'demo-jog', preco: 66, grade: g(['Preto'], ['P','M','G','GG'], () => 30), pers: 6, persCusto: 3.5 }], desc: 5, frete: 0, cond: '28', entradaPct: 50, prazo: 20, validade: addDays(today(), 7), status: 'Enviado', obs: 'Private label com estampa silk 1 cor' }, 'Orçamento (demonstração)');
      const h = today(), base = h.slice(0, 8) + '01';
      await save('fin', 'demo-f1', { tipo: 'pagar', cat: 'Aluguel', desc: 'Aluguel do galpão', valor: 4500, venc: addDays(h, 10), comp: base, status: 'aberto', baixas: [] }, 'Conta (demonstração)');
      await save('fin', 'demo-f2', { tipo: 'pagar', cat: 'Energia', desc: 'Energia elétrica', valor: 1850, venc: addDays(h, 15), comp: base, status: 'aberto', baixas: [] }, 'Conta (demonstração)');
      await save('fin', 'demo-f3', { tipo: 'pagar', cat: 'Salários administrativos', desc: 'Folha administrativa', valor: 9800, venc: addDays(h, 5), comp: base, status: 'aberto', baixas: [] }, 'Conta (demonstração)');
      await save('fin', 'demo-f4', { tipo: 'receber', cat: 'Aporte de capital', desc: 'Aporte inicial dos sócios (demonstração)', valor: 25000, venc: base, comp: base, status: 'pago', baixas: [{ v: 25000, d: base, conta: 'Banco principal', t: Date.now() }] }, 'Conta (demonstração)');
    } finally { ctx.demo = false; bump(); }
  }
  async function clearDemo() {
    let n = 0; for (const c of COLS) { if (c === 'cfg') continue; for (const d of all(c).filter(d => d.demo)) { S[c].delete(d.id); if (ctx.db) await ctx.db.collection(c).doc(d.id).delete(); n++; } }
    bump(); return n;
  }

  return { S, ctx, COLS, PERFIS, CATS, PED_ST, OP_FLUXO, cfg, r2, r3, today, addDays, uid, all, get, save, patch, mov, audit, nextNum, pode, podeAprovar, verCustos, perm,
    docOk, dupDoc, matKey, prodKey, segKey, st, estoque, valorEstoque, ajusteEstoque, entradaManual, fichaAprovada, custoFicha, custoProd, precoSugerido, aprovarFicha,
    qtdGrade, calcVenda, parseCond, orcParaPedido, pedPatch, aprovarPedido, mrp, mrpPedido, opsDoPedido, reservado, opFaltas, reservarOP, planejarPedido, gerarCompras,
    liberarOP, registrarCorte, apontar, avancarOP, inspecionar, cancelarOP, custoRealOP, saldoPedido, expedir, cancelarPedido, totalCompra, aprovarCompra, receberCompra,
    pagoFin, abertoFin, baixar, estornar, transferir, saldoContas, dre, fluxo, kpis, serieMensal, alertas, seedDemo, clearDemo, producaoDiaria, comprasPorForn, estoquePorTipo, agenda, saldoRolo, convRolo, rolosAtivos, cadastrarRolos, ajustarRolo, gerarLotes, SERVICOS, retOS, pendOS, valorOS, osAbertas, terKey, criarOS, retornoOS, ajusteOS, cancelarOS, indFaccao, taxaCIF, rentPedidos, rentAgrupada, propriaVsTerc, orcamentoAno, orcVsReal, salvarOrcamento, porCentro, comissoes, lancarComissao, reprogramarOP, restMin, progOP, diaUtil, diasEntre, needOP, pendenteCompra, bump,
    invalidate: () => { stCache = null; } };
})();
if (typeof module !== 'undefined') module.exports = Y;
