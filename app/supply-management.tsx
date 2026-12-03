import { useEffect, useMemo, useRef, useState } from 'react';
import { readWorkbook } from '@/lib/xlsx-read';
import { AlertCircle, Clock3, ChevronDown, FileSpreadsheet, RefreshCw, Truck, Upload } from 'lucide-react';
import TableViewport from '@/components/table-viewport';
import { requestJson } from '@/lib/api';
import { parseMb51Rows, tableFromText } from '@/lib/dossie';
import { emptySupply, parseSupplyRequests, RECEIPT_LABELS, supplyManagement, validateSupply, type ManagementItem, type SupplyData, type SupplySnapshot } from '@/lib/supply-audit';
import { PROJECT_ROLE_LABELS, type StockProjectsReport } from '@/lib/stock-projects';

const fmt = (n: number | null | undefined) => n === null || n === undefined ? '—' : n.toLocaleString('pt-BR', { maximumFractionDigits: 3 });
const money = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const date = (value: string) => value ? value.split('-').reverse().join('/') : '—';
const LABELS = { over: 'Acima do solicitado', surplus: 'Saldo além da montagem', review: 'Conferir dados', pending: 'Entrega pendente', clear: 'Sem desvio identificado' };

export default function SupplyManagement({ report, analyzedAt, stockReadAt, busy, onAuditChange }: { report: StockProjectsReport | null; analyzedAt?: string; stockReadAt?: string; busy: boolean; onAuditChange: (data: SupplyData | null) => void }) {
 const [data, setData] = useState<SupplyData>(emptySupply), [saved, setSaved] = useState<SupplySnapshot | null>(null);
 const [canEdit, setCanEdit] = useState(false), [ready, setReady] = useState(false), [dirty, setDirty] = useState(false);
 const [error, setError] = useState(''), [working, setWorking] = useState(''), [notice, setNotice] = useState('');
 const [origin, setOrigin] = useState('2000'), [dateOrder, setDateOrder] = useState<'dmy' | 'mdy'>('dmy'), [decimal, setDecimal] = useState<'comma' | 'dot'>('comma');
 const [filter, setFilter] = useState('attention'), [query, setQuery] = useState(''), [page, setPage] = useState(0);
 const requestsInput = useRef<HTMLInputElement>(null), movementsInput = useRef<HTMLInputElement>(null), mounted = useRef(true);
 async function reload() {
  setWorking('Carregando conferência salva…'); setError('');
  try {
   const response = await requestJson('/api/supply-audit');
   if (!mounted.current) return;
   setSaved(response.audit || null); setData(response.audit || emptySupply()); setCanEdit(response.canEdit === true); setReady(true); setDirty(false); setPage(0);
  } catch (e) { if (mounted.current) setError((e as Error).message); }
  finally { if (mounted.current) setWorking(''); }
 }
 useEffect(() => { mounted.current = true; void reload(); return () => { mounted.current = false; }; }, []);
 // The portal's manual refresh also reloads the shared evidence. Keep an
 // administrator's pending import intact while stock is being refreshed.
 useEffect(() => { if(analyzedAt&&!dirty&&!working)void reload(); }, [analyzedAt]);
 useEffect(() => { onAuditChange(ready ? data : null); }, [data, ready, onAuditChange]);
 const management = useMemo(() => supplyManagement(report, ready ? data : null), [report, data, ready]);
 const filtered = useMemo(() => management.items.filter(item => (filter === 'all' || (filter === 'attention' ? item.priority !== 'clear' : filter === 'surplus' ? (item.stock?.returnQty || 0) > 0 : filter==='review'?management.review.includes(item):filter==='pending'?management.pending.includes(item):item.priority === filter)) && `${item.material} ${item.description} ${item.receipts.map(row => row.origin).join(' ')} ${item.stock?.uses.map(use => use.label).join(' ') || ''}`.toLowerCase().includes(query.trim().toLowerCase())), [management, filter, query]);
 const pages = Math.max(1, Math.ceil(filtered.length / 20)), current = Math.min(page, pages - 1);
 const overValue = management.over.reduce((sum, item) => sum + (item.receiptValue || 0), 0), surplusValue = management.surplus.reduce((sum, item) => sum + (item.stock?.returnValue || 0), 0);
 const overUnpriced=management.over.filter(item=>item.receiptValue===null).length,surplusUnpriced=management.surplus.filter(item=>item.stock?.returnValue===null).length;
 function edit(change: Partial<SupplyData>) { setData(current => ({ ...current, ...change, confirmed: false })); setDirty(true); setNotice(''); setPage(0); }
 async function readFile(file: File, kind: 'requests' | 'movements') {
  if (file.size > 15_000_000) { setError('Use arquivos de até 15 MB.'); return; }
  setWorking('Lendo arquivo…'); setError(''); setNotice('');
  try {
   let matrix: unknown[][];
   if (/\.txt$/i.test(file.name)) matrix = tableFromText(await file.text());
   else {
    const x = await import('xlsx'), book = await readWorkbook(await file.arrayBuffer(), { dense: true });
    const candidates: unknown[][][] = book.SheetNames.map(name => x.utils.sheet_to_json(book.Sheets[name], { header: 1, defval: null }) as unknown[][]);
    const valid = candidates.flatMap(rows => {
     try { return [kind === 'requests' ? { rows, value: parseSupplyRequests(rows, origin) } : { rows, value: parseMb51Rows(rows, { dateOrder, decimal }) }]; } catch { return []; }
    });
    if (valid.length !== 1) throw Error(valid.length ? 'Há mais de uma aba compatível. Deixe somente a aba que corresponde à conferência.' : 'Nenhuma aba compatível. Confira as colunas e o formato do arquivo.');
    matrix = valid[0].rows;
   }
   if (kind === 'requests') {
    const requests = parseSupplyRequests(matrix, origin);
    edit({ requests, requestSource: file.name }); setNotice(`${requests.length} linhas de solicitação carregadas. Confira o período e salve para compartilhar.`);
   } else {
    const parsed = parseMb51Rows(matrix, { dateOrder, decimal });
    if (parsed.warnings.length) throw Error(parsed.warnings.join(' '));
    const dated = parsed.movements.map(row => row.postingDate).filter(Boolean).sort();
    edit({ movements: parsed.movements, movementSource: file.name, ...(!data.from && dated.length ? { from: dated[0], to: dated.at(-1)! } : {}) });
    setNotice(`${parsed.movements.length} lançamentos carregados; ${parsed.duplicates} duplicatas removidas. Confira as datas antes de salvar.`);
   }
  } catch (e) { setError((e as Error).message); }
  finally { setWorking(''); if (requestsInput.current) requestsInput.current.value = ''; if (movementsInput.current) movementsInput.current.value = ''; }
 }
 async function save() {
  setError(''); setWorking('Salvando conferência…');
  try {
   const safe = validateSupply(data), response = await requestJson('/api/supply-audit', { version: saved?.version ?? 'new', data: safe }, 60_000);
   setSaved(response.audit); setData(response.audit); setDirty(false); setNotice('Conferência salva. Os demais usuários podem consultar os mesmos documentos.');
  } catch (e) { setError((e as Error).message); }
  finally { setWorking(''); }
 }
 async function template() {
  const x = await import('xlsx'), book = x.utils.book_new();
  x.utils.book_append_sheet(book, x.utils.aoa_to_sheet([['Material', 'Descrição', 'Unidade', 'Quantidade solicitada', 'Origem', 'Solicitação', 'Data']]), 'Solicitacoes');
  x.utils.book_append_sheet(book, x.utils.aoa_to_sheet([['Como preencher'], ['Uma linha por material da solicitação; quantidade zero significa que o item não foi solicitado. Ausência de linha significa sem solicitação vinculada.'], ['Preencha Origem (2000, 1500 ou outro depósito); o destino desta conferência é 7000, centro BR02.'], ['Inclua todas as solicitações do período; informe a referência para rastrear o pedido. Datas opcionais no formato DD/MM/AAAA.'], ['A nova importação substitui o arquivo anterior. Não importe saldos nem consumo como quantidade solicitada.']]), 'Instrucoes');
  x.writeFile(book, 'Modelo_Solicitacoes_7000.xlsx');
 }
 return <section className="supply-dashboard" aria-label="Visão gerencial de excessos" aria-busy={busy||!!working}>
  <div className="supply-heading"><div><p className="eyebrow">CONTROLE DE EXCESSOS</p><h3>O que exige ação</h3><p>Entrega acima do pedido e estoque além da montagem, com evidências separadas.</p></div><span className="supply-saved-state">{dirty ? 'Prévia local · ainda não compartilhada' : saved ? `Conferência salva em ${new Date(saved.updatedAt).toLocaleString('pt-BR')}` : 'Solicitações ainda não vinculadas'}</span></div>
  <div className="supply-metrics">
   <button className="supply-critical" onClick={() => { setFilter('over'); setPage(0); }}><AlertCircle size={19}/><span>Acima do solicitado</span><strong>{management.receipts.ready ? fmt(management.over.length) : '—'}</strong><small>{management.receipts.ready ? overUnpriced&&overUnpriced===management.over.length?'Valor não disponível':`${money(overValue)} estimados${overUnpriced?` · ${overUnpriced} materiais sem preço`:''}` : 'Importe as solicitações e a MB51 das entregas'}</small></button>
   <button className="supply-surplus" onClick={() => { setFilter('surplus'); setPage(0); }}><Truck size={19}/><span>Saldo além da montagem</span><strong>{report ? fmt(management.surplus.length) : '—'}</strong><small>{report ? surplusUnpriced&&surplusUnpriced===management.surplus.length?'Valor não disponível':`${money(surplusValue)} em saldo excedente${surplusUnpriced?` · ${surplusUnpriced} materiais sem preço`:''}` : 'Atualize a análise do saldo 7000'}</small></button>
   <button className="supply-review" onClick={() => { setFilter('review'); setPage(0); }}><FileSpreadsheet size={19}/><span>Conferir dados</span><strong>{fmt(management.review.length)}</strong><small>Documentos, solicitação ou necessidade não confirmados</small></button>
   <button className="supply-pending" onClick={() => { setFilter('pending'); setPage(0); }}><Clock3 size={19}/><span>Entrega pendente</span><strong>{management.receipts.ready ? fmt(management.pending.length) : '—'}</strong><small>Quantidade solicitada ainda não recebida no período</small></button>
  </div>
  <p className="supply-rule">Os valores de entrega excedente e saldo excedente podem representar o mesmo material; não devem ser somados. A origem de uma sobra atual depende da comprovação pelas transferências.</p>
  {busy&&report&&<p className="notice" role="status">Atualizando a análise. Os números visíveis são da leitura anterior.</p>}
  {error && <div className="notice danger" role="alert">{error}<button disabled={!!working} onClick={reload}>Recarregar conferência salva</button></div>}
  {working && <p className="stock-plan-status" role="status"><RefreshCw size={14} className="spin"/>{working}</p>}
  {notice && <p className="stock-plan-status" role="status">{notice}</p>}
  <details className="supply-imports" open={!saved && ready && canEdit ? true : undefined}>
   <summary><Upload size={16}/>Solicitações e comprovantes de entrega<ChevronDown size={15}/></summary>
   <div>
    <p>Compare o total solicitado com as transferências líquidas para o 7000 no mesmo período, por material, unidade e depósito de origem. Importar outro arquivo substitui a base anterior.</p>
    <p><b>Solicitações:</b> {data.requestSource || 'Não importadas'} · {fmt(data.requests.length)} linhas<br/><b>Transferências:</b> {data.movementSource || 'Não importadas'} · {fmt(data.movements.length)} lançamentos</p>
    {canEdit && ready ? <>
     <div className="supply-import-controls">
      <label>Origem quando não houver coluna<input aria-label="Origem padrão das solicitações" value={origin} disabled={!!working} maxLength={10} onChange={e => setOrigin(e.target.value.toUpperCase())}/></label>
      <label>Datas da MB51<select disabled={!!working} value={dateOrder} onChange={e => setDateOrder(e.target.value as 'dmy' | 'mdy')}><option value="dmy">Dia / mês / ano</option><option value="mdy">Mês / dia / ano</option></select></label>
      <label>Decimal da MB51<select disabled={!!working} value={decimal} onChange={e => setDecimal(e.target.value as 'comma' | 'dot')}><option value="comma">Vírgula decimal (Brasil)</option><option value="dot">Ponto decimal (EUA)</option></select></label>
     </div>
     <div className="stock-projects-actions"><button disabled={!!working} onClick={() => void template()}>Baixar modelo de solicitações</button><button disabled={!!working} onClick={() => requestsInput.current?.click()}>Importar solicitações Excel</button><button disabled={!!working} onClick={() => movementsInput.current?.click()}>Importar MB51 de transferências</button></div>
     <input ref={requestsInput} type="file" hidden aria-label="Arquivo de solicitações" accept=".xlsx,.xls,.csv" onChange={e => e.target.files?.[0] && void readFile(e.target.files[0], 'requests')}/>
     <input ref={movementsInput} type="file" hidden aria-label="Arquivo MB51 de transferências" accept=".xlsx,.xls,.csv,.txt" onChange={e => e.target.files?.[0] && void readFile(e.target.files[0], 'movements')}/>
     <p className="supply-rule">Na MB51, inclua as linhas de saída e entrada dos depósitos, material, unidade, centro, movimento 311/312, documento, ano, item e data de lançamento. Outros movimentos de transferência ficam em Conferir documentos. Consumo 261/262 não comprova recebimento.</p>
     <div className="supply-period"><label>Início<input type="date" aria-label="Início da conferência de entregas" value={data.from} disabled={!!working} onChange={e => edit({ from: e.target.value })}/></label><label>Fim<input type="date" aria-label="Fim da conferência de entregas" value={data.to} disabled={!!working} onChange={e => edit({ to: e.target.value })}/></label></div>
     <label className="supply-confirm"><input type="checkbox" checked={data.confirmed} disabled={!!working || !data.requests.length || !data.movements.length} onChange={e => { setData(current => ({ ...current, confirmed: e.target.checked })); setDirty(true); }}/><span>Confirmei que os arquivos incluem todas as solicitações e transferências deste período para o 7000, centro BR02.</span></label>
     <div className="stock-projects-actions"><button className="primary" disabled={!!working || !dirty || !data.confirmed} onClick={save}>Salvar conferência compartilhada</button><button disabled={!!working} onClick={() => { if (!dirty || confirm('Descartar a prévia local e recarregar a conferência salva?')) void reload(); }}>Recarregar dados salvos</button></div>
    </> : <p>O administrador pode importar as solicitações e a MB51 para compartilhar a conferência.</p>}
   </div>
  </details>
  <div className="supply-context"><span>Entregas: {management.receipts.ready ? `${date(data.from)} a ${date(data.to)}` : 'Sem período confirmado'}</span><span>Saldo 7000: {stockReadAt ? new Date(stockReadAt).toLocaleString('pt-BR') : 'Aguardando atualização'}</span><span>Projetos: {report ? fmt(report.projects.filter(project => project.role !== 'excluded').length) : '—'}</span></div>
  {report&&<div className="supply-project-scope">{report.projects.filter(project=>project.role!=='excluded').map(project=><span key={project.id}>{project.label} · {PROJECT_ROLE_LABELS[project.role]}</span>)}</div>}
  {report&&!report.projects.some(project=>project.role!=='excluded')&&<p className="notice">Nenhum projeto segura saldo: todo o 7000 aparecerá para devolução.</p>}
  {management.receipts.unresolved > 0 && <p className="notice" role="status">{management.receipts.unresolved} lançamentos têm comprovação incompleta. Os materiais envolvidos não recebem conclusão de excesso de entrega.</p>}
  {management.receipts.outsidePlant > 0 && <p className="supply-rule">{management.receipts.outsidePlant} lançamentos de outros centros ficaram fora da conferência BR02.</p>}
  <div className="supply-toolbar"><label>Prioridade<select aria-label="Prioridade gerencial" value={filter} onChange={e => { setFilter(e.target.value); setPage(0); }}><option value="attention">Materiais que exigem ação</option><option value="all">Todos os materiais</option>{Object.entries(LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label><label>Material, modelo ou origem<input aria-label="Busca gerencial" value={query} onChange={e => { setQuery(e.target.value); setPage(0); }} placeholder="Código, descrição, projeto ou depósito"/></label><small>{fmt(filtered.length)} materiais neste recorte</small></div>
  {filtered.length ? <TableViewport className="supply-table" label="Conferência gerencial de excessos"><table><thead><tr><th>Alerta e ação</th><th>Material e modelos</th><th>Solicitado × recebido</th><th>Necessidade × saldo 7000</th><th>Evidências</th></tr></thead><tbody>{filtered.slice(current * 20, current * 20 + 20).map(item => <ManagementRow key={item.key} item={item} ready={management.receipts.ready}/>)}</tbody></table></TableViewport> : <div className="empty"><h4>{!report && !management.receipts.ready ? 'Prepare a conferência' : 'Nenhum material neste recorte'}</h4><p>{!report ? 'Atualize a análise para avaliar o estoque e importe os comprovantes para conferir as entregas.' : 'Selecione Todos os materiais para consultar o restante da análise.'}</p></div>}
  <div className="table-footer"><span>Alertas ordenados por prioridade e valor. Quantidades sempre acompanhadas da unidade.</span><div><button disabled={current === 0} onClick={() => setPage(current - 1)}>Anterior</button><span>{current + 1} / {pages}</span><button disabled={current + 1 >= pages} onClick={() => setPage(current + 1)}>Próxima</button></div></div>
  {analyzedAt && <p className="supply-rule">Análise de necessidade atualizada em {new Date(analyzedAt).toLocaleString('pt-BR')}. O saldo é compartilhado entre os projetos considerados; um PN comum não é contado duas vezes.</p>}
 </section>;
}

function ManagementRow({ item, ready }: { item: ManagementItem; ready: boolean }) {
 const stock = item.stock;
 return <tr className={'supply-row supply-' + item.priority} data-material={item.material}>
  <td><b className="supply-alert">{LABELS[item.priority]}</b><p>{item.priority === 'over' ? 'Conferir o pedido com o depósito de origem e tratar a quantidade excedente.' : item.priority === 'surplus' ? 'Validar a programação e definir a destinação do saldo excedente.' : item.priority === 'pending' ? 'Acompanhar o atendimento das solicitações do período.' : item.priority === 'clear' ? 'Nenhum excesso identificado nos dados conferidos.' : 'Completar a comprovação antes de concluir.'}</p>{(item.receiptExcess || 0) > 0 && <strong className="supply-excess">+{fmt(item.receiptExcess)} {item.unit} recebidos além do pedido</strong>}</td>
  <td><b className="code">{item.material}</b><span className="description">{item.description || 'Sem descrição'}</span><small>{stock?.uses.map(use => use.label).join(' + ') || (stock ? 'Sem demanda nos projetos considerados' : 'Necessidade ainda não avaliada')}</small>{stock && stock.bomComparison.matches.length > 1 && <span className="stock-project-commonality">PN comum · {stock.bomComparison.matches.length} BOMs</span>}</td>
  <td>{item.receipts.length ? item.receipts.map(row => <div className="supply-receipt" key={row.key}><b>{row.origin} → 7000</b><span>Solicitado: <strong>{fmt(row.requested)} {item.unit}</strong></span><span>Recebido líquido: <strong>{fmt(row.net)} {item.unit}</strong></span><em data-state={row.state}>{RECEIPT_LABELS[row.state]}{(row.excess || 0) > 0 ? ` · +${fmt(row.excess)} ${item.unit}` : ''}</em></div>) : <span className="supply-unconfirmed">{ready ? 'Sem solicitação ou transferência vinculada neste período' : 'Importar solicitações e comprovantes'}</span>}</td>
  <td><div className="supply-account"><span>Necessidade restante <b>{fmt(stock?.demand)} {item.unit}</b></span><span>Saldo livre 7000 <b>{fmt(stock?.balance)} {item.unit}</b></span><span className={(stock?.returnQty || 0) > 0 ? 'supply-stock-excess' : ''}>Saldo excedente <b>{fmt(stock?.returnQty)} {item.unit}</b></span></div>{stock?.state === 'review' && <small>{stock.reason}</small>}</td>
  <td><details><summary>Ver documentos e cálculo</summary><div className="supply-proof">{item.receipts.map(row => <div key={row.key}><b>Origem {row.origin} · {row.references.join(' / ') || 'Referência do pedido não informada'}</b><p>Recebido {fmt(row.received)} − estornado {fmt(row.reversed)} − devolvido {fmt(row.returned)} + estorno de devolução {fmt(row.returnReversed)} = {fmt(row.net)} {item.unit}.</p>{row.proof.map(proof => <p key={proof.key}>Doc. {proof.document}/{proof.year} · itens {proof.items.join('/')} · TMv {proof.type} · {proof.from} → {proof.to} · {fmt(proof.quantity)} {proof.unit} · {date(proof.date)} · {proof.user || 'Usuário não informado'}</p>)}</div>)}{stock && <p>{stock.reason}</p>}<p>Saldo atual e transferências do período têm bases distintas. Os lançamentos não identificam automaticamente a BOM destinatária.</p></div></details></td>
 </tr>;
}
