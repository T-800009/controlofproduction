import type {AnaConsumptionAudit} from '@/lib/ana-consumption-audit';
import {useMemo,useState} from 'react';
import {ArrowUpRight,ChevronLeft,ChevronRight} from 'lucide-react';
import {orderFlagLabels,orderFlagColors,orderFlagOrder,type AnaOrderFlag,type AnaOrderOverview} from '@/lib/ana-overview';
const fmt=(n:number)=>n.toLocaleString('pt-BR');
const parts=['complete','shortage','excess','review','incomplete'] as const;
const partLabels={complete:'Sem diferenças',shortage:'KOB1 abaixo da ZPP009',excess:'KOB1 acima da ZPP009',review:'Conferir dados',incomplete:'Base incompleta'};
type Props={consumptionAudit?:Map<string,AnaConsumptionAudit>;mb51Ready?:boolean;operationalLabels?:Record<string,string>;orders:AnaOrderOverview[];selected:string;flag:AnaOrderFlag|'all';onSelect:(op:string)=>void;onFlag:(flag:AnaOrderFlag|'all')=>void};

export default function AnaCharts({consumptionAudit,mb51Ready=false,operationalLabels={},orders,selected,flag,onSelect,onFlag}:Props){
 const [page,setPage]=useState(0);
 const counts=useMemo(()=>Object.fromEntries(orderFlagOrder.map(key=>[key,orders.filter(op=>op.flag===key).length])) as Record<AnaOrderFlag,number>,[orders]);
 const list=useMemo(()=>orders.filter(op=>(flag==='all'||op.flag===flag)&&(selected==='all'||selected===op.op)),[orders,flag,selected]);
 const pages=Math.max(1,Math.ceil(list.length/6)),current=Math.min(page,pages-1),visible=list.slice(current*6,current*6+6);
 let offset=0;
 const selectedOrder=orders.find(op=>op.op===selected);
 return <section className="ana-charts" id="ana-panorama" aria-label="Gráficos do CHECK BOMS">
  <article className="panel ana-order-chart"><header><p className="eyebrow">PANORAMA DAS ORDENS</p><h3>O que precisa de atenção?</h3><p>Situação da conferência documental das OPs deste recorte. O status operacional do portal aparece em cada cartão.</p></header>
   <div className="ana-donut-layout"><svg viewBox="0 0 180 180" role="img" aria-label="Ordens por situação (detalhe na legenda ao lado)">
    <circle cx="90" cy="90" r="68" fill="none" className="w-chart-ring" strokeWidth="18"/>
    {orderFlagOrder.map(key=>{const length=counts[key]/Math.max(orders.length,1)*100,start=offset;offset+=length;return length>0?<circle key={key} cx="90" cy="90" r="68" pathLength="100" fill="none" style={{stroke:orderFlagColors[key]}} strokeWidth="18" strokeDasharray={`${length} ${100-length}`} strokeDashoffset={-start} transform="rotate(-90 90 90)"><title>{orderFlagLabels[key]}: {counts[key]} OPs</title></circle>:null;})}
    <text x="90" y="87" textAnchor="middle" className="ana-donut-number">{fmt(orders.length)}</text><text x="90" y="109" textAnchor="middle" className="ana-donut-label">ORDENS</text>
   </svg><div className="ana-chart-legend">{orderFlagOrder.map(key=><button key={key} type="button" aria-pressed={flag===key} onClick={()=>{setPage(0);onFlag(flag===key?'all':key);}}><i style={{background:orderFlagColors[key]}}/><span>{orderFlagLabels[key]}</span><b>{fmt(counts[key])}</b></button>)}</div></div>
   <div className="ana-chart-explanation"><i/>As barras comparam KOB1 e ZPP009. Uma diferença entre essas fontes não comprova ausência de consumo na MB51. As evidências 261/262 aparecem nos cartões e na tabela.</div>
  </article>
  <article className="panel ana-components-chart"><header><div><p className="eyebrow">CONFERÊNCIA DOS COMPONENTES</p><h3>Materiais por ordem</h3><p>Selecione uma OP para abrir os materiais e as observações. As barras mostram KOB1 × ZPP009; os lançamentos da MB51 aparecem separadamente.</p></div>{selected!=='all'&&<button onClick={()=>onSelect('all')}>Todas as OPs</button>}</header>
   <div className="ana-component-legend">{parts.map(key=><span key={key}><i className={'ana-part '+key}/>{partLabels[key]}</span>)}</div>
   <div className="ana-op-bars">{visible.map(op=><button type="button" key={op.op} className={'ana-op-bar '+op.flag} aria-pressed={selected===op.op} onClick={()=>onSelect(op.op)} aria-label={`OP ${op.op}. ${orderFlagLabels[op.flag]}. ${op.complete} sem diferenças de ${op.total} materiais. Abrir conferência e observações.`}>
    <span className="ana-op-card-top"><span className="ana-op-bar-label"><b>OP {op.op}</b><small>{mb51Ready&&(consumptionAudit?.get(op.op)?.withoutKob||0)>0?'MB51 com lançamentos · conciliar KOB1':orderFlagLabels[op.flag]}</small>{operationalLabels[op.op]&&<small>Portal: {operationalLabels[op.op]}</small>}</span><span className="ana-op-card-total"><b>{fmt(op.total)}</b><small>{op.total?'materiais':'sem dados nas fontes'}</small></span><ArrowUpRight size={17} aria-hidden="true"/></span>
    {mb51Ready&&<span className="ana-mb51-op-count"><b>{consumptionAudit?.get(op.op)?.posted||0}</b> materiais com movimentos 261/262 na MB51{(consumptionAudit?.get(op.op)?.withoutKob||0)>0&&<small>{consumptionAudit?.get(op.op)?.withoutKob} sem linha na KOB1 lida · confira os documentos</small>}</span>}
    <span className="ana-bar-content"><span className="ana-bar-track" aria-hidden="true">{parts.map(key=>op[key]>0&&<i key={key} className={'ana-part '+key} style={{width:op[key]/Math.max(op.total,1)*100+'%'}} title={`${partLabels[key]}: ${op[key]}`}/>)}</span><span className="ana-bar-values">{parts.filter(key=>op[key]>0).map(key=><span className={'ana-count '+key} key={key}><i className={'ana-part '+key} aria-hidden="true"/><b>{fmt(op[key])}</b><span>{partLabels[key]}</span></span>)}</span></span>
   </button>)}{!visible.length&&<p>Nenhuma OP nesta situação.</p>}</div>
   <div className="ana-chart-pagination"><span>{list.length?`${current*6+1}–${Math.min((current+1)*6,list.length)} de ${fmt(list.length)} OPs`:'Nenhuma OP no filtro'}</span><div><button disabled={current===0} onClick={()=>setPage(current-1)} aria-label="OPs anteriores"><ChevronLeft size={16}/></button><span>{current+1} / {pages}</span><button disabled={current+1>=pages} onClick={()=>setPage(current+1)} aria-label="Próximas OPs"><ChevronRight size={16}/></button></div></div>
  </article>
  {selectedOrder&&<div className={'ana-selected-order panel '+selectedOrder.flag}><div><span>OP {selectedOrder.op}</span><b>{orderFlagLabels[selectedOrder.flag]}</b><p>{selectedOrder.confirmation||'Sem evidência de apontamento nesta leitura da COOIS'}</p></div><div><b>{fmt(selectedOrder.complete)} / {fmt(selectedOrder.total)}</b><span>materiais sem diferenças</span></div><p>{!selectedOrder.total?'Sem materiais nas fontes: conclusão suspensa.':selectedOrder.incomplete?'Base incompleta: conclusão suspensa.':`${fmt(selectedOrder.shortage)} abaixo da BOM · ${fmt(selectedOrder.excess)} acima · ${fmt(selectedOrder.review)} a conferir.`}</p></div>}
 </section>;
}


