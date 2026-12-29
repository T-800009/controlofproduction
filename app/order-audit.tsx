import {useState} from 'react';
import {requestJson} from '@/lib/api';
import {clearAutomaticCache} from '@/lib/automatic-worker-client';
import type {Dataset} from '@/lib/materials';
import type {AuditOrder,BomAudit,LooseVersion,OrderReason} from '@/lib/order-audit';
import type {MigoResult,UpdaterStatus} from '@/lib/stock-updater';

const ENDPOINT='/api/stock-updater';
type Audit={at:string;coois:{error:string;lines:number;orders:number};boms:BomAudit[];loose:LooseVersion[];orders:AuditOrder[]};
const when=(value:string)=>new Date(value).toLocaleString('pt-BR');
const LAST:Record<MigoResult['status'],string>={posted:'Registrada',checked:'Conferida',empty:'Sem itens em aberto na MIGO',error:'Erro',uncertain:'Sem confirmação do SAP'};
/** Na ordem em que interessa: primeiro o que entra, depois o que está parado e pode andar. */
const REASONS:{id:OrderReason;label:string;help:string}[]=[
  {id:'next',label:'Entram na próxima rodada',help:'O robô abre estas OPs na MIGO.'},
  {id:'queue',label:'Esperam a vez',help:'Passam do limite de OPs por rodada. Entram nas próximas.'},
  {id:'not-marked',label:'Não iniciadas, fora do modo atual',help:'Para o robô consumir também estas, escolha “Todas” em Quais OPs consumir.'},
  {id:'robot-only',label:'Amarelas pintadas pelo portal, fora do modo atual',help:'No modo atual só entram as que você marcou à mão. Escolha “Todas” para incluir estas.'},
  {id:'reopened',label:'Estavam Concluídas e voltaram para amarela',help:'Esperam a sua liberação: marque a OP no BOM × OP ou use a opção abaixo.'},
  {id:'recent',label:'Vazias ou com erro na última tentativa',help:'A MIGO não trouxe item ou deu erro. O robô tenta de novo 24 horas depois.'},
  {id:'idle',label:'Só falta peça sem saldo',help:'Tudo que tinha saldo já saiu. Voltam para a fila quando o 7000 ou o 7001 receber a peça.'},
  {id:'complete',label:'Concluídas no site',help:'O robô não abre OP verde.'},
  {id:'no-depot',label:'Modelo sem consumo automático',help:'O robô consome só BC12 (7000) e BC10 (7001).'},
];
const Ops=({list}:{list:string[]})=><code className="audit-ops">{list.join(' ')}</code>;

