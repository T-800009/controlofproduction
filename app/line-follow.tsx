import {useEffect,useState} from 'react';
import {requestJson} from '@/lib/api';
import type {LineSnapshot} from '@/lib/line-orders';
import type {UpdaterStatus} from '@/lib/stock-updater';

const ENDPOINT='/api/stock-updater';
type Preview={snapshot:LineSnapshot|null;error?:string;orders:{op:string;depot:string;bom:string;forecast?:boolean}[]};
const when=(value:string)=>new Date(value).toLocaleString('pt-BR');
const day=(value:string)=>value?value.slice(0,10).split('-').reverse().join('/'):'sem data';

/** O último chassi que entrou na linha por BOM e as OPs até ele: é o que a opção Normal da MIGO usa. */
export default function LineFollow({status,onChanged}:{status:UpdaterStatus|null;onChanged:()=>void}){
  const [preview,setPreview]=useState<Preview|null>(null),[loading,setLoading]=useState(false),[error,setError]=useState('');
  const read=status?.line?.at||'';
  useEffect(()=>{let alive=true;
    requestJson(ENDPOINT+'?report=LINE').then((body:Preview)=>{if(alive)setPreview(body);},(e:Error)=>{if(alive)setError(e.message);});
    return ()=>{alive=false;};
  },[read,status?.reports?.MIGO?.updatedAt]);
  async function refresh(){
    setLoading(true);setError('');
    try{setPreview(await requestJson(ENDPOINT+'?report=LINE&fresh=1'));onChanged();}catch(e){setError((e as Error).message);}finally{setLoading(false);}
  }
  const snapshot=preview?.snapshot,orders=preview?.orders||[],old=!!snapshot&&Date.now()-Date.parse(snapshot.controlAt)>24*3600_000;
  return <div className="line-follow" role="group" aria-label="Linha pelo BOM × VIN">
    <h3>Linha pelo BOM × VIN</h3>
    <p>O último chassi que entrou na linha em cada BOM. Na opção <b>Normal</b>, o robô faz a MIGO das OPs até ele.</p>
    {!!snapshot?.boms.length&&<ul className="line-follow-boms">{snapshot.boms.map(bom=>{
      const count=orders.filter(order=>order.bom===bom.name).length;
      return <li key={bom.dataset}><b>{bom.name}</b><span>Última: OP {bom.last!.op}{bom.last!.forecast&&' (prevista)'} · chassi {bom.last!.vin.slice(-8)} · {bom.last!.entry?'entrou em '+day(bom.last!.entry):'saiu em '+day(bom.last!.exit)}</span><em>{count?`${count} para a MIGO`:'nada a fazer'}</em></li>;
    })}</ul>}
    {snapshot&&!snapshot.boms.length&&<p>Nenhum chassi na linha com OP nas BOMs BC12 e BC10.</p>}
    <div className="sap-updater-buttons">
      <button type="button" disabled={loading} onClick={()=>void refresh()}>{loading?'Lendo a linha…':'Ler a linha agora'}</button>
    </div>
    {snapshot&&<p className={old?'line-follow-old':undefined}>Controle de produção importado em {when(snapshot.controlAt)}. {old?'Se a linha andou depois disso, importe o controle novo no BOM × VIN.':''} Leitura de {when(snapshot.at)}.</p>}
    {orders.length>0&&<details><summary>Ver as {orders.length} OPs</summary><p className="line-follow-list">{orders.map(order=><span key={order.op}>{order.op}{order.forecast&&' (prevista)'}</span>)}</p></details>}
    {(error||preview?.error)&&<p className="notice danger" role="alert">{error||preview?.error}</p>}
  </div>;
}
