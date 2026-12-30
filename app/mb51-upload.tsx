import {useRef,useState} from 'react';
import {Upload} from 'lucide-react';
import {requestJson} from '@/lib/api';
import {readMovements} from '@/lib/mb51-file-read';
import {joinUploads,packMovements,wholeOrders} from '@/lib/mb51-file';
import {orderKey} from '@/lib/mb51-evidence';
import {OP_STATUS_LABELS,type OpStatus} from '@/lib/op-status';
import {orderChanges,photograph,sortChanges,type OrderChange,type OrderPhoto} from '@/lib/order-changes';
import type {FileMail} from '@/lib/stock-updater';
import {checkOrders,ROUND_EVENT} from './auto-round';

type Bom={dataset:string;name:string;ops:string[]};
type Result={file:string;at:string;rows:number;orders:number;outside:number;partial:string[];failed:string[];changes:OrderChange[]};
const count=(value:number)=>value.toLocaleString('pt-BR');
const amount=(value:number)=>value.toLocaleString('pt-BR',{maximumFractionDigits:3});
const LIMIT=50*1024*1024;

/** Lê o arquivo, guarda no site e confere cada BOM antes e depois. `step` diz em que ponto está. */
async function analyse(file:File,step:(text:string)=>void):Promise<Result>{
  if(file.size>LIMIT)throw Error('Use uma MB51 de até 50 MB.');
  const at=new Date(Math.min(file.lastModified||Date.now(),Date.now())).toISOString();
  step('Lendo o arquivo…');
  const [client,send,listed]=await Promise.all([import('@/lib/automatic-client'),import('./grafico-send'),
    requestJson('/api/data') as Promise<{id:string;name:string;revision?:string;version?:string;ops?:string[]}[]>]);
  const boms:Bom[]=listed.filter(bom=>bom.id.startsWith('consumo:')&&bom.version!=='seed'&&bom.ops?.length).map(bom=>({dataset:bom.id,name:[bom.name,bom.revision].filter(Boolean).join(' '),ops:bom.ops!.map(String)}));
  if(!boms.length)throw Error('Cadastre as OPs no BOM × OP antes de enviar a MB51.');
  const rows=await readMovements(await file.arrayBuffer(),boms.flatMap(bom=>bom.ops)),found=new Set(rows.map(row=>orderKey(row.Ordem)));
  const touched=boms.filter(bom=>bom.ops.some(op=>found.has(orderKey(op))));
  client.clearAutomaticCache();send.freshSources();
  // Sem o que já foi enviado antes, gravar por cima perderia lançamentos: o erro interrompe aqui.
  const [previous,robot]=await Promise.all([client.readMb51File(),client.readRobotMb51()]);
  const before=new Map<string,Map<string,OrderPhoto>>(),failed:string[]=[];
  for(const [index,bom] of touched.entries()){
    step(`Vendo como estava a ${bom.name} (${index+1} de ${touched.length})…`);
    try{
      const [sources,checks]=await Promise.all([send.loadGraficoSources(bom.dataset),requestJson('/api/checks?id='+encodeURIComponent(bom.dataset)) as Promise<{checks?:Record<string,boolean>}>]);
      before.set(bom.dataset,photograph(sources.rows,sources.ops,sources.statuses,checks.checks));
    }catch(error){throw Error(`Não consegui ler como a ${bom.name} estava, então nada foi alterado. Tente de novo. Motivo: ${(error as Error).message}`);}
  }
  step('Guardando a MB51 no site…');
  const whole=new Set(wholeOrders(rows,[...robot,...previous?.rows||[]])),joined=joinUploads(rows,previous?.rows||[],new Set(boms.flatMap(bom=>bom.ops.map(orderKey))));
  await requestJson('/api/stock-updater',{action:'mb51-file',at,parts:await packMovements(joined),rows:joined.length,orders:[...whole],version:previous?.version||'new'},120_000);
  client.clearAutomaticCache();send.freshSources();
  const changes:OrderChange[]=[];
  for(const [index,bom] of touched.entries()){
    step(`Conferindo item por item a ${bom.name} (${index+1} de ${touched.length})…`);
    try{
      const {sources,checks,applied}=await checkOrders(bom.dataset);
      changes.push(...orderChanges(bom.name,before.get(bom.dataset)!,photograph(sources.rows,sources.ops,sources.statuses,checks||{}),new Map(applied.map(change=>[change.op,change.reason]))).filter(change=>found.has(orderKey(change.op))||change.from!==change.to));
    }catch(error){failed.push(`${bom.name} (${(error as Error).message})`);}
  }
  return {file:file.name,at,rows:rows.length,orders:found.size,outside:new Set(boms.flatMap(bom=>bom.ops.map(orderKey))).size-found.size,partial:[...found].filter(op=>!whole.has(op)).sort(),failed,changes};
}

