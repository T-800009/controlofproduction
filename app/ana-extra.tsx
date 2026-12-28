import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {Mail,RefreshCw,Undo2} from 'lucide-react';
import TableViewport from '@/components/table-viewport';
import {requestJson} from '@/lib/api';
import {EXTRA_AUTO_LIMIT,EXTRA_MAIL_DAYS,extraKey,type ExtraRun,type ExtraRunItem} from '@/lib/extra-consumption';
import type {Dataset} from '@/lib/materials';
import {activeStockJob,type UpdaterStatus} from '@/lib/stock-updater';
import './ana-extra.css';

const ENDPOINT='/api/stock-updater';
const fmt=(value:number)=>value.toLocaleString('pt-BR',{maximumFractionDigits:3});
const when=(value:string)=>new Date(value).toLocaleString('pt-BR');
const VIEWS=[
  {value:'clear',label:'Sem e-mail',states:['waiting','clear','checked','queued','error']},
  {value:'mail',label:'Com e-mail',states:['mail']},
  {value:'review',label:'Conferir',states:['blocked','again','uncertain']},
  {value:'done',label:'Estornados',states:['reversed']},
] as const;
type View=(typeof VIEWS)[number]['value'];
function situation(item:ExtraRunItem,running:boolean):{label:string;tone:string}{
  if(item.state==='waiting')return running?{label:'Procurando no e-mail…',tone:'wait'}:{label:'E-mail ainda não lido',tone:'review'};
  if(item.state==='clear')return {label:'Sem e-mail',tone:'extra'};
  if(item.state==='mail')return {label:item.mailCount===1?'1 e-mail':`${item.mailCount} e-mails`,tone:'mail'};
  if(item.state==='queued')return running?{label:'Na fila do estorno…',tone:'wait'}:{label:'Sem resposta do Windows',tone:'review'};
  if(item.state==='checked')return {label:'Simulado: o SAP aceita',tone:'ok'};
  if(item.state==='reversed')return {label:'Estornado',tone:'ok'};
  if(item.state==='again')return {label:'Voltou depois do estorno',tone:'review'};
  if(item.state==='uncertain')return {label:'Sem confirmação do SAP',tone:'review'};
  return item.state==='error'?{label:'Não estornado',tone:'review'}:{label:'Conferir',tone:'review'};
}
const selectable=(item:ExtraRunItem)=>['clear','mail','again','checked','error'].includes(item.state)&&!item.document&&!item.block;

