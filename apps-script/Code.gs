/**
 * Notas de Viagem – servidor de leitura (Google Apps Script)
 *
 * O app (GitHub Pages) chama este script quando há internet para:
 *  - consultar a NFC-e na SEFAZ pela URL do QR code (MS, PR, SP, MG, GO, MT e demais estados);
 *  - ler a foto da nota pela OpenAI quando a SEFAZ não responde ou a nota não tem QR;
 *  - guardar e restaurar backups no Google Drive de quem implantou o script.
 *
 * Configuração (Configurações do projeto > Propriedades do script):
 *  OPENAI_API_KEY   chave da API da OpenAI (obrigatória para ler fotos)
 *  OPENAI_MODEL     opcional; padrão gpt-5.4-mini
 *  LIMITE_DIA       opcional; leituras por pessoa por dia, padrão 80
 *  USUARIO_<nome>   um por pessoa autorizada; o valor é o código de acesso dela
 *                   (rode a função gerarCodigo para criar um código)
 */

const PASTA_BACKUP = 'Notas de Viagem – Backups';
const MODELO_PADRAO = 'gpt-5.4-mini';
const UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';

/* ===================== entrada ===================== */
function doGet() {
  return json_({ ok: true, app: 'notas-viagem', msg: 'Servidor ativo. Ele é usado pelo app Notas de Viagem.' });
}

function doPost(e) {
  try {
    const req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const usuario = autenticar_(req.codigo);
    if (!usuario) return json_({ ok: false, codigoErro: 'acesso', erro: 'Código de acesso inválido ou revogado. Confira em Premissas.' });
    switch (req.acao) {
      case 'ping':   return json_({ ok: true, usuario: usuario, openai: !!prop_('OPENAI_API_KEY') });
      case 'nota':   limitar_(usuario); return json_(lerNota_(req));
      case 'odometro': limitar_(usuario); return json_(lerOdometro_(req));
      case 'backup': return json_(salvarBackup_(usuario, req));
      case 'listar': return json_(listarBackups_(usuario));
      case 'baixar': return json_(baixarBackup_(usuario, req.id));
      default:       return json_({ ok: false, erro: 'Ação desconhecida.' });
    }
  } catch (err) {
    console.error(err && err.stack || err);
    return json_({ ok: false, codigoErro: err.codigo || 'servidor', erro: String(err.message || err) });
  }
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
function prop_(k) { return PropertiesService.getScriptProperties().getProperty(k); }
function erro_(msg, codigo) { const e = new Error(msg); e.codigo = codigo || 'servidor'; return e; }

/* ===================== acesso ===================== */
function autenticar_(codigo) {
  codigo = String(codigo || '').trim();
  if (codigo.length < 8) return null;
  const props = PropertiesService.getScriptProperties().getProperties();
  for (const k in props) {
    if (k.indexOf('USUARIO_') === 0 && String(props[k]).trim() === codigo) return k.slice(8);
  }
  return null;
}

function limitar_(usuario) {
  const limite = parseInt(prop_('LIMITE_DIA') || '80', 10);
  const hoje = Utilities.formatDate(new Date(), 'America/Sao_Paulo', 'yyyyMMdd');
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const sp = PropertiesService.getScriptProperties();
    const chave = 'USO_' + usuario;
    const [dia, n] = String(sp.getProperty(chave) || '').split(':');
    const usado = dia === hoje ? parseInt(n, 10) || 0 : 0;
    if (usado >= limite) throw erro_('Limite diário de leituras atingido (' + limite + '). Tente amanhã ou preencha os campos.', 'limite');
    sp.setProperty(chave, hoje + ':' + (usado + 1));
  } finally { lock.releaseLock(); }
}