const Status=({value}:{value:OpStatus})=><span className={`mb51-status ${value}`}>{OP_STATUS_LABELS[value]}</span>;
function Items({change}:{change:OrderChange}){
  // Só monta a tabela quando abre: são centenas de itens por OP.
  const [open,setOpen]=useState(false);
  if(!change.items.length)return null;
  return <details className="mb51-items" onToggle={event=>setOpen(event.currentTarget.open)}><summary>{change.items.length===1?'1 item com consumo diferente':`${count(change.items.length)} itens com consumo diferente`}</summary>
    {open&&<div className="audit-scroll"><table><thead><tr><th>Material</th><th>Descrição</th><th className="num">Antes</th><th className="num">Agora</th><th className="num">Falta</th></tr></thead>
      <tbody>{change.items.map(item=><tr key={item.material+item.unit}><td data-label="Material" translate="no">{item.material}</td><td data-label="Descrição" translate="no">{item.description}</td><td data-label="Antes" className="num">{amount(item.before)}</td><td data-label="Agora" className="num">{amount(item.after)}</td><td data-label="Falta" className="num">{item.pending===null?'Conferir':amount(item.pending)}</td></tr>)}</tbody></table></div>}</details>;
}
function Orders({changes}:{changes:OrderChange[]}){
  return <ul className="mb51-orders">{changes.map(change=><li key={change.bom+change.op}>
    <div className="mb51-order"><b translate="no">{change.op}</b><small translate="no">{change.bom}</small></div>
    <div><p>{change.from!==change.to?<><Status value={change.from}/> <span>passou para</span> <Status value={change.to}/></>:<><Status value={change.to}/> <span>continua igual</span></>}</p>
      <p className="mb51-count"><span>{`${count(change.done)} de ${count(change.total)} itens atendidos.`}</span>{change.done!==change.doneBefore&&<> <span>{`Antes eram ${count(change.doneBefore)}.`}</span></>}{change.missing>0&&<> <span>{change.missing===1?'Falta 1.':`Faltam ${count(change.missing)}.`}</span></>}</p>
      <Items change={change}/></div>
  </li>)}</ul>;
}
function Outcome({result}:{result:Result}){
  const {status,items,same,kept}=sortChanges(result.changes);
  return <div className="mb51-result" role="status">
    <h3>{status.length===0?'Nenhuma OP mudou de situação':status.length===1?'1 OP mudou de situação':`${count(status.length)} OPs mudaram de situação`}</h3>
    <p><span>{`MB51 salva em ${new Date(result.at).toLocaleString('pt-BR')}, com ${count(result.rows)} lançamentos de ${count(result.orders)} OPs do site.`}</span>{status.length+items.length===0&&<> <span>Ela não traz nenhum consumo que o site ainda não tivesse.</span></>}</p>
    {!!result.failed.length&&<p className="notice danger" role="alert">{`BOM não conferida: ${result.failed.join('; ')}`}</p>}
    {status.length>0&&<Orders changes={status}/>}
    {items.length>0&&<><h3>{items.length===1?'1 OP teve consumo novo e ficou na mesma situação':`${count(items.length)} OPs tiveram consumo novo e ficaram na mesma situação`}</h3><Orders changes={items}/></>}
    {same.length>0&&<details><summary>{same.length===1?'1 OP sem nenhuma diferença':`${count(same.length)} OPs sem nenhuma diferença`}</summary><p className="audit-ops" translate="no">{same.map(change=>change.op).join(' ')}</p></details>}
    {kept.length>0&&<details><summary>{kept.length===1?'1 OP com cor diferente do que a MB51 mostra':`${count(kept.length)} OPs com cor diferente do que a MB51 mostra`}</summary>
      <p>O site não troca a cor sozinho quando a equipe marcou a OP depois desta MB51, quando a BOM está fora de produção, quando a OP veio incompleta no arquivo ou quando a MIGO ainda pede peça fora da BOM. Confira e marque no BOM × OP.</p>
      <ul className="mb51-kept">{kept.map(change=><li key={change.bom+change.op}><b translate="no">{change.op}</b> <Status value={change.to}/> <span>{change.missing===0?'tudo atendido na MB51':change.missing===1?'falta 1 item':`faltam ${count(change.missing)} itens`}</span></li>)}</ul></details>}
    {result.partial.length>0&&<details><summary>{result.partial.length===1?'1 OP veio incompleta no arquivo':`${count(result.partial.length)} OPs vieram incompletas no arquivo`}</summary>
      <p>O site já conhecia lançamentos destas OPs que não estão neste arquivo, ou ele traz poucos materiais delas. O consumo novo foi somado, mas nenhuma verde volta para amarela por causa dele. Exporte sem filtro de material e com o período inteiro.</p><p className="audit-ops" translate="no">{result.partial.join(' ')}</p></details>}
    {result.outside>0&&<p>{result.outside===1?'1 OP do site não aparece neste arquivo e ficou como estava.':`${count(result.outside)} OPs do site não aparecem neste arquivo e ficaram como estavam.`}</p>}
  </div>;
}

