// Carga de um ano de plano novo como PRINCIPAL; o que valia vai para a versao guardada
// (ver "Versoes do plano" no README). NAO faz parte do app: roda uma vez, colado na pagina
// aberta e com sessao (usa as funcoes dela: estado, salvar, MOTOR, VERSOES...).
//
// Um ano por vez. A primeira carga cria a versao; a do ano seguinte, com o MESMO idVersao,
// ACRESCENTA esse ano a ela (a versao passa a cobrir os dois) e estica a regra da taxa.
//
// Nenhum valor mora aqui nem pode vir para o repositorio: tudo chega em `p`.
//   p = { ano: "2031", letra: "B", principal: "A", em: "AAAA-MM-DD", nome, obs,
//         idVersao, idRegra      uuid fixos: rodar de novo nao duplica
//         inicio                 saldo de janeiro; null = vem da previsao de dezembro
//         celulas                { "nome da categoria": [12] }; quem nao vier fica ZERO no ano
//         taxa                   { cat: "Rendimentos", pct, janeiro: valor digitado | null }
//         editadas               opcional: celulas do ano mudadas no app DEPOIS da troca de
//                                plano, { "categoria": { "AAAA-MM-01": valor de antes | null } }.
//                                Na principal ficam como foram deixadas; na versao vale o de antes
//         base, esperado: [12]   de quanto a planilha parte e o fim de cada mes nela }
//
//   await cargaVersao(p, false)   so confere e conta o que faria -- obrigatorio antes de gravar
//   await cargaVersao(p, true)    grava: primeiro a versao (relida do banco), so depois o plano.
//                                 Recusa se algo mudou no banco desde a conferencia
//
// Para no primeiro erro, sem ter escrito nada antes de tudo conferir. So o ano `p.ano` muda.
window.cargaVersao = async function (p, gravar) {
  const log = [], diz = t => { log.push(t); };
  const falha = t => { throw new Error(t + " | " + log.join(" ; ")); };
  const EPS = 1e-6, CENTAVO = 0.005, f2 = v => v.toFixed(2);
  const reler = async () => { aplicarCarga(await buscarTudo()); reprojetar(); };
  if (disfarce) falha("modo discreto ligado");
  await reler();
  if (dadosTravados) falha("sem conexao");
  const meses = Array.from({ length: 12 }, (_, i) => p.ano + "-" + String(i + 1).padStart(2, "0") + "-01");
  const jan = meses[0], dez = meses[11], dezAntes = (+p.ano - 1) + "-12-01";
  const doAno = m => m.competencia.slice(0, 4) === p.ano;
  const maxDif = (a, b) => a.length === b.length ? a.reduce((m, x, i) => Math.max(m, Math.abs(x - b[i])), 0) : Infinity;
  const curva = ms => ms.flatMap(m => [m.saldoInicial, m.receitas, m.saidas, m.previsao]);
  const linhaV = () => estado.versoes.find(s => s.id === p.idVersao);
  const curvaV = v => curva(VERSOES.projetar(v, dadosMotor(), mesProj((+v.ano - 1) + "-12-01").previsao));
  const catPorNome = n => { const c = estado.categorias.filter(x => x.nome === n);
    if (c.length !== 1) falha("categoria " + n + ": " + c.length); return c[0]; };
  // o que NAO pode mudar: os meses antes do ano e as celulas de fora dele
  const mesesAntes = () => JSON.stringify(proj.filter(m => m.competencia < jan).map(m => [m.competencia, m.saldoInicial, m.previsao, m.realizado]));
  const celulasFora = () => JSON.stringify(Object.keys(estado.plano).filter(c => c < jan || c > dez).sort()
    .map(c => [c, Object.keys(estado.plano[c]).sort().map(k => [k, +estado.plano[c][k].valor])]));
  const m0 = mesesAntes(), c0 = celulasFora(), n0 = estado.simulacoes.length;
  if (proj.filter(doAno).length !== 12) falha("o ano nao esta inteiro no plano");
  // o que esta no banco agora: a gravacao so vale sobre o mesmo que a conferencia viu
  const retrato = JSON.stringify([Object.keys(estado.plano).sort().map(c => [c, Object.keys(estado.plano[c]).sort().map(k => [k, +estado.plano[c][k].valor])]),
    estado.regras.map(r => JSON.stringify(r)).sort(), estado.versoes.map(x => JSON.stringify(x)).sort(),
    Object.keys(estado.meses).sort().map(m => [m, estado.meses[m].saldo_inicial_override])]);
  if (gravar && cargaVersao.visto !== retrato) falha("algo mudou desde a conferencia, ou ela nao foi rodada: rode com false de novo");
  // [mes, categoria, valor de antes | null] do que foi mudado no app depois da troca de plano
  const editadas = Object.keys(p.editadas || {}).flatMap(n => Object.keys(p.editadas[n]).map(c => [c, catPorNome(n).id, p.editadas[n][c]]));
  const foiEditada = (c, k) => editadas.some(e => e[0] === c && e[1] === k);
  for (const [c, k] of editadas) if (!meses.includes(c) || !(estado.plano[c] || {})[k]) falha("celula editada que nao existe: " + c);

  // ---- 1. a versao guardada: a foto do ano como ele esta hoje, sozinha ou junto da que ja existe
  const velha = linhaV() ? VERSOES.daLinha(linhaV()) : null, cobre = velha ? VERSOES.anos(velha) : [];
  const jaTem = cobre.includes(p.ano);
  if (!velha && estado.versoes.some(s => VERSOES.anos(VERSOES.daLinha(s)).includes(p.ano))) falha("ja existe outra versao de " + p.ano);
  if (velha && !jaTem && cobre[cobre.length - 1] !== String(+p.ano - 1)) falha("a versao guardada nao termina no ano anterior");
  let v = velha, antigo = velha ? curvaV(velha) : null;
  if (!jaTem) {
    const antes = dadosMotor();                                            // sem o que foi mudado depois
    for (const [c, k, val] of editadas) { if (val === null) delete antes.plano[c][k]; else antes.plano[c][k] = val; }
    const foto = VERSOES.fotografar(antes, p.ano);
    // as linhas cruas do banco, para devolver o plano exatamente como era
    const cruas = { plano: meses.flatMap(c => Object.keys(estado.plano[c] || {}).filter(k => !foiEditada(c, k)).map(k => { const l = estado.plano[c][k];
                      return [c, k, +l.valor, l.origem || null, l.obs || null]; }))
                      .concat(editadas.filter(e => e[2] !== null).map(([c, k, val]) => [c, k, val, null, null])),
                    regras: estado.regras.filter(r => r.id !== p.idRegra && r.inicio <= dez && (!r.fim || r.fim >= jan)),
                    meses: Object.fromEntries(meses.map(c => [c, estado.meses[c] || null])) };
    if (!velha) v = Object.assign({ id: "v1", tipo: "versao", letra: p.letra, em: p.em,
      principal: { letra: p.principal, inicioEstimado: p.inicio } }, foto, { original: cruas });
    else {
      const n = velha.inicios.length, o = velha.original, junta = (a, b) => Object.fromEntries([...new Set(Object.keys(a).concat(Object.keys(b)))]
        .map(k => [k, (a[k] || Array(n).fill(0)).concat(b[k] || Array(12).fill(0))]));
      v = Object.assign({}, velha, { inicios: velha.inicios.concat(foto.inicios), celulas: junta(velha.celulas, foto.celulas),
        taxas: junta(velha.taxas, foto.taxas), original: {
          plano: o.plano.concat(cruas.plano), regras: o.regras.concat(cruas.regras.filter(r => !o.regras.some(x => x.id === r.id))),
          meses: Object.assign({}, o.meses || { [velha.ano + "-01-01"]: o.mes || null }, cruas.meses) } });
    }
    // prova: o plano de antes, remontado das linhas cruas, tem de dar os numeros da versao
    const o = v.original, dentro = c => VERSOES.anos(v).includes(c.slice(0, 4)), d = dadosMotor();
    for (const c of Object.keys(d.plano)) if (dentro(c)) d.plano[c] = {};
    for (const [c, k, val] of o.plano) (d.plano[c] = d.plano[c] || {})[k] = val;
    d.regras = d.regras.filter(r => r.id !== p.idRegra && !o.regras.some(x => x.id === r.id)).concat(o.regras);
    d.meses = Object.assign({}, d.meses);
    for (const c in o.meses) d.meses[c] = Object.assign({}, d.meses[c], { saldo_inicial_override: o.meses[c] ? o.meses[c].saldo_inicial_override : null });
    antigo = curva(MOTOR.projetar(d).filter(m => dentro(m.competencia)));
    const d1 = maxDif(curvaV(JSON.parse(JSON.stringify(v))), antigo);
    if (d1 > EPS) falha("a versao nao confere com o plano de antes: " + d1);
    if (velha && maxDif(curvaV(v).slice(0, 4 * velha.inicios.length), curvaV(velha)) > EPS) falha("os anos que ja estavam na versao mudaram");
  }
  diz("versao " + p.letra + (jaTem ? " ja guardada" : " confere com o plano de antes") + ": " +
    VERSOES.anos(v).map((a, i) => "fim de " + a + " " + f2(antigo[48 * i + 47])).join(", "));

  // ---- 2. o que muda no plano principal, conferido em memoria antes de gravar
  const planilha = {}, alvo = {};
  for (const c of estado.categorias) planilha[c.id] = Array(12).fill(0);   // fora da planilha = zero
  for (const n in p.celulas) planilha[catPorNome(n).id] = p.celulas[n];
  for (const k in planilha) alvo[k] = planilha[k].map((x, i) => foiEditada(meses[i], k) ? +estado.plano[meses[i]][k].valor : x);
  const rend = catPorNome(p.taxa.cat), digita = p.taxa.janeiro !== null && p.taxa.janeiro !== undefined;
  if (meses.slice(digita ? 1 : 0).some(c => estado.plano[c] && estado.plano[c][rend.id])) falha("ha valor digitado em " + p.taxa.cat);
  if (p.inicio === null && INICIO.fixado(estado.meses[jan])) falha("janeiro de " + p.ano + " tem inicio fixado");
  const linhas = [];
  for (const c of estado.categorias) meses.forEach((comp, i) => {
    if ((mesProj(comp).parcelas[c.id] || []).length) falha("ha compromisso parcelado em " + c.nome + " " + comp);
    if (c.id === rend.id && !(digita && i === 0)) return;                  // aqui quem calcula e a taxa
    const quer = c.id === rend.id ? p.taxa.janeiro : alvo[c.id][i];
    const cel = estado.plano[comp] && estado.plano[comp][c.id];
    // nao mexe na celula que ja da o valor certo, nem cria zero onde nenhuma regra poe valor
    if (cel ? +cel.valor === quer : quer === 0 && !MOTOR.regraDoMes(estado.regras, c.id, comp)) return;
    linhas.push({ competencia: comp, category_id: c.id, valor: quer, origem: "manual", obs: p.obs });
  });
  const tem = estado.regras.find(r => r.id === p.idRegra);
  if (tem && (tem.category_id !== rend.id || +tem.percentual !== p.taxa.pct || tem.ativo === false)) falha("a regra da taxa mudou: use outro idRegra");
  const regra = { id: p.idRegra, category_id: rend.id, tipo: "pct_saldo", valor: null, percentual: p.taxa.pct, mes: null,
                  inicio: tem && tem.inicio < jan ? tem.inicio : jan, fim: tem && tem.fim > dez ? tem.fim : dez,
                  reajuste_pct: null, reajuste_mes: null, obs: p.obs, ativo: true };
  // a conta da planilha feita aqui, sem o motor: serve para provar os dois
  const conta = (base, valores) => { let s = base; return meses.map((_, i) => {
    const fluxo = estado.categorias.reduce((x, c) => c.id === rend.id ? x : x + (c.tipo === "receita" ? 1 : -1) * valores[c.id][i], 0);
    return (s += fluxo + (digita && i === 0 ? p.taxa.janeiro : s * p.taxa.pct)); }); };
  const dB = maxDif(conta(p.base, planilha), p.esperado);
  if (dB > CENTAVO) falha("os valores lidos nao refazem a planilha: " + dB);
  const parte = p.inicio === null ? mesProj(dezAntes).previsao : p.inicio, esperado = conta(parte, alvo);
  const d = dadosMotor();
  for (const l of linhas) d.plano[l.competencia] = Object.assign({}, d.plano[l.competencia], { [l.category_id]: l.valor });
  d.regras = d.regras.filter(r => r.id !== p.idRegra).concat([regra]);
  if (p.inicio !== null) d.meses = Object.assign({}, d.meses, { [jan]: Object.assign({}, d.meses[jan], { saldo_inicial_override: p.inicio }) });
  const dP = maxDif(MOTOR.projetar(d).filter(doAno).map(m => m.previsao), esperado);
  if (dP > CENTAVO) falha("a previa do plano novo nao confere: " + dP);
  const porCat = {};
  for (const l of linhas) porCat[l.category_id] = (porCat[l.category_id] || 0) + 1;
  diz("a gravar: " + linhas.length + " celulas (" + estado.categorias.filter(c => porCat[c.id]).map(c => c.nome + " " + porCat[c.id]).join(", ") + ")");
  for (const [c, k, val] of editadas) diz("mantida como esta: " + estado.categorias.find(x => x.id === k).nome + " " + c.slice(0, 7) + " " +
    estado.plano[c][k].valor + " (na planilha " + planilha[k][meses.indexOf(c)] + ", na versao " + p.letra + " " + (val === null ? "sem valor" : val) + ")");
  diz("taxa " + (tem ? "esticada" : "nova") + ": de " + regra.inicio.slice(0, 7) + " a " + regra.fim.slice(0, 7));
  diz("previa de " + p.ano + ": parte de " + f2(parte) + (Math.abs(parte - p.base) < CENTAVO ? ", igual a planilha" : ", a planilha parte de " + f2(p.base)) +
    ", termina em " + f2(esperado[11]) + ", dif max " + dP.toExponential(1));
  if (!gravar) { cargaVersao.visto = retrato; return log; }
  cargaVersao.visto = null;

  // ---- 3. grava: primeiro a versao guardada (relida e conferida), so depois o plano
  if (!jaTem) {
    await salvar("fin_simulations", { id: p.idVersao, nome: p.nome, alteracoes: [v] }, "id");
    await reler();
    if (!linhaV()) falha("a versao nao voltou do banco");
    const d2 = maxDif(curvaV(VERSOES.daLinha(linhaV())), antigo);
    if (d2 > EPS) falha("a versao lida do banco nao confere: " + d2);
    diz("versao " + p.letra + " guardada, relida e conferida");
  }
  if (linhas.length) {
    const r = await salvar("fin_plan", linhas, "user_id,competencia,category_id");
    if (!r || r.length !== linhas.length) falha("celulas gravadas: " + (r ? r.length : r));
  }
  const rg = await salvar("fin_rules", regra, "id");
  if (!rg || rg.length !== 1) falha("a regra nao gravou");
  if (p.inicio !== null && !(await definirMes(jan, { saldo_inicial_override: p.inicio }))) falha("o inicio de janeiro nao gravou");

  // ---- 4. confere tudo relido do banco
  await reler();
  const a = proj.filter(doAno), dA = maxDif(a.map(m => m.previsao), esperado);
  if (dA > CENTAVO) falha("o plano gravado nao confere: " + dA);
  if (Math.abs(a[0].saldoInicial - parte) > EPS) falha("inicio de janeiro: " + a[0].saldoInicial);
  if (maxDif(curvaV(VERSOES.daLinha(linhaV())), antigo) > EPS) falha("a versao guardada mudou");
  if (mesesAntes() !== m0) falha("mudou mes antes de " + p.ano);
  if (celulasFora() !== c0) falha("mudou celula fora de " + p.ano);
  if (estado.simulacoes.length !== n0) falha("a lista de simulacoes mudou");
  diz("gravado: principal de " + p.ano + " comeca " + f2(a[0].saldoInicial) + " e termina " + f2(a[11].previsao) + ", dif max " + dA.toExponential(1));
  diz("versao " + p.letra + " intacta; meses antes de " + p.ano + " e celulas de fora do ano iguais");
  render();
  return log;
};