/** Consumo extra: o robô compara a BOM com a MB51, procura o material no e-mail e estorna na MIGO o que ninguém explicou. */
export default function AnaExtra({boms,bom}:{boms:Dataset[];bom:string}){
  const [status,setStatus]=useState<UpdaterStatus|null>(null),[run,setRun]=useState<ExtraRun|null>(null);
  const [busy,setBusy]=useState(''),[error,setError]=useState(''),[view,setView]=useState<View>('clear'),[picked,setPicked]=useState<ReadonlySet<string>>(new Set());
  const alive=useRef(true),active=activeStockJob(status?.job),mine=active&&(status!.job!.depot==='INBOX'||status!.job!.depot==='ESTORNO');
  const load=useCallback(async()=>{
    const [next,extra]=await Promise.all([requestJson(ENDPOINT) as Promise<UpdaterStatus>,requestJson(ENDPOINT+'?report=EXTRA') as Promise<{run:ExtraRun|null}>]);
    if(alive.current){setStatus(next);setRun(extra.run);}
  },[]);
  useEffect(()=>{
    alive.current=true;let timer:ReturnType<typeof setTimeout>|undefined;
    const tick=async()=>{try{await load();}catch(failure){if(alive.current)setError((failure as Error).message);}if(alive.current)timer=setTimeout(()=>void tick(),mine?5_000:30_000);};
    void tick();
    return()=>{alive.current=false;if(timer)clearTimeout(timer);};
  },[load,mine]);
  useEffect(()=>setPicked(new Set()),[run?.id]);
  const items=run?.items||[],counts=useMemo(()=>Object.fromEntries(VIEWS.map(({value,states})=>[value,items.filter(item=>(states as readonly string[]).includes(item.state)).length])) as Record<View,number>,[items]);
  const visible=items.filter(item=>(VIEWS.find(entry=>entry.value===view)!.states as readonly string[]).includes(item.state));
  const chosen=items.filter(item=>picked.has(extraKey(item.op,item.material))&&selectable(item)),choices=visible.filter(selectable);
  const connected=!!status?.connected,ready=!!status?.extraReady,proven=!!status?.extraProvenAt,hold=status?.migoHold,settings=status?.extra,auto=!!settings?.enabled;
  const blocked=!!busy||!connected||!ready||active;

  async function work(label:string,task:()=>Promise<unknown>){
    if(busy)return;setBusy(label);setError('');
    try{await task();await load();}catch(failure){setError((failure as Error).message);}finally{if(alive.current)setBusy('');}
  }
  const analyze=(all:boolean)=>void work('Comparando a BOM com a MB51…',async()=>{
    const {scanExtra}=await import('@/lib/extra-scan'),targets=boms.filter(entry=>all?entry.ops?.length:entry.id===bom).map(entry=>({dataset:entry.id,name:`${entry.name} ${entry.revision||''}`.trim()}));
    const scan=await scanExtra(targets);
    await requestJson(ENDPOINT,{action:'extra-start',items:scan.items,short:scan.short});
    setView('clear');
    if(scan.failed.length)throw Error('BOM não lida: '+scan.failed.join('; '));
  });
  function reverse(post:boolean){
    const mails=chosen.filter(item=>item.mails?.length).length,outside=chosen.filter(item=>!item.inBom).length;
    if(post&&!window.confirm(`Estornar no SAP (262) ${chosen.length===1?`${fmt(chosen[0].extra)} ${chosen[0].unit} do material ${chosen[0].material}, OP ${chosen[0].op}`:`${chosen.length} itens`}?\n\nO material volta para o depósito de origem.${mails?`\n${mails===1?'1 deles tem':`${mails} deles têm`} e-mail falando do material.`:''}${outside?`\n${outside===1?'1 deles não está':`${outside} deles não estão`} na BOM: confira se não é substituto.`:''}`))return;
    void work(post?'Enviando para o SAP…':'Preparando a simulação…',()=>requestJson(ENDPOINT,{action:'extra-reverse',run:run!.id,keys:chosen.map(item=>extraKey(item.op,item.material)),post}));
  }
  function toggle(){
    if(!auto&&!window.confirm(`Estornar sozinho no fim de cada rodada?\n\nO robô estorna no SAP (262) o consumo acima da BOM quando não acha nenhum e-mail sobre o material na caixa de entrada, sem ninguém confirmar cada um.\n\nEle não lê o conteúdo de planilhas e PDFs anexados.`))return;
    void work('Salvando…',()=>requestJson(ENDPOINT,{action:'extra-settings',enabled:!auto,outside:settings?.outside===true}));
  }
  const pick=(key:string)=>setPicked(old=>{const next=new Set(old);if(!next.delete(key))next.add(key);return next;});
  const all=choices.length>0&&choices.every(item=>picked.has(extraKey(item.op,item.material)));

  return <section className="panel ana-extra" aria-label="Consumo extra">
    <header>
      <div><h2><Undo2 size={18} aria-hidden="true"/>Consumo extra</h2>
        <p>Compara a BOM do site com a MB51, procura o material nos e-mails dos últimos {EXTRA_MAIL_DAYS} dias e estorna na MIGO só o que passou.</p></div>
      <div className="ana-extra-actions">
        <button type="button" className="primary" disabled={blocked||!bom} onClick={()=>analyze(false)}><RefreshCw size={16} className={mine||busy?'spin':''}/>Analisar esta BOM</button>
        <button type="button" disabled={blocked||!boms.length} onClick={()=>analyze(true)}>Todas as BOMs</button>
      </div>
    </header>
    <div className="ana-extra-auto">
      <button type="button" role="switch" aria-checked={auto} className="ana-extra-switch" disabled={!!busy||!status||!auto&&(!ready||!proven||!!hold)} onClick={toggle}><i aria-hidden="true"/>Estornar sozinho no fim de cada rodada</button>
      <label><input type="checkbox" checked={settings?.outside===true} disabled={!!busy||!status} onChange={event=>{const outside=event.target.checked;void work('Salvando…',()=>requestJson(ENDPOINT,{action:'extra-settings',enabled:auto,outside}));}}/>Incluir material fora da BOM</label>
      <p>{proven?`Com e-mail, ele não mexe e mostra aqui. Mais de ${EXTRA_AUTO_LIMIT} itens de uma vez também esperam você.`:'O automático é liberado depois do primeiro estorno confirmado pelo SAP. Faça um pela lista.'}</p>
    </div>
    {hold&&<p className="ana-extra-alert" role="alert"><b>Registro sem confirmação em {when(hold.at)}.</b> {hold.message} Confira no SAP e libere em Atualizar saldos.</p>}
    {error&&<p className="ana-extra-alert" role="alert">{error}</p>}
    <p className="ana-extra-status" role="status">{busy||(mine?status!.job!.message:!status?'Lendo a situação do robô…':!connected?'Conecte o Windows em Atualizar saldos para analisar e estornar.':!ready?'Baixe o conector Windows atual em Atualizar saldos para usar esta função.':active?'O robô está em outra consulta. Aguarde para analisar.':run?`Última análise em ${when(run.at)}, com a MB51 de ${when(run.mb51At)}${run.scanned?` e ${fmt(run.scanned)} e-mails lidos`:''}.`:'Nenhuma análise ainda.')}</p>
    {run?.note&&!mine&&<p className="ana-extra-note">{run.note}</p>}
    {items.length>0&&<>
      <div className="ana-review-tabs" role="group" aria-label="Situação do consumo extra">
        {VIEWS.map(entry=><button type="button" key={entry.value} aria-pressed={view===entry.value} onClick={()=>setView(entry.value)}>{entry.label}<b>{counts[entry.value]}</b></button>)}
      </div>
      {visible.length?<TableViewport label="Consumo extra" className="ana-extra-viewport"><table className="ana-extra-table">
        <thead><tr>
          <th scope="col"><input type="checkbox" aria-label="Selecionar todos desta lista" checked={all} disabled={!choices.length} onChange={()=>setPicked(old=>{const next=new Set(old);for(const item of choices){const key=extraKey(item.op,item.material);if(all)next.delete(key);else next.add(key);}return next;})}/></th>
          <th scope="col">Material</th><th scope="col">OP</th><th scope="col" className="num">BOM pede</th><th scope="col" className="num">Consumido</th><th scope="col" className="num">Extra</th><th scope="col">Situação</th>
        </tr></thead>
        <tbody>{visible.map(item=>{const key=extraKey(item.op,item.material),state=situation(item,mine);return <tr key={key}>
          <td><input type="checkbox" aria-label={`Selecionar ${item.material} da OP ${item.op}`} checked={picked.has(key)&&selectable(item)} disabled={!selectable(item)} onChange={()=>pick(key)}/></td>
          <th scope="row"><span translate="no">{item.material}</span><small translate="no">{item.description}</small></th>
          <td><span translate="no">{item.op}</span><small translate="no">{item.bom}</small></td>
          <td className="num">{item.inBom?fmt(item.required):'Não pede'}</td>
          <td className="num">{fmt(item.consumed)}</td>
          <td className="num ana-extra-more">+{fmt(item.extra)} <small translate="no">{item.unit}</small></td>
          <td className="ana-extra-state"><b className={'is-'+state.tone}>{state.label}</b>
            {item.document&&<span>Documento <span translate="no">{item.document}</span></span>}
            {item.message&&<span>{item.message}</span>}
            {!item.document&&!item.block&&!['mail','error'].includes(item.state)&&<small>{item.documents.length?<>Estorna o documento <span translate="no">{item.documents.map(doc=>doc.document).join(', ')}</span> para o {item.depot}</>:<>Estorna só {fmt(item.extra)} para o {item.depot}</>}</small>}
            {!!item.mails?.length&&<details><summary><Mail size={13} aria-hidden="true"/>Ver e-mail</summary>{item.mails.map((mail,index)=><blockquote key={index}><b translate="no">{mail.subject||'Sem assunto'}</b><small translate="no">{mail.from} · {mail.at}</small><p translate="no">{mail.text}</p></blockquote>)}</details>}
          </td>
        </tr>;})}</tbody>
      </table></TableViewport>:<p className="ana-extra-empty">Nenhum item nesta situação.</p>}
      <div className="ana-extra-footer">
        <button type="button" disabled={blocked||!chosen.length} onClick={()=>reverse(false)}>Simular estorno ({chosen.length})</button>
        <button type="button" className="ana-extra-post" disabled={blocked||!!hold||!chosen.length} onClick={()=>reverse(true)}>Estornar no SAP ({chosen.length})</button>
        <p>O robô lê assunto, texto e nome dos anexos. O conteúdo de planilha ou PDF anexado não é lido.</p>
      </div>
    </>}
  </section>;
}