/** Rode esta função no editor para criar um código de acesso. Veja o resultado em "Execução". */
function gerarCodigo() {
  const codigo = Utilities.getUuid().replace(/-/g, '').slice(0, 20);
  const url = ScriptApp.getService().getUrl() || '(implante o script como app da Web para ter a URL)';
  console.log('Novo código de acesso: ' + codigo);
  console.log('1) Em Configurações do projeto > Propriedades do script, adicione: USUARIO_<nome da pessoa> = ' + codigo);
  console.log('2) Link para configurar o app da pessoa:');
  console.log('   https://SEU-USUARIO.github.io/notas-viagem/#srv=' + encodeURIComponent(url) + '&cod=' + codigo);
}

/* ===================== leitura da nota ===================== */
function lerNota_(req) {
  const qr = String(req.qr || '').trim();
  const url = /^https?:\/\//i.test(qr) ? qr : '';
  let motivo = '';
  if (url) {
    try {
      const dados = consultarSefaz_(url, req.naturezas);
      if (dados) return { ok: true, fonte: 'sefaz', dados: dados };
      motivo = 'A SEFAZ não mostrou os dados da nota.';
    } catch (e) {
      motivo = String(e.message || e);
    }
  }
  if (req.imagem) {
    if (!prop_('OPENAI_API_KEY')) return { ok: true, msg: (motivo ? motivo + ' ' : '') + 'A leitura da foto não está configurada no servidor.' };
    return { ok: true, fonte: 'openai', dados: openaiImagem_(req.imagem, req.naturezas, req.chave) };
  }
  return { ok: true, precisaImagem: true, msg: motivo };
}

function consultarSefaz_(url, naturezas) {
  let html = baixar_(url);
  let dados = extrairHtml_(html);
  if (!completo_(dados)) {
    // algumas SEFAZ mostram a nota dentro de um iframe
    const ifr = html.match(/<iframe[^>]+src=["']([^"']+)["']/i);
    if (ifr) {
      const u2 = absoluta_(ifr[1].replace(/&amp;/g, '&'), url);
      try { html = baixar_(u2); const d2 = extrairHtml_(html); if (pontos_(d2) > pontos_(dados)) dados = d2; } catch (e) {}
    }
  }
  if (completo_(dados) && dados.itens.length) return dados;
  // layout diferente: a OpenAI lê o texto da página (barato, sem imagem)
  const texto = htmlParaTexto_(html);
  const pareceNota = /CNPJ/i.test(texto) && /\d+,\d{2}/.test(texto);
  if (pareceNota && prop_('OPENAI_API_KEY')) {
    const d = openaiTexto_(texto.slice(0, 20000), naturezas);
    if (d && d.valor_total && d.data) { d._via = 'texto'; return d; }
  }
  if (completo_(dados)) return dados;
  if (/captcha|recaptcha|hcaptcha/i.test(html)) throw erro_('A SEFAZ pediu verificação (captcha).');
  return null;
}

