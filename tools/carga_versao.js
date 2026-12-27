// Carga de um plano novo como PRINCIPAL de um ano; o que valia vira a versao guardada
// (ver "Versoes do plano de um ano" no README). NAO faz parte do app: roda uma vez, colado
// na pagina aberta e com sessao (usa as funcoes dela: estado, salvar, MOTOR, VERSOES...).
//
// Nenhum valor mora aqui nem pode vir para o repositorio: tudo chega em `p`.
//   p = { ano: "2031", letra: "B", principal: "A", em: "AAAA-MM-DD", nome,
//         idVersao, idRegra (uuid fixos: rodar de novo nao duplica), obs,
//         inicio (saldo de janeiro), celulas: { "nome da categoria": [12] },
//         taxa: { cat: "Rendimentos", pct, janeiro }, esperado: [12] (fim de cada mes na planilha) }
// Categoria fora de `celulas` fica ZERO no ano. Janeiro da `taxa` entra digitado; de fevereiro
// em diante vale a regra de % do saldo inicial.
//
//   await cargaVersao(p, false)   so confere e conta o que faria -- rodar sempre antes
//   await cargaVersao(p, true)    grava: primeiro a versao (relida do banco), so depois o plano
//
// Para no primeiro erro, sem ter escrito nada antes de tudo conferir. Os anos anteriores e as
// celulas dos seguintes nao mudam; o ano seguinte so parte do novo dezembro.
window.cargaVersao = async function (p, gravar) {
  const log = [], diz = t => { log.push(t); };
  const falha = t => { throw new Error(t + " | " + log.join(" ; ")); };
  const EPS = 1e-6;
  const reler = async () => { aplicarCarga(await buscarTudo()); reprojetar(); };
  if (disfarce) falha("modo discreto ligado");
  await reler();
  if (dadosTravados) falha("sem conexao");
  const meses = Array.from({ length: 12 }, (_, i) => p.ano + "-" + String(i + 1).padStart(2, "0") + "-01");
  const jan = meses[0], doAno = m => m.competencia.slice(0, 4) === p.ano;
  const linhaV = () => estado.versoes.find(s => s.id === p.idVersao);
  const saldoAntes = () => mesProj((+p.ano - 1) + "-12-01").previsao;
  const curvaV = v => curva(VERSOES.projetar(v, dadosMotor(), saldoAntes()));
  const maxDif = (a, b) => a.length === b.length ? a.reduce((m, x, i) => Math.max(m, Math.abs(x - b[i])), 0) : Infinity;
  const curva = ms => ms.flatMap(m => [m.saldoInicial, m.receitas, m.saidas, m.previsao]);
  const catPorNome = n => { const c = estado.categorias.filter(x => x.nome === n);
    if (c.length !== 1) falha("categoria " + n + ": " + c.length); return c[0]; };
  const foraAntes = () => JSON.stringify(proj.filter(m => m.competencia < jan).map(m => [m.competencia, m.saldoInicial, m.previsao, m.realizado]));
  const celDepois = () => JSON.stringify(Object.keys(estado.plano).filter(c => c > meses[11]).sort()
    .map(c => [c, Object.keys(estado.plano[c]).sort().map(k => [k, +estado.plano[c][k].valor])]));
  const f0 = foraAntes(), c0 = celDepois(), n0 = estado.simulacoes.length;

  // ---- 1. a foto do que vale hoje
  const jaTem = linhaV();
  if (!jaTem && estado.versoes.some(s => VERSOES.daLinha(s).ano === p.ano)) falha("ja existe outra versao de " + p.ano);
  let v = jaTem ? VERSOES.daLinha(jaTem) : null;
  const oficial = curva(proj.filter(doAno));
  if (oficial.length !== 48) falha("o ano nao esta inteiro no plano");
  if (!v) {
    v = Object.assign({ id: "v1", tipo: "versao", letra: p.letra, em: p.em,
      principal: { letra: p.principal, inicioEstimado: p.inicio } }, VERSOES.fotografar(dadosMotor(), p.ano), {
      original: { plano: meses.flatMap(c => Object.keys(estado.plano[c] || {}).map(k => { const l = estado.plano[c][k];
                    return [c, k, +l.valor, l.origem || null, l.obs || null]; })),
                  regras: estado.regras.filter(r => r.inicio <= meses[11] && (!r.fim || r.fim >= jan)),
                  mes: estado.meses[jan] || null } });
    const d1 = maxDif(curvaV(JSON.parse(JSON.stringify(v))), oficial);
    if (d1 > EPS) falha("a foto nao confere: " + d1);
    diz("foto confere com o plano de hoje, fim " + oficial[47].toFixed(2));
  } else diz("versao " + p.letra + " ja estava guardada, fim " + curvaV(v)[47].toFixed(2));

  // ---- 2. o que muda no plano principal, conferido em memoria antes de gravar
  const alvo = {};
  for (const c of estado.categorias) alvo[c.id] = Array(12).fill(0);       // fora da planilha = zero
  for (const n in p.celulas) alvo[catPorNome(n).id] = p.celulas[n];
  const rend = catPorNome(p.taxa.cat);
  if (meses.slice(1).some(c => estado.plano[c] && estado.plano[c][rend.id])) falha("ha valor digitado em " + p.taxa.cat + " depois de janeiro");
  const linhas = [];
  for (const c of estado.categorias) meses.forEach((comp, i) => {
    if ((mesProj(comp).parcelas[c.id] || []).length) falha("ha compromisso parcelado em " + c.nome + " " + comp);
    if (c.id === rend.id && i > 0) return;                                 // fevereiro em diante = a taxa
    const quer = c.id === rend.id ? p.taxa.janeiro : alvo[c.id][i];
    const cel = estado.plano[comp] && estado.plano[comp][c.id];
    // nao mexe na celula que ja da o valor certo, nem cria zero onde nenhuma regra poe valor
    if (cel ? +cel.valor === quer : quer === 0 && !MOTOR.regraDoMes(estado.regras, c.id, comp)) return;
    linhas.push({ competencia: comp, category_id: c.id, valor: quer, origem: "manual", obs: p.obs });
  });
  const regra = { id: p.idRegra, category_id: rend.id, tipo: "pct_saldo", valor: null, percentual: p.taxa.pct, mes: null,
                  inicio: jan, fim: meses[11], reajuste_pct: null, reajuste_mes: null, obs: p.obs, ativo: true };
  const d = dadosMotor();
  for (const l of linhas) d.plano[l.competencia] = Object.assign({}, d.plano[l.competencia], { [l.category_id]: l.valor });
  d.regras = d.regras.filter(r => r.id !== p.idRegra).concat([regra]);
  d.meses = Object.assign({}, d.meses, { [jan]: Object.assign({}, d.meses[jan], { saldo_inicial_override: p.inicio }) });
  const previa = MOTOR.projetar(d), dP = maxDif(previa.filter(doAno).map(m => m.previsao), p.esperado);
  if (dP > 0.005) falha("a previa do plano novo nao confere com a planilha: " + dP);
  const porCat = {};
  for (const l of linhas) porCat[l.category_id] = (porCat[l.category_id] || 0) + 1;
  diz("a gravar: " + linhas.length + " celulas (" + estado.categorias.filter(c => porCat[c.id]).map(c => c.nome + " " + porCat[c.id]).join(", ") + ")");
  diz("previa da principal: fim " + previa.filter(doAno)[11].previsao.toFixed(2) + ", dif max " + dP.toExponential(1));
  if (!gravar) return log;

  // ---- 3. grava: primeiro a versao guardada (relida e conferida), so depois o plano
  if (!jaTem) {
    await salvar("fin_simulations", { id: p.idVersao, nome: p.nome, alteracoes: [v] }, "id");
    await reler();
    if (!linhaV()) falha("a versao nao voltou do banco");
    const d2 = maxDif(curvaV(VERSOES.daLinha(linhaV())), oficial);
    if (d2 > EPS) falha("a versao lida do banco nao confere: " + d2);
    diz("versao " + p.letra + " guardada, relida e conferida");
  }
  const b0 = curvaV(VERSOES.daLinha(linhaV()));
  if (linhas.length) {
    const r = await salvar("fin_plan", linhas, "user_id,competencia,category_id");
    if (!r || r.length !== linhas.length) falha("celulas gravadas: " + (r ? r.length : r));
  }
  const rg = await salvar("fin_rules", regra, "id");
  if (!rg || rg.length !== 1) falha("a regra nao gravou");
  if (!(await definirMes(jan, { saldo_inicial_override: p.inicio }))) falha("o inicio de janeiro nao gravou");

  // ---- 4. confere tudo relido do banco
  await reler();
  const a = proj.filter(doAno), dA = maxDif(a.map(m => m.previsao), p.esperado);
  if (dA > 0.005) falha("o plano gravado nao confere com a planilha: " + dA);
  if (a[0].saldoInicial !== p.inicio) falha("inicio de janeiro: " + a[0].saldoInicial);
  if (maxDif(curvaV(VERSOES.daLinha(linhaV())), b0) > EPS) falha("a versao guardada mudou");
  if (foraAntes() !== f0) falha("mudou mes antes de " + p.ano);
  if (celDepois() !== c0) falha("mudou celula depois de " + p.ano);
  if (estado.simulacoes.length !== n0) falha("a lista de simulacoes mudou");
  diz("gravado: principal comeca " + a[0].saldoInicial.toFixed(2) + " e termina " + a[11].previsao.toFixed(2) + ", dif max " + dA.toExponential(1));
  diz("versao " + p.letra + " intacta, fim " + b0[47].toFixed(2));
  diz("antes de " + p.ano + ": igual; celulas depois de " + p.ano + ": iguais");
  diz("fim do horizonte: " + proj[proj.length - 1].competencia + " " + proj[proj.length - 1].previsao.toFixed(2));
  render();
  return log;
};
