import { useEffect, useMemo, useState } from 'react';
import { ArrowDownToLine, CheckCircle2, ClipboardList, Download, Mail, PackageCheck, RefreshCw, TriangleAlert } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { requestJson } from '@/lib/api';
import { stockProjectsReport, type ProjectInput, type StockProjectsReport, type StockProjectItem } from '@/lib/stock-projects';
import { RETURN_LABELS, returnKey, returnState, validateReturn, type ReturnData, type ReturnRecord } from '@/lib/warehouse-returns';
import { partNumber, type Dataset } from '@/lib/materials';
import { comparePostos, postoByMaterial, postoLocationLabel } from '@/lib/posto-a-posto';
import { productionDepot } from '@/lib/production-depots';
import { rowAppliesToOp } from '@/lib/op-items';
import './warehouse-returns.css';
import WarehouseReturnEmail from './warehouse-return-email';
import { ReturnLocations, ReturnLocationTags, useReturnLocations } from './return-locations';
const fmt = (n: number | null | undefined) => n == null ? 'Não conferido' : n.toLocaleString('pt-BR', { maximumFractionDigits: 3 });
const money = (n: number, maximumFractionDigits = 2) => n.toLocaleString('pt-BR', { style:'currency', currency:'BRL', maximumFractionDigits });
const date = (v:string) => v ? new Date(v).toLocaleString('pt-BR') : '—';
const PRICE_ORDER = { returnValue: 'Maior valor a devolver', unitValue: 'Maior valor unitário' } as const;
type PriceOrder = keyof typeof PRICE_ORDER;
const RETURN_VALUE_COLUMN = 'Valor a devolver (R$)';
const UNIT_VALUE_COLUMN = 'Valor unitário 7000 (R$)';
function descendingValue(a: number | null, b: number | null) {
 if (a === b) return 0;
 if (a === null) return 1;
 if (b === null) return -1;
 return b - a;
}
type Props = { report: StockProjectsReport | null; inputs: ProjectInput[]; stock?: Dataset; initialProject?: string; initialOp?: string; busy: boolean; analyzedAt?: string };
export default function WarehouseReturns({ report, inputs, stock, initialProject, initialOp, busy, analyzedAt }: Props) {
 const [project, setProject] = useState(()=>new URLSearchParams(location.search).get('returnProject') || initialProject || 'all'), [op,setOp] = useState(()=>new URLSearchParams(location.search).get('returnOp') || initialOp || 'all');
 const [query,setQuery]=useState(''),[filter,setFilter]=useState('action'),[page,setPage]=useState(0),[posto,setPosto]=useState('all');
 const [priceOrder,setPriceOrder]=useState<PriceOrder>('returnValue');
 const [records,setRecords]=useState<ReturnRecord[]>([]),[canEdit,setCanEdit]=useState(false),[ready,setReady]=useState(false),[loading,setLoading]=useState(false),[saving,setSaving]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [editing,setEditing]=useState<StockProjectItem|null>(null),[draft,setDraft]=useState<ReturnData|null>(null),[draftVersion,setDraftVersion]=useState('new'),[formError,setFormError]=useState(''),[email,setEmail]=useState(false),[archive,setArchive]=useState(false);
 async function reload() {
  setLoading(true); setError('');
  try { const payload=await requestJson('/api/warehouse-returns'); setRecords(payload.records||[]);setCanEdit(payload.canEdit===true);setReady(true); }
  catch(e){setError((e as Error).message);setReady(false);}finally{setLoading(false);}
 }
 useEffect(()=>{void reload();},[]);
 const selected=inputs.find(p=>p.id===project);
 const locationProject=selected&&productionDepot(selected)==='7000'?selected:undefined;
 const locations=useReturnLocations(locationProject);
 const layout=locations.data?.layout;
 const positions=useMemo(()=>postoByMaterial(layout?.rows||[]),[layout]);
 useEffect(()=>{if(inputs.length && project!=='all'&&!inputs.some(p=>p.id===project)){setProject('all');setOp('all');}else if(selected&&op!=='all'&&!selected.ops.includes(op)){setOp('all');}},[inputs,project,op,selected]);
 const scoped=useMemo(()=>selected&&stock?stockProjectsReport(stock,[{...selected,role:'active',...(op==='all'?{}:{ops:[op],units:undefined,rows:selected.rows.filter(row=>rowAppliesToOp(row,op))})}],true):null,[selected,stock,op]);
 const byKey=useMemo(()=>new Map(records.map(r=>[returnKey(r.material,r.unit),r])),[records]);
 const belongs=useMemo(()=>new Map((scoped?.items||[]).filter(r=>r.bomComparison.matches.length>0).map(r=>[returnKey(r.material,r.unit),r])),[scoped]);
 const scopeItems=useMemo(()=>(report?.items||[]).filter(r=>project==='all'||belongs.has(returnKey(r.material,r.unit))),[report,project,belongs]);
 const postos=useMemo(()=>[...new Set(scopeItems.flatMap(item=>(positions.get(partNumber(item.material))||[]).map(row=>row.posto)))].sort(comparePostos),[scopeItems,positions]);
 const activePosto=postos.includes(posto)?posto:'all';
 const positionsOf=(item:StockProjectItem)=>(positions.get(partNumber(item.material))||[]).filter(row=>activePosto==='all'||row.posto===activePosto);
 const returning=scopeItems.filter(r=>(r.returnQty||0)>0);
 const stateOf=(item:StockProjectItem)=>returnState(byKey.get(returnKey(item.material,item.unit)));
 const stale=(item:StockProjectItem)=>{const r=byKey.get(returnKey(item.material,item.unit));return !!r&&Math.abs(r.target-(item.returnQty||0))>1e-6;};
 const filtered=scopeItems.filter(r=>(activePosto==='all'||positionsOf(r).length>0) && `${r.material} ${r.description}`.toLowerCase().includes(query.toLowerCase().trim()) && (filter==='all'||filter==='keep' ? filter==='all'||r.state==='keep' : filter==='review'?r.state==='review':filter==='divergence'?stateOf(r)==='divergence':filter==='complete'?stateOf(r)==='complete'&&!stale(r):(r.returnQty||0)>0 && (stateOf(r)!=='complete'||stale(r))));
 filtered.sort((a,b)=>descendingValue(a[priceOrder],b[priceOrder]));
 const current=Math.min(page,Math.max(0,Math.ceil(filtered.length/12)-1));
 const context=selected ? `${selected.name} · ${selected.revision}` : 'Todos os projetos';
 const pending=returning.filter(r=>stateOf(r)!=='complete'||stale(r));
 function start(item:StockProjectItem) {
  const r=byKey.get(returnKey(item.material,item.unit));setEditing(item);setFormError('');setDraftVersion(r?.version||'new');
  setDraft(r?{...r}:{material:item.material,unit:item.unit,target:item.returnQty||0,physical:null,systemic:null,responsible:'',receivedBy:'',document:'',physicalDate:'',systemicDate:'',physicalConfirmed:false,systemicConfirmed:false,project:context,op:op==='all'?'':op,note:''});
 }
 async function save() {
  if(!draft)return;setSaving(true);setFormError('');
  try{const safe=validateReturn(draft);const payload=await requestJson('/api/warehouse-returns',{data:safe,version:draftVersion});setRecords(rs=>[...rs.filter(r=>returnKey(r.material,r.unit)!==returnKey(safe.material,safe.unit)),payload.record]);setEditing(null);setDraft(null);setNotice('Conferência salva e compartilhada. Nenhuma movimentação foi executada no SAP.');}
  catch(e){setFormError((e as Error).message);}finally{setSaving(false);}
 }
 async function exportRows() {
  try {
   const x=await import('xlsx'),book=x.utils.book_new();
   const rows=filtered.map(item=>{
    const r=byKey.get(returnKey(item.material,item.unit));
    return {
     Material:item.material, Descrição:item.description, Unidade:item.unit, Projeto:context, OP:op==='all'?'Todas':op,
     'Posto a Posto':layout?(positionsOf(item).map(postoLocationLabel).join(' | ')||'Posto a confirmar'):'',
     'Saldo sistêmico 7000':item.balance, 'Reserva global':item.keep, 'Devolução prevista atual':item.returnQty,
     [UNIT_VALUE_COLUMN]:item.unitValue, [RETURN_VALUE_COLUMN]:item.returnValue, 'Previsto no registro':r?.target??null,
     'Físico informado':r?.physical??null, 'Sistêmico informado':r?.systemic??null,
     'Diferença físico × previsto':r?.physical==null?null:r.physical-r.target,
     'Diferença sistêmico × previsto':r?.systemic==null?null:r.systemic-r.target,
     'Situação':stale(item)?'Revalidar saldo atualizado':RETURN_LABELS[stateOf(item)],
     'Responsável Warehouse':r?.responsible||'', 'Recebido por':r?.receivedBy||'', Documento:r?.document||'',
     'Data físico':r?.physicalDate||'', 'Data sistêmico':r?.systemicDate||'', Observações:r?.note||'',
    };
   });
   const sheet=x.utils.json_to_sheet(rows),headers=Object.keys(rows[0]||{});
   sheet['!cols']=headers.map(()=>({wch:24}));
   for(const [header,format] of [[UNIT_VALUE_COLUMN,'"R$" #,##0.00####'],[RETURN_VALUE_COLUMN,'"R$" #,##0.00']]){
    const col=headers.indexOf(header);
    if(col<0)continue;
    rows.forEach((_,index)=>{
     const cell=sheet[x.utils.encode_cell({c:col,r:index+1})];
     if(cell?.t==='n')cell.z=format;
    });
   }
   if(sheet['!ref'])sheet['!autofilter']={ref:sheet['!ref']};
   x.utils.book_append_sheet(book,sheet,'Devolucoes_Warehouse');
   x.utils.book_append_sheet(book,x.utils.aoa_to_sheet([
    ['Escopo',context,op],
    ['Análise',analyzedAt||''],
    ['Posto a Posto',layout?.fileName||'',layout?.sheet||'',activePosto==='all'?'Todos os postos':activePosto],
    ['Ordenação',PRICE_ORDER[priceOrder]],
    ['Valores','Valor unitário = valor livre do 7000 ÷ saldo livre. Valor a devolver = valor unitário × quantidade prevista de devolução.'],
    ['Critério','Excedente global após reservas; filtro de projeto/OP não prova origem física.'],
    ['Conferência','Informações manuais do Warehouse, sem lançamento no SAP.'],
    ['Responsabilidade','Divergência permanece em apuração, sem aceite automático do PCP.'],
   ]),'Criterios');
   x.writeFile(book,'Devolucoes_Warehouse.xlsx');
  }catch(e){setError((e as Error).message);}
 }
 return <section className="returns-hub" aria-label="Devolução física e sistêmica ao Warehouse" aria-busy={busy||loading}>
  <header className="returns-header"><div><span className="returns-eyebrow">7000 → 2000 · TRATATIVA COM WAREHOUSE</span><h3>Devolução física e sistêmica</h3><p>O que deve voltar, quem está tratando e o que falta para encerrar.</p></div><span className="returns-owner"><PackageCheck size={17}/>Responsável pela tratativa: <b>Warehouse</b></span></header>
  <div className="returns-policy"><TriangleAlert size={19}/><div><b>Divergências permanecem em apuração.</b><p>Warehouse deve conferir, recolher o material físico e regularizar o saldo no sistema. O encerramento exige as duas etapas, com responsável e comprovante. Não há aceite automático nem atribuição de divergências ao PCP.</p></div></div>
  <div className="returns-scope"><label>Projeto / BOM<select aria-label="Projeto da devolução" value={inputs.some(p=>p.id===project)?project:'all'} onChange={e=>{setProject(e.target.value);setOp('all');setPosto('all');setPage(0);}}><option value="all">Todos os projetos</option>{inputs.map(p=><option key={p.id} value={p.id}>{p.name} · {p.revision}</option>)}</select></label><label>Ordem de produção<select aria-label="OP da devolução" value={op} disabled={!selected||selected.units!==undefined} onChange={e=>{setOp(e.target.value);setPosto('all');setPage(0);}}><option value="all">{selected?.units!==undefined?'BOM do plano · sem OP':'Todas as OPs do projeto'}</option>{selected?.ops.map(v=><option key={v} value={v}>{v}</option>)}</select></label><div className="returns-scope-caption"><b>{context}</b><small>{op==='all'?'Escopo por projeto':`OP ${op}`} · saldo compartilhado entre projetos</small></div></div>
  {locationProject ? <ReturnLocations key={locations.scope} project={locationProject} read={locations}/> : !!inputs.length && <p className="returns-footnote">Selecione um projeto do 7000 para consultar o Posto a Posto.</p>}
  <div className="returns-kpis"><button onClick={()=>{setFilter('action');setPage(0);}}><ArrowDownToLine size={20}/><span>A recolher / regularizar</span><strong>{report?pending.length:'—'}</strong><small>materiais com tratativa pendente</small></button><button onClick={()=>{setFilter('action');setPage(0);}}><ClipboardList size={20}/><span>Excedente no recorte</span><strong>{report?money(returning.reduce((s,r)=>s+(r.returnValue||0),0)):'—'}</strong><small>{returning.filter(r=>r.returnValue===null).length?`${returning.filter(r=>r.returnValue===null).length} materiais sem preço · valor parcial`:'valor do saldo previsto para devolução'}</small></button><button className="returns-danger" onClick={()=>{setFilter('divergence');setPage(0);}}><TriangleAlert size={20}/><span>Divergências registradas</span><strong>{ready?scopeItems.filter(r=>stateOf(r)==='divergence').length:'—'}</strong><small>quantidades diferentes do previsto</small></button><button onClick={()=>{setFilter('complete');setPage(0);}}><CheckCircle2 size={20}/><span>Conferências concluídas</span><strong>{ready?scopeItems.filter(r=>stateOf(r)==='complete'&&!stale(r)).length:'—'}</strong><small>físico + sistêmico documentados</small></button></div>
  <p className="returns-footnote">O filtro mostra PNs vinculados à BOM/OP. A quantidade a devolver preserva a reserva de todos os projetos considerados; não é um saldo exclusivo da OP. Um PN comum não é duplicado. Confirme a origem e as quantidades com o Warehouse antes da movimentação.</p>
  {busy&&<p className="notice" role="status">Atualizando a análise. Aguarde para registrar ou preparar a cobrança.</p>}
  {error&&<p className="notice danger" role="alert">{error} <button disabled={loading} onClick={reload}>Tentar novamente</button></p>}
  {notice&&<p className="notice" role="status">{notice}</p>}
  {!ready&&!error&&<p role="status">Carregando os registros compartilhados…</p>}
  <div className="returns-toolbar"><label>Buscar material<input aria-label="Buscar material para devolução" placeholder="PN ou descrição" value={query} onChange={e=>{setQuery(e.target.value);setPage(0);}}/></label><label>Situação<select aria-label="Situação da devolução" value={filter} onChange={e=>{setFilter(e.target.value);setPage(0);}}><option value="action">Ação do Warehouse</option><option value="divergence">Divergências</option><option value="complete">Conferências concluídas</option><option value="review">Conferir dados da análise</option><option value="keep">Manter para montagem</option><option value="all">Todos os materiais do recorte</option></select></label>{postos.length>0&&<label>Posto<select aria-label="Posto da devolução" value={activePosto} onChange={e=>{setPosto(e.target.value);setPage(0);}}><option value="all">Todos os postos</option>{postos.map(code=><option key={code} value={code}>{code}</option>)}</select></label>}<label>Ordenar por<select aria-label="Ordenar a devolução" value={priceOrder} onChange={e=>{setPriceOrder(e.target.value as PriceOrder);setPage(0);}}>{Object.entries(PRICE_ORDER).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label><div className="returns-actions"><button disabled={!report||busy||!ready||!pending.length} onClick={()=>setEmail(true)}><Mail size={15}/>Preparar cobrança ({pending.length})</button><button disabled={!filtered.length||busy||!ready} onClick={exportRows}><Download size={15}/>Exportar recorte</button><button aria-label="Atualizar registros de devolução" disabled={loading||saving} onClick={reload}><RefreshCw size={15}/></button></div></div>
  <div className="returns-list" aria-label="Materiais para tratativa">{filtered.slice(current*12,current*12+12).map(item=>{const r=byKey.get(returnKey(item.material,item.unit)),state=stateOf(item),changed=stale(item);return <article className={`return-card return-${changed?'pending':state}`} key={item.key}><div className="return-card-title"><div><b className="code">{item.material}</b><p>{item.description||'Sem descrição'}</p><small>{item.bomComparison.matches.map(m=>m.label).join(' · ')||'Sem vínculo nas BOMs consideradas'}{item.bomComparison.matches.length>1?' · PN comum':''}</small></div><span className="return-badge">{item.state==='review'?'Conferir dados':changed?'Revalidar saldo atualizado':(item.returnQty||0)>0||r?RETURN_LABELS[state]:'Manter para montagem'}</span></div>{layout&&<ReturnLocationTags rows={positionsOf(item)}/>}<div className="return-amounts"><div><span>Saldo sistêmico 7000</span><b>{fmt(item.balance)} <small>{item.unit}</small></b><small className="return-card-money"><span>Valor unitário</span><strong>{item.unitValue===null?'Sem valor informado':money(item.unitValue,6)}</strong></small></div><div><span>Manter para montagem</span><b>{fmt(item.keep)} <small>{item.unit}</small></b></div><div className="return-target"><span>Warehouse deve recolher</span><b>{item.returnQty===null?'Conferir':fmt(item.returnQty)} <small>{item.unit}</small></b><small className="return-card-money"><span>Valor a devolver</span><strong>{item.returnValue!==null?money(item.returnValue):item.returnQty===null?'A confirmar':'Sem valor informado'}</strong></small></div><div><span>Físico recebido</span><b>{fmt(r?.physical)} <small>{r?.physical!=null?item.unit:''}</small></b><small>{r?.physicalConfirmed?'Conferência registrada':'Confirmação pendente'}</small></div><div><span>Movimentado no sistema</span><b>{fmt(r?.systemic)} <small>{r?.systemic!=null?item.unit:''}</small></b><small>{r?.systemicConfirmed?'Documento informado':'Confirmação pendente'}</small></div></div><footer><div><b>{r?.responsible?`Warehouse: ${r.responsible}`:'Warehouse: responsável ainda não informado'}</b><small>{r?`Doc.: ${r.document||'pendente'} · registro em ${date(r.updatedAt)}`:'Aguardando conferência física e sistêmica.'}</small>{state==='divergence'&&r&&<small className="return-difference">Diferença contra previsto ({fmt(r.target)} {r.unit}): físico {r.physical===null?'não conferido':fmt(r.physical-r.target)} · sistêmico {r.systemic===null?'não conferido':fmt(r.systemic-r.target)}. Em apuração, sem aceite.</small>}{changed&&<small className="return-difference">Registro anterior: {fmt(r!.target)} {item.unit}. O saldo mudou; revalide a conferência.</small>}</div><button disabled={!ready||busy||!canEdit||item.state==='review'||(!(item.returnQty!>0)&&!r)} onClick={()=>start(item)}>{r?'Ver / atualizar conferência':'Registrar conferência'}</button></footer>{item.state==='review'&&<p className="returns-footnote">{item.reason}</p>}</article>;})}</div>
  {!filtered.length&&<div className="returns-empty"><PackageCheck size={27}/><h4>{report?'Nenhum material nesta situação':'Atualize a análise para começar'}</h4><p>{report?'Altere a situação ou o projeto para consultar os demais materiais.':'Use Analisar saldo 7000 para carregar as BOMs, o consumo e os saldos.'}</p></div>}
  <div className="table-footer"><span>{filtered.length} materiais · {analyzedAt?`análise ${date(analyzedAt)}`:'análise pendente'}</span><div><button disabled={!current} onClick={()=>setPage(current-1)}>Anterior</button><span>{current+1} / {Math.max(1,Math.ceil(filtered.length/12))}</span><button disabled={(current+1)*12>=filtered.length} onClick={()=>setPage(current+1)}>Próxima</button></div></div>
  {!canEdit&&ready&&<p className="returns-footnote">Consulta compartilhada. O ADM registra as conferências e os comprovantes informados pelo Warehouse.</p>}
  <details className="returns-archive" open={archive} onToggle={e=>setArchive(e.currentTarget.open)}><summary>Registros compartilhados e histórico ({records.length})</summary><p className="returns-footnote">Todos os projetos. Até 20 versões anteriores por material. Registros permanecem disponíveis mesmo após a atualização ou o zeramento do saldo.</p>{records.map(r=><details key={returnKey(r.material,r.unit)}><summary>{r.material} · {fmt(r.target)} {r.unit} · {RETURN_LABELS[returnState(r)]} · {r.responsible}</summary><p>Projeto registrado: {r.project} {r.op?`/ OP ${r.op}`:''}<br/>Físico: {fmt(r.physical)} · sistêmico: {fmt(r.systemic)} · documento: {r.document||'pendente'}<br/>{r.note}<br/>Última atualização: {date(r.updatedAt)} · {r.updatedBy}</p>{r.history.map((h,i)=><p key={i}>Anterior: {date(h.at)} · {h.by} · previsto {fmt(h.data.target)}, físico {fmt(h.data.physical)}, sistêmico {fmt(h.data.systemic)} {h.data.unit} · {h.data.document||'sem documento'} · {RETURN_LABELS[returnState(h.data)]} · {h.data.note}</p>)}</details>)}</details>
  <Dialog open={!!editing} onOpenChange={v=>{if(!v&&!saving){setEditing(null);setDraft(null);}}}><DialogContent className="returns-dialog" onInteractOutside={e=>{if(saving)e.preventDefault();}}><DialogHeader><DialogTitle>Conferência · {editing?.material}</DialogTitle><DialogDescription>Registre as informações e os comprovantes do Warehouse. O portal não movimenta o SAP.</DialogDescription></DialogHeader>{draft&&<form onSubmit={e=>{e.preventDefault();void save();}}><fieldset disabled={saving}><div className="returns-form-context"><b>Previsto no registro: {fmt(draft.target)} {draft.unit}</b><span>Devolução sugerida na análise atual: {fmt(editing?.returnQty)} {draft.unit}</span><small>{draft.project} {draft.op?`· OP ${draft.op}`:''}</small></div><label>Responsável Warehouse<input required maxLength={120} value={draft.responsible} onChange={e=>setDraft({...draft,responsible:e.target.value})}/></label><div className="returns-form-columns"><section><h4>1. Recebimento físico</h4><label>Quantidade recebida ({draft.unit})<input type="number" min="0" step="any" value={draft.physical??''} onChange={e=>setDraft({...draft,physical:e.target.value===''?null:Number(e.target.value),physicalConfirmed:false})}/></label><label>Data do recebimento<input type="date" value={draft.physicalDate} onChange={e=>setDraft({...draft,physicalDate:e.target.value,physicalConfirmed:false})}/></label><label>Recebido por<input maxLength={120} value={draft.receivedBy} onChange={e=>setDraft({...draft,receivedBy:e.target.value,physicalConfirmed:false})}/></label><label className="returns-check"><input type="checkbox" checked={draft.physicalConfirmed} onChange={e=>setDraft({...draft,physicalConfirmed:e.target.checked})}/>Recebimento físico conferido</label></section><section><h4>2. Regularização sistêmica</h4><label>Quantidade movimentada ({draft.unit})<input type="number" min="0" step="any" value={draft.systemic??''} onChange={e=>setDraft({...draft,systemic:e.target.value===''?null:Number(e.target.value),systemicConfirmed:false})}/></label><label>Data do lançamento<input type="date" value={draft.systemicDate} onChange={e=>setDraft({...draft,systemicDate:e.target.value,systemicConfirmed:false})}/></label><label>Documento SAP / comprovante<input maxLength={120} value={draft.document} onChange={e=>setDraft({...draft,document:e.target.value,systemicConfirmed:false})}/></label><label className="returns-check"><input type="checkbox" checked={draft.systemicConfirmed} onChange={e=>setDraft({...draft,systemicConfirmed:e.target.checked})}/>Movimentação sistêmica conferida</label></section></div><label>Observações / apuração da divergência<textarea rows={3} maxLength={2000} value={draft.note} onChange={e=>setDraft({...draft,note:e.target.value})}/></label><p className={`returns-form-status return-${returnState(draft)}`}>{RETURN_LABELS[returnState(draft)]}. Diferenças permanecem em apuração, sem aceite automático do PCP.</p>{formError&&<p className="notice danger" role="alert">{formError}</p>}<div className="returns-actions"><button type="button" onClick={()=>{setEditing(null);setDraft(null);}}>Cancelar</button><button className="primary" type="submit">{saving?'Salvando…':'Salvar conferência compartilhada'}</button></div></fieldset></form>}</DialogContent></Dialog>
  {email&&<WarehouseReturnEmail project={context} projectId={project} op={op} rows={returning.map(item=>({item,record:byKey.get(returnKey(item.material,item.unit))}))} analyzedAt={analyzedAt} stockReadAt={stock?.updatedAt} onClose={()=>setEmail(false)}/>}
 </section>;
}