/** Confere as OPs da COOIS com as BOMs do site e mostra por que cada OP entra ou não na MIGO. */
export default function OrderAudit({status,busy,change}:{status:UpdaterStatus|null;busy:boolean;change:(data:unknown)=>Promise<void>}){
  const [audit,setAudit]=useState<Audit|null>(null),[from,setFrom]=useState('2026-12'),[loading,setLoading]=useState(false),[error,setError]=useState('');
  async function load(){
    setLoading(true);setError('');
    try{setAudit(await requestJson(ENDPOINT+'?report=AUDIT'+(from?'&from='+from:'')));}catch(e){setError((e as Error).message);}finally{setLoading(false);}
  }
  async function add(bom:BomAudit){
    const count=bom.missing.length;
    if(!window.confirm(`Colocar ${count===1?'1 OP':`${count} OPs`} da COOIS na BOM ${bom.name}?\n\n${bom.missing.join(' ')}\n\nNo modo Todas, o robô passa a consumir ${count===1?'essa OP':'essas OPs'} também.`))return;
    setLoading(true);setError('');
    try{
      const target=((await requestJson('/api/data')) as Dataset[]).find(entry=>entry.id===bom.dataset);
      if(!target)throw Error('Esta BOM não está mais cadastrada. Atualize a página.');
      await requestJson('/api/data-meta',{id:target.id,version:target.version,name:target.name,revision:target.revision,ops:[...new Set([...(target.ops||[]).map(String),...bom.missing])]});
      clearAutomaticCache();
    }catch(e){setError((e as Error).message);setLoading(false);return;}
    await load();
  }
  async function release(on:boolean){
    if(on&&!window.confirm('Lançar também nas OPs que estavam Concluídas e voltaram para amarela?\n\nVale para 10, 20, 30 e Todas. O robô baixa o estoque dessas OPs no SAP sem perguntar de novo. Para desfazer, só com estorno (262).'))return;
    await change({action:'migo-reopened',on});await load();
  }
  const scope=status?.migoScope||'yellow',auto=!!status?.migo?.enabled&&!!status.migo.post,reopened=audit?.orders.filter(order=>order.reason==='reopened').length||0;
  const closed=audit?.orders.filter(order=>order.closed&&order.reason!=='complete'&&order.reason!=='no-depot').length||0,different=audit?.boms.filter(bom=>!bom.equal).length||0;
  return <section className="sap-updater-panel order-audit" aria-label="Conferência das OPs">
    <h2>Conferência das OPs</h2>
    <p>Compara a COOIS da planilha com as OPs de cada BOM do site e mostra por que cada OP entra ou não na MIGO. Só lê: nada muda no SAP.</p>
    <div className="sap-updater-buttons audit-from"><label>Contar a partir de<input type="month" value={from} onChange={event=>{setFrom(event.target.value);setAudit(null);}}/></label><button type="button" disabled={busy||loading} onClick={()=>void load()}>{loading?'Conferindo…':audit?'Conferir de novo':'Conferir com a COOIS'}</button></div>
    {error&&<p className="notice danger" role="alert">{error}</p>}
    {audit&&<>
      <h3>COOIS × BOM × OP</h3>
      {audit.coois.error?<p className="notice danger" role="alert">{audit.coois.error}</p>:<>
        <p role="status">{different?different===1?'1 BOM está diferente da COOIS.':`${different} BOMs estão diferentes da COOIS.`:'Todas as BOMs estão iguais à COOIS.'}{` A planilha tem ${audit.coois.orders.toLocaleString('pt-BR')} OPs em ${audit.coois.lines.toLocaleString('pt-BR')} linhas.`}{audit.coois.lines>audit.coois.orders&&' OP repetida conta uma vez.'}</p>
        <div className="audit-scroll"><table>
          <thead><tr><th>BOM</th><th className="num">Na COOIS</th><th className="num">No site</th><th>Resultado</th></tr></thead>
          <tbody>{audit.boms.map(bom=><tr key={bom.dataset}>
            <td><b>{bom.name}</b></td><td className="num" data-label="COOIS">{bom.coois}</td><td className="num" data-label="Site">{bom.site}</td>
            <td>{bom.equal?<span className="audit-ok">Igual</span>:<ul className="audit-diff">
              {bom.version===null&&<li>O nome da BOM não tem o número da versão (ex.: 1588), então não dá para comparar.</li>}
              {bom.missing.length>0&&<li><b>{`Faltam no site: ${bom.missing.length}`}</b> <Ops list={bom.missing}/> <button type="button" disabled={busy||loading} onClick={()=>void add(bom)}>Colocar no site</button></li>}
              {bom.missingClosed.length>0&&<li><b>{`Faltam no site, já encerradas no SAP: ${bom.missingClosed.length}`}</b> <Ops list={bom.missingClosed}/></li>}
              {bom.extra.length>0&&<li><b>{`No site e fora da COOIS: ${bom.extra.length}`}</b> <Ops list={bom.extra}/></li>}
              {bom.other.length>0&&<li><b>{`Com outra versão na COOIS: ${bom.other.length}`}</b> <Ops list={bom.other.map(item=>`${item.op} (${item.version})`)}/></li>}
              {bom.repeated.length>0&&<li><b>{`Repetidas em outra BOM do site: ${bom.repeated.length}`}</b> <Ops list={bom.repeated}/></li>}
              {bom.version!==null&&!bom.coois&&bom.site>0&&<li>{`Nenhuma OP da versão ${bom.version} na COOIS.`}</li>}
            </ul>}{bom.older>0&&<small className="audit-older">{bom.older===1?'1 OP mais antiga fora da conta.':`${bom.older} OPs mais antigas fora da conta.`}</small>}</td>
          </tr>)}</tbody>
        </table></div>
        {audit.loose.length>0&&<div className="notice"><p><b>OPs abertas na COOIS sem BOM no site.</b> O robô não consome OP que não está em nenhuma BOM.</p>
          <ul className="audit-diff">{audit.loose.map(entry=><li key={entry.model+entry.version}><b>{`${entry.model} ${entry.version}: ${entry.open===1?'1 OP':`${entry.open} OPs`}`}</b> <Ops list={entry.ops}/></li>)}</ul></div>}
      </>}
      <h3>Por que cada OP entra ou não na MIGO</h3>
      {status?.migoHold?<p className="notice danger" role="alert">O registro está travado por uma OP sem confirmação. Enquanto você não liberar em Consumo na MIGO, nenhuma OP é registrada.</p>
        :!auto&&<p className="notice" role="status">O registro automático está desligado. As OPs só são consumidas quando alguém clica em Registrar.</p>}
      {closed>0&&<p className="notice" role="status">{closed===1?'1 OP que ainda não terminou no site já está encerrada no SAP (ENTE ou LOCK).':`${closed} OPs que ainda não terminaram no site já estão encerradas no SAP (ENTE ou LOCK).`} Nelas a MIGO normalmente não traz item para consumir. Quem reabre a ordem é o PCP.</p>}
      {REASONS.map(reason=>{const list=audit.orders.filter(order=>order.reason===reason.id);return list.length>0&&<details key={reason.id} className="audit-reason">
        <summary><b>{list.length}</b> {reason.label}</summary>
        <p>{reason.help}</p>
        <div className="audit-scroll"><table>
          <thead><tr><th>OP</th><th>BOM</th><th>SAP</th><th>Última MIGO</th></tr></thead>
          <tbody>{list.map(order=><tr key={order.op}><td><b>{order.op}</b></td><td>{order.bom}</td><td data-label="SAP">{order.closed?<span className="audit-closed">{order.closed}</span>:'Aberta'}</td>
            <td>{order.last?<>{LAST[order.last.status as MigoResult['status']]||order.last.status} <small>{when(order.last.at)}</small>{order.last.document&&<small>{`Documento ${order.last.document}`}</small>}{order.last.status!=='posted'&&order.last.message&&<small>{order.last.message}</small>}</>:'Nunca aberta pelo robô'}
              {!!order.missing&&<small>{order.missing===1?'1 peça em falta':`${order.missing} peças em falta`}</small>}{order.until&&<small>{`Tenta de novo em ${when(order.until)}`}</small>}</td></tr>)}</tbody>
        </table></div>
      </details>;})}
      {(reopened>0||status?.migoReopened)&&<label className="audit-release"><input type="checkbox" checked={!!status?.migoReopened} disabled={busy||loading||scope==='yellow'||scope==='line'} onChange={e=>void release(e.target.checked)}/> Lançar também nas OPs que estavam Concluídas (vale para 10, 20, 30 e Todas)</label>}
    </>}
  </section>;
}
