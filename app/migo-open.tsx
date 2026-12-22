import {useEffect,useState} from 'react';
import {requestJson} from '@/lib/api';
import {opItemMaterialKey} from '@/lib/op-items';
import type {MigoOpenItem,MigoOpenOrder} from '@/lib/stock-updater';

export type MigoOpenOrders=Record<string,MigoOpenOrder>;
const quantity=(item:MigoOpenItem)=>item.missing==null?'conferir':`${item.missing.toLocaleString('pt-BR',{maximumFractionDigits:3})} ${item.unit}`;

/** Faltas que o robô da MIGO gravou nesta BOM; relidas a cada 15 s com a aba visível. */
export function useMigoOpen(dataset:string):MigoOpenOrders{
 const [orders,setOrders]=useState<MigoOpenOrders>({});
 useEffect(()=>{
  let alive=true;setOrders({});
  const load=()=>requestJson('/api/migo-open?id='+encodeURIComponent(dataset)).then((body:{orders?:MigoOpenOrders})=>{
   if(!alive)return;const next=body?.orders||{};
   setOrders(current=>JSON.stringify(current)===JSON.stringify(next)?current:next);
  }).catch(()=>{});
  void load();
  const timer=setInterval(()=>{if(document.visibilityState==='visible')void load();},15_000);
  return()=>{alive=false;clearInterval(timer);};
 },[dataset]);
 return orders;
}
export function migoOpenItem(orders:MigoOpenOrders,op:unknown,material:unknown){
 return orders[String(op)]?.items.find(item=>item.material&&opItemMaterialKey(item.material)===opItemMaterialKey(material));
}
/** O que o SAP ainda pede em cada OP, visível antes mesmo de a MB51 terminar. */
export function MigoOpenPanel({orders,op,done,onSelect}:{orders:MigoOpenOrders;op:string;done:(op:string)=>boolean;onSelect:(op:string)=>void}){
 const list=Object.entries(orders).filter(([order,entry])=>(op==='all'?entry.items.length>0&&!done(order):order===op)).sort(([a],[b])=>a.localeCompare(b));
 if(!list.length)return null;
 const total=list.reduce((sum,[,entry])=>sum+entry.items.length,0);
 return <section className="migo-open" aria-label="Em falta na MIGO">
  <h3>{total?`Em falta na MIGO: ${total} ${total===1?'item':'itens'}${op==='all'?` em ${list.length} ${list.length===1?'OP':'OPs'}`:''}`:'MIGO: nada em falta nesta OP'}</h3>
  {list.map(([order,entry])=><details key={order} open={op!=='all'||list.length<=3}>
   <summary><b>OP {order}</b> · {entry.items.length} em falta · conferido em {new Date(entry.at).toLocaleString('pt-BR')}{entry.document?` · documento ${entry.document}`:''}</summary>
   {entry.items.length>0&&<ul>{entry.items.map(item=><li key={item.material+item.description}><b translate="no">{item.material||'sem código'}</b><span translate="no">{item.description}</span><strong>{quantity(item)}</strong><small>{item.reason} · {item.depot}{item.inBom?'':' · fora da BOM do site'}</small></li>)}</ul>}
   {op==='all'&&<button type="button" className="link" onClick={()=>onSelect(order)}>Abrir a OP</button>}
  </details>)}
 </section>;
}
