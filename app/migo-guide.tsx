import {useEffect,useMemo,useRef,useState,type MouseEvent} from 'react';
import {createPortal} from 'react-dom';
import {toast} from 'sonner';
import {requestJson} from '@/lib/api';
import {addStock,column,guideChecks,nextOrder,nothingToPost,takeStock,type GuideCheck,type GuideOrder,type GuideUsed} from '@/lib/migo-guide';
import type {Row} from '@/lib/materials';
import {translateAlso} from './i18n';
import type {UpdaterStatus} from '@/lib/stock-updater';

const ENDPOINT='/api/stock-updater';
type Queue={orders:GuideOrder[];done:{op:string;at:string}[]};
type Loaded={rows:Row[]}|{error:string};
type PipWindow={documentPictureInPicture?:{requestWindow:(size:{width:number;height:number})=>Promise<Window>}};
const amount=(value:number,unit:string)=>`${value.toLocaleString('pt-BR',{maximumFractionDigits:3})} ${unit}`;

/** MIGO feita à mão, com a fila do robô: copia o que vai colar e mostra o que desflegar. */
export default function MigoGuide({status}:{status:UpdaterStatus|null}){
  const [queue,setQueue]=useState<Queue|null>(null),[loading,setLoading]=useState(false),[error,setError]=useState(''),[turn,setTurn]=useState(0);
  const [boms,setBoms]=useState<Record<string,Loaded>>({}),[taken,setTaken]=useState<Record<string,GuideUsed>>({}),[skipped,setSkipped]=useState<string[]>([]);
  /** O que está na área de transferência e de qual OP: a próxima nunca aparece como copiada sem estar. */
  const [copied,setCopied]=useState({op:'',what:''}),[mini,setMini]=useState<Window|null>(null);
  const reading=useRef(new Set<string>()),live=useRef(0);
  async function load(){
    setLoading(true);setError('');
    try{
      const {freshSources}=await import('./grafico-send'),next=await requestJson(ENDPOINT+'?report=GUIDE') as Queue;
      freshSources();reading.current.clear();live.current++;
      setQueue(next);setBoms({});setTaken({});setSkipped([]);setCopied({op:'',what:''});setTurn(live.current);
    }catch(e){setError((e as Error).message);}finally{setLoading(false);}
  }
  const orders=queue?.orders||[];
  const checksWith=(used:GuideUsed)=>{
    const result=new Map<string,Map<string,GuideCheck>>();
    for(const [dataset,loaded] of Object.entries(boms)){const depot=orders.find(order=>order.dataset===dataset)?.depot;if(depot&&'rows' in loaded)result.set(dataset,guideChecks(loaded.rows,depot,used));}
    return (order:GuideOrder)=>result.get(order.dataset)?.get(order.op);
  };
  const checkOf=useMemo(()=>checksWith(addStock(Object.values(taken))),[boms,taken,queue]);
  const away=new Set([...skipped,...(queue?.done||[]).map(item=>item.op)]);
  const current=nextOrder(orders,away,checkOf),check=current&&checkOf(current),loaded=current&&boms[current.dataset];
  const empty=orders.filter(order=>!away.has(order.op)&&nothingToPost(checkOf(order))),left=orders.filter(order=>!away.has(order.op)).length-empty.length;
  useEffect(()=>{
    const dataset=current?.dataset;
    if(!dataset||loaded||reading.current.has(dataset))return;
    reading.current.add(dataset);
    void import('./grafico-send').then(send=>send.loadGraficoSources(dataset)).then(({rows}):Loaded=>({rows}),(e:Error):Loaded=>({error:e.message})).then(result=>{if(live.current===turn)setBoms(value=>({...value,[dataset]:result}));});
  },[current?.dataset,loaded,turn]);
  useEffect(()=>()=>mini?.close(),[mini]);
  /** Copia pela janela do clique: a miniatura por cima do SAP tem a área de transferência dela. */
  function copy(event:MouseEvent<HTMLButtonElement>,op:string,what:string,text:string){
    const view=event.currentTarget.ownerDocument.defaultView||window;
    void Promise.resolve().then(()=>view.navigator.clipboard.writeText(text)).then(()=>setCopied({op,what}),()=>{setCopied({op:'',what:''});toast.error('O navegador não deixou copiar. Selecione o número da OP e use Ctrl+C.');});
  }
  async function mark(op:string,on:boolean){
    const put=(add:boolean)=>setQueue(value=>value&&{...value,done:[...(add?[{op,at:new Date().toISOString()}]:[]),...value.done.filter(item=>item.op!==op)]});
    put(on);
    try{await requestJson(ENDPOINT,{action:'migo-done',op,on});}catch(e){put(!on);toast.error((e as Error).message);}
  }
  function finish(event:MouseEvent<HTMLButtonElement>){
    if(!current)return;
    const next={...taken,[current.op]:takeStock({},current.depot,check)},following=nextOrder(orders,new Set([...away,current.op]),checksWith(addStock(Object.values(next))));
    if(following)copy(event,following.op,'op',following.op);else setCopied({op:'',what:''});
    setTaken(next);void mark(current.op,true);
  }
  function undo(op:string){setTaken(({[op]:_,...rest})=>rest);void mark(op,false);}
  async function float(){
    const pip=(window as unknown as PipWindow).documentPictureInPicture;
    if(!pip)return;
    try{
      const view=await pip.requestWindow({width:430,height:620});
      document.querySelectorAll('link[rel="stylesheet"],style').forEach(node=>view.document.head.appendChild(node.cloneNode(true)));
      for(const {name,value} of Array.from(document.documentElement.attributes))view.document.documentElement.setAttribute(name,value);
      view.document.title='MIGO guiada';view.document.body.className='migo-guide-mini';
      translateAlso(view.document.body);
      view.addEventListener('pagehide',()=>setMini(null));setMini(view);
    }catch{toast.error('O navegador não abriu a janela por cima. Use lado a lado com o SAP.');}
  }
  const has=(what:string)=>copied.what===what&&copied.op===current?.op;
  const lines=check?check.ready.length+check.red.length+check.review:20,auto=!!status?.migo?.enabled&&!!status.migo.post&&!!status.migoReady;
  const card=current&&<div className="migo-guide-card">
    <header><div><small>{left===1?'Última OP da fila':`Faltam ${left} OPs`}</small><strong className="migo-guide-op" translate="no">{current.op}</strong></div><div className="migo-guide-depot"><b>{current.depot}</b><small>{current.bom}</small></div></header>
    <ol>
      <li><p>Na MIGO (saída de mercadorias, ordem, 261), cole a OP e aperte Enter.</p><button type="button" className={has('op')?'done':''} onClick={event=>copy(event,current.op,'op',current.op)}>{has('op')?'OP copiada':'Copiar OP'}</button></li>
      <li><p>Clique na primeira linha da coluna Recebedor e cole. Repita se a lista tiver mais páginas.</p><button type="button" className={has('receiver')?'done':''} onClick={event=>copy(event,current.op,'receiver',column(current.op,lines))}>{has('receiver')?'Recebedor copiado':'Copiar Recebedor'}</button></li>
      <li><p>Confira o depósito em todas as linhas.</p><button type="button" className={has('depot')?'done':''} onClick={event=>copy(event,current.op,'depot',column(current.depot,lines))}>{has('depot')?'Depósito copiado':`Copiar ${current.depot}`}</button></li>
      <li><div><p>Clique em Verificar e desflegue as linhas vermelhas.</p>
        {!loaded?<p className="migo-guide-note" role="status">Lendo os saldos desta BOM…</p>
          :'error' in loaded?<p className="migo-guide-note" role="status">{`Não consegui ler os saldos. Siga pelo Verificar do SAP. Motivo: ${loaded.error}`}</p>
          :!check?<p className="migo-guide-note" role="status">Esta OP não apareceu na leitura da BOM. Siga pelo Verificar do SAP.</p>
          :<>
            <p className="migo-guide-note" role="status"><span>{check.ready.length===1?'1 peça com saldo.':`${check.ready.length} peças com saldo.`}</span> <span>{check.red.length===0?'Nenhuma deve ficar vermelha.':check.red.length===1?'1 deve ficar vermelha.':`${check.red.length} devem ficar vermelhas.`}</span>{check.review>0&&<> <span>{check.review===1?'1 sem conta confiável: vale o que o SAP mostrar.':`${check.review} sem conta confiável: vale o que o SAP mostrar.`}</span></>}</p>
            {check.red.length>0&&<ul className="migo-guide-red">{check.red.map(item=><li key={item.material+item.unit}><b translate="no">{item.material}</b><span translate="no">{item.description}</span><small>{`Falta consumir ${amount(item.pending,item.unit)}, saldo ${amount(item.free,item.unit)}`}</small></li>)}</ul>}
          </>}</div></li>
      <li><p>Tudo certo, clique em Registrar no SAP. Depois, volte aqui.</p></li>
    </ol>
    <footer><button type="button" className="primary" onClick={finish}>Feito, próxima OP</button><button type="button" onClick={()=>setSkipped(value=>[...value,current.op])}>Pular esta</button></footer>
  </div>;
  const canFloat=typeof window!=='undefined'&&'documentPictureInPicture' in window;
  return <section className="sap-updater-panel migo-guide" aria-label="MIGO guiada">
    <h2>MIGO guiada</h2>
    <p>Para lançar à mão no SAP sem procurar OP nem digitar. A fila segue a escolha de <b>Quais OPs consumir</b>, logo abaixo. Aqui só se copia texto: quem registra é você.</p>
    {auto&&<p className="notice" role="status">O robô também está registrando a MIGO sozinho. Para não trabalhar na mesma OP, desligue o registro automático antes de começar.</p>}
    {error&&<p className="notice danger" role="alert">{error}</p>}
    <div className="sap-updater-buttons">
      <button type="button" className={queue?'':'primary'} disabled={loading} onClick={()=>void load()}>{loading?'Montando a fila…':queue?'Atualizar a fila':'Começar'}</button>
      {current&&canFloat&&!mini&&<button type="button" onClick={()=>void float()}>Deixar por cima do SAP</button>}
      {mini&&<button type="button" onClick={()=>mini.close()}>Trazer de volta</button>}
    </div>
    {queue&&!current&&<p role="status">{orders.length===0?'Nenhuma OP para lançar com a escolha atual. Mude Quais OPs consumir para ver mais.':'Fila terminada.'}{empty.length>0&&<> <span>{empty.length===1?'1 OP ficou de fora porque só falta peça sem saldo.':`${empty.length} OPs ficaram de fora porque só falta peça sem saldo.`}</span></>}{skipped.length>0&&<> <button type="button" className="link" onClick={()=>setSkipped([])}>{skipped.length===1?'Voltar para a que pulei':`Voltar para as ${skipped.length} que pulei`}</button></>}</p>}
    {card&&(mini?<>{createPortal(card,mini.document.body)}<p role="status">A MIGO guiada está na janela por cima do SAP.</p></>:card)}
    {!!queue?.done.length&&<details className="migo-guide-done"><summary>{queue.done.length===1?'1 OP feita, esperando a próxima MB51':`${queue.done.length} OPs feitas, esperando a próxima MB51`}</summary>
      <p>Elas voltam para a fila se a MB51 mostrar que ainda falta algo com saldo.</p>
      <ul>{queue.done.map(item=><li key={item.op}><b translate="no">{item.op}</b><small>{new Date(item.at).toLocaleString('pt-BR')}</small><button type="button" className="link" onClick={()=>undo(item.op)}>Não foi feita</button></li>)}</ul></details>}
  </section>;
}