function baixar_(url) {
  const u = url.replace(/\|/g, '%7C').replace(/ /g, '%20');
  const r = UrlFetchApp.fetch(u, {
    muteHttpExceptions: true, followRedirects: true,
    headers: { 'User-Agent': UA, 'Accept': 'text/html,application/xhtml+xml', 'Accept-Language': 'pt-BR,pt;q=0.9' }
  });
  const code = r.getResponseCode();
  if (code >= 400) throw erro_('A SEFAZ respondeu com erro ' + code + '.');
  const bytes = r.getBlob();
  const ct = String((r.getHeaders()['Content-Type'] || r.getHeaders()['content-type'] || ''));
  let cs = (ct.match(/charset=([\w-]+)/i) || [])[1];
  if (!cs) { const head = bytes.getDataAsString('ISO-8859-1').slice(0, 3000); cs = (head.match(/charset=["']?([\w-]+)/i) || [])[1] || 'UTF-8'; }
  try { return bytes.getDataAsString(cs); } catch (e) { return bytes.getDataAsString('UTF-8'); }
}

function absoluta_(u, base) {
  if (/^https?:/i.test(u)) return u;
  const m = base.match(/^(https?:\/\/[^\/]+)(\/.*)?$/i);
  if (u.charAt(0) === '/') return m[1] + u;
  return base.replace(/[^\/]*$/, '') + u;
}

function htmlParaTexto_(html) {
  return String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(div|p|tr|li|h\d|table|td|th)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, function (m, n) { return String.fromCharCode(+n); })
    .replace(/[ \t\r]+/g, ' ').replace(/\n\s*/g, '\n').replace(/\n{2,}/g, '\n').trim();
}

function num_(s) { s = String(s || '').replace(/[^\d,.-]/g, ''); if (s.indexOf(',') >= 0) s = s.replace(/\./g, '').replace(',', '.'); const v = parseFloat(s); return isFinite(v) ? Math.round(v * 100) / 100 : 0; }
function limpo_(s) { return htmlParaTexto_(s).replace(/\s+/g, ' ').trim(); }

/** Leitor do DANFE NFC-e em HTML (layout usado pela maioria das SEFAZ) com reserva por texto. */
function extrairHtml_(html) {
  const txt = htmlParaTexto_(html);
  const out = { itens: [] };
  // itens: <span class="txtTit">DESCRIÇÃO</span> ... <span class="valor">9,99</span>
  const re = /<span[^>]*class=["']txtTit2?["'][^>]*>([\s\S]*?)<\/span>[\s\S]*?<span[^>]*class=["']valor["'][^>]*>([\s\S]*?)<\/span>/gi;
  let m;
  while ((m = re.exec(html)) && out.itens.length < 200) out.itens.push({ desc: limpo_(m[1]), valor: num_(limpo_(m[2])) });
  // emitente
  const topo = html.match(/class=["'][^"']*txtTopo[^"']*["'][^>]*>([\s\S]*?)<\//i);
  if (topo) out.estabelecimento = limpo_(topo[1]);
  const cnpj = txt.match(/CNPJ\s*:?\s*(\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2})/i);
  if (cnpj) out.cnpj = cnpj[1].replace(/\D/g, '');
  // endereço: linha após o CNPJ, terminando em ", Cidade, UF"
  const linhas = txt.split('\n');
  const iC = linhas.findIndex(function (l) { return /CNPJ/i.test(l); });
  for (let i = Math.max(0, iC); i >= 0 && i < Math.min(linhas.length, iC + 4); i++) {
    const a = linhas[i].match(/,\s*([A-Za-zÀ-ú' .-]{3,40}?)\s*,\s*([A-Z]{2})\s*$/);
    if (a) { out.cidade = a[1].trim(); out.uf = a[2]; break; }
  }
  if (!out.estabelecimento && iC > 0) out.estabelecimento = linhas[iC - 1].trim();
  // total
  const tot = txt.match(/Valor\s+a\s+pagar\s*R?\$?\s*:?\s*([\d.]+,\d{2})/i) || txt.match(/Valor\s+total\s*R?\$?\s*:?\s*([\d.]+,\d{2})/i) || txt.match(/Total\s*R?\$\s*:?\s*([\d.]+,\d{2})/i);
  if (tot) out.valor_total = num_(tot[1]);
  // emissão
  const em = txt.match(/Emiss[ãa]o\s*:?\s*(\d{2})\/(\d{2})\/(\d{4})\s*(?:-|às)?\s*(\d{2}):(\d{2})/i) || txt.match(/(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2}):\d{2}/);
  if (em) { out.data = em[3] + '-' + em[2] + '-' + em[1]; out.hora = em[4] + ':' + em[5]; }
  const ch = txt.replace(/\s/g, '').match(/\d{44}/);
  if (ch) out.chave_acesso = ch[0];
  out.tipo = 'NFC-e';
  out.legivel = true;
  return out;
}
function completo_(d) { return !!(d && d.valor_total && d.data && (d.cnpj || d.estabelecimento)); }
function pontos_(d) { return d ? ['valor_total', 'data', 'cnpj', 'estabelecimento', 'cidade'].filter(function (k) { return d[k]; }).length + (d.itens && d.itens.length ? 1 : 0) : 0; }

/* ===================== OpenAI ===================== */
const ESQUEMA = '{"tipo":"NFC-e|NFS-e|NF-e|recibo|outro","estabelecimento":"nome do estabelecimento, curto, preferindo o nome fantasia; sem LTDA/ME; capitalização normal","cidade":"cidade do estabelecimento","uf":"sigla","data":"AAAA-MM-DD (data de emissão)","hora":"HH:MM","valor_total":0.00,"valor_agua":0.00,"chave_acesso":"somente dígitos ou vazio","cnpj":"CNPJ do emitente/prestador, somente dígitos","natureza":"id","transporte_tipo":"","trajeto":"","itens":[{"desc":"descrição","valor":0.00}],"legivel":true,"observacao":""}';

function regras_(naturezas) {
  return 'Regras:\n' +
    '- valor_total: valor total pago da nota (número com ponto decimal).\n' +
    '- valor_agua: soma dos itens que são água mineral, com ou sem gás, inclusive água saborizada. NÃO conte refrigerantes, sucos, H2O, água tônica, água de coco nem bebidas energéticas. Se não houver, 0.\n' +
    '- itens: lista dos itens com o valor total de cada um (no máximo 40).\n' +
    '- natureza: escolha um destes ids: ' + (naturezas || '') + '. Refeições pelo horário: 05:00–09:59 café da manhã; 10:00–15:59 almoço; 16:00–04:59 jantar. Nota só com água = agua. Combustível em posto = comb. Produtos para o veículo (palheta, óleo, aditivo, lavagem, peças, serviços) = manut. Hospedagem = hosp. Estacionamento = estac. Táxi, Uber, ônibus, aéreo = transp, com transporte_tipo em Aéreo|Ônibus|Táxi|Uber e trajeto "Origem – Destino" se constar.\n' +
    '- Em hospedagem (DANFSe) use a data de emissão da nota, o nome do PRESTADOR e o município do prestador.\n' +
    '- legivel=false se não for possível ler o valor ou a data com segurança; explique em observacao (curta).';
}

function openaiImagem_(dataUrl, naturezas, chave) {
  const prompt = 'A imagem é a foto de um comprovante fiscal brasileiro de despesa de viagem (cupom NFC-e, DANFE, DANFSe de hospedagem, recibo ou similar).\n' +
    'Extraia os dados e responda SOMENTE com um objeto JSON com estas chaves:\n' + ESQUEMA + '\n' + regras_(naturezas) +
    (chave ? '\nA chave de acesso lida no QR code é ' + chave + '.' : '');
  return openai_([{ role: 'user', content: [
    { type: 'text', text: prompt },
    { type: 'image_url', image_url: { url: dataUrl, detail: 'high' } }
  ] }]);
}

/** Lê a quilometragem total do painel na foto do odômetro. */
function lerOdometro_(req) {
  const img = String(req.imagem || '');
  if (img.indexOf('data:image/') !== 0) throw erro_('Foto do odômetro não recebida.');
  const prompt = 'A imagem é a foto do painel de um carro ou caminhonete. Leia a quilometragem TOTAL do odômetro (ODO), em km.\n' +
    'Ignore o hodômetro parcial (TRIP, TRIP A, TRIP B), a autonomia, o consumo médio, a hora, a temperatura e o velocímetro.\n' +
    'Ignore casas decimais de odômetros mecânicos (o último dígito em cor diferente). ' +
    'Responda SOMENTE com um objeto JSON: {"km": número inteiro ou null, "legivel": true|false, "observacao": "curta, só se houver dúvida"}';
  const r = openai_([{ role: 'user', content: [
    { type: 'text', text: prompt },
    { type: 'image_url', image_url: { url: img, detail: 'high' } }
  ] }]);
  const km = parseInt(String(r && r.km != null ? r.km : '').replace(/\D/g, ''), 10);
  return { ok: true, km: km > 0 && r.legivel !== false ? km : null, observacao: String((r && r.observacao) || '').slice(0, 200) };
}

function openaiTexto_(texto, naturezas) {
  const prompt = 'O texto abaixo é a página de consulta pública de uma NFC-e (cupom fiscal eletrônico) de uma SEFAZ brasileira.\n' +
    'Extraia os dados e responda SOMENTE com um objeto JSON com estas chaves:\n' + ESQUEMA + '\n' + regras_(naturezas) +
    '\n\nTEXTO DA PÁGINA:\n' + texto;
  return openai_([{ role: 'user', content: prompt }]);
}

function openai_(messages) {
  const key = prop_('OPENAI_API_KEY');
  if (!key) throw erro_('OpenAI não configurada no servidor.', 'sem_openai');
  const body = { model: prop_('OPENAI_MODEL') || MODELO_PADRAO, messages: messages, response_format: { type: 'json_object' }, max_completion_tokens: 3000 };
  const r = UrlFetchApp.fetch('https://api.openai.com/v1/chat/completions', {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + key }, payload: JSON.stringify(body)
  });
  const code = r.getResponseCode();
  let j; try { j = JSON.parse(r.getContentText()); } catch (e) { throw erro_('OpenAI respondeu de forma inesperada (' + code + ').'); }
  if (code >= 400) throw erro_('OpenAI: ' + ((j.error && j.error.message) || ('erro ' + code)));
  const txt = j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
  try { return JSON.parse(txt); } catch (e) { throw erro_('OpenAI não devolveu os dados no formato esperado.'); }
}

/* ===================== backup no Drive ===================== */
function pastaUsuario_(usuario) {
  const raiz = (function () { const it = DriveApp.getFoldersByName(PASTA_BACKUP); return it.hasNext() ? it.next() : DriveApp.createFolder(PASTA_BACKUP); })();
  const it = raiz.getFoldersByName(usuario);
  return it.hasNext() ? it.next() : raiz.createFolder(usuario);
}

function salvarBackup_(usuario, req) {
  const nome = String(req.nome || 'backup.json').replace(/[\\\/:*?"<>|]/g, '_');
  const pasta = pastaUsuario_(usuario);
  if (req.fixo) { const it = pasta.getFilesByName(nome); while (it.hasNext()) it.next().setTrashed(true); }
  const f = pasta.createFile(Utilities.newBlob(String(req.conteudo || ''), 'application/json', nome));
  return { ok: true, id: f.getId() };
}

function listarBackups_(usuario) {
  const it = pastaUsuario_(usuario).getFiles(); const out = [];
  while (it.hasNext()) {
    const f = it.next(); if (!/\.json$/i.test(f.getName())) continue;
    out.push({ id: f.getId(), nome: f.getName(), t: f.getLastUpdated().getTime(),
      data: Utilities.formatDate(f.getLastUpdated(), 'America/Sao_Paulo', 'dd/MM/yyyy HH:mm'),
      tamanho: (f.getSize() / 1048576).toFixed(1).replace('.', ',') + ' MB' });
  }
  out.sort(function (a, b) { return b.t - a.t; });
  return { ok: true, arquivos: out.slice(0, 50) };
}

function baixarBackup_(usuario, id) {
  const f = DriveApp.getFileById(String(id || ''));
  const pasta = pastaUsuario_(usuario);
  const pais = f.getParents(); let dele = false;
  while (pais.hasNext()) if (pais.next().getId() === pasta.getId()) dele = true;
  if (!dele) throw erro_('Backup não encontrado.', 'acesso_arquivo');
  return { ok: true, conteudo: f.getBlob().getDataAsString('UTF-8') };
}

/* ===================== testes manuais (rode no editor) ===================== */
/** Cole a URL de um QR code de cupom real em TESTE_URL e rode para ver o que o servidor extrai. */
function testarSefaz() {
  const TESTE_URL = 'COLE_AQUI_A_URL_DO_QR_CODE';
  console.log(JSON.stringify(consultarSefaz_(TESTE_URL, 'almoco = Almoço; jantar = Jantar; comb = Combustível'), null, 2));
}
function testarOpenAI() {
  console.log(JSON.stringify(openai_([{ role: 'user', content: 'Responda com o JSON {"ok":true}' }])));
}