const MAIL:Record<Exclude<FileMail,'hour'>,string>={
  started:'Montando os e-mails do dia agora. O Outlook do computador com o robô envia. Deixe esta aba aberta até aparecer o aviso.',
  offline:'Falta abrir o robô (Atualizar Saldos) no Windows para usar o Outlook. Não precisa do SAP. Assim que ele conectar, o e-mail sai sozinho, ainda hoje.',
  old:'O robô aberto é antigo e não envia o e-mail. Baixe o atual nesta página; quando ele conectar, o e-mail sai sozinho, ainda hoje.',
  busy:'O robô está terminando outra tarefa. O e-mail sai sozinho em seguida.',
  finished:'Todas as OPs das BOMs em produção estão concluídas: não precisa de e-mail.',
  sent:'Os e-mails de hoje já saíram. O site manda um por BOM em cada dia.',
  off:'O e-mail automático está desligado. Ligue em E-mail do BOM × OP, logo abaixo.',
};
function Mail({mail}:{mail:{mail:FileMail;hour:number}|{error:string}}){
  if('error' in mail)return <p className="notice danger" role="alert">{`O e-mail do dia não foi pedido: ${mail.error}`}</p>;
  return <p className="notice mb51-mail" role="status"><b>E-mail do dia</b> <span>{mail.mail==='hour'?`Sai sozinho a partir das ${String(mail.hour).padStart(2,'0')}:00, com o robô aberto.`:MAIL[mail.mail]}</span></p>;
}
/** Botão "Enviar MB51 nova": o site confere os itens de cada OP e decide se a situação muda. */
export function useMb51Upload(){
  const input=useRef<HTMLInputElement>(null),[step,setStep]=useState(''),[error,setError]=useState(''),[result,setResult]=useState<Result|null>(null),[mail,setMail]=useState<{mail:FileMail;hour:number}|{error:string}|null>(null);
  /** O mesmo e-mail que saía no fim da rodada do robô: mesmas pessoas, um por BOM em cada dia. */
  async function mailOfDay(){
    try{
      const next=await requestJson('/api/stock-updater',{action:'email-after-file'}) as {mail:FileMail;hour:number};
      setMail(next);if(next.mail==='started')window.dispatchEvent(new Event(ROUND_EVENT));
    }catch(e){setMail({error:(e as Error).message});}
  }
  async function send(file?:File){
    if(!file||step)return;
    setError('');setResult(null);setMail(null);setStep('Lendo o arquivo…');
    try{setResult(await analyse(file,setStep));await mailOfDay();}
    catch(e){setError((e as Error).message);}
    finally{setStep('');if(input.current)input.current.value='';}
  }
  return {
    working:!!step,
    button:<><input ref={input} type="file" hidden accept=".xlsx,.xls,.xlsm,.csv,.txt" aria-label="Arquivo da MB51" onChange={event=>void send(event.target.files?.[0])}/>
      <button type="button" className="primary" disabled={!!step} onClick={()=>input.current?.click()}><Upload size={16} aria-hidden="true"/>{step?'Analisando…':'Enviar MB51 nova'}</button></>,
    outcome:<>{step&&<p role="status">{step}</p>}{error&&<p className="notice danger" role="alert">{error}</p>}{mail&&<Mail mail={mail}/>}{result&&<Outcome result={result}/>}</>,
  };
}
