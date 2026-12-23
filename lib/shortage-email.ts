/**
 * E-mail de faltas de uma BOM: o que a MIGO deixou sem consumir, comparado com o
 * BOM × OP (BOM − MB51) e com os saldos dos depósitos. Só monta o conteúdo; quem lê
 * o banco é worker/shortage-email.ts e quem envia é o Outlook do computador do robô.
 */
import {renderReport,type ReportBlock,type ReportCell,type Tone} from './email-report.ts';
import {opItemMaterialKey} from './op-items.ts';
import {progressLabel,type OpProgress} from './op-progress.ts';
import type {MigoOpenOrder,MigoOrder,MigoResult} from './stock-updater.ts';

/** Falta de um material numa OP pelo BOM × OP. pending null = o site não consegue afirmar. */
export type BomPending={material:string;description:string;unit:string;pending:number|null};
export type BomChart={name:string;complete:number;waiting:number;notStarted:number;ops:{op:string;status:'complete'|'waiting';progress?:OpProgress}[]};
export type ShortageInput={
  at:string;
  site:string;
  /** BOM do e-mail, como aparece no site. */
  name:string;
  orders:MigoOrder[];
  open:Record<string,MigoOpenOrder>;
  results:MigoResult[];
  /** Por OP; sem a OP = a MB51 do site não cobre essa OP. */
  pending:Record<string,Record<string,BomPending>>;
  /** Saldo livre por depósito e material; depósito ausente = sem leitura. */
  stock:Record<string,Record<string,number>>;
  /** Gráficos: situação de cada OP marcada e consumo por classe das que estão em espera. */
  charts?:BomChart[];
  /** OPs de BOM que não passa pela MIGO (BC22): a falta vem do BOM × OP (BOM − MB51). */
  fromBom?:string[];
  /** OPs em espera que o robô ainda não leu. */
  unread?:string[];
  mb51At?:string;
  /** Relatórios que falharam nesta rodada. */
  stale:string[];
};
export type ShortageAction='transfer'|'none'|'available'|'review';
export type ShortageItem={material:string;description:string;unit:string;depot:string;ops:string[];missing:number|null;own:number|null;warehouse:number|null;transfer:number;/** Faltou 2000 porque parte já foi sugerida em outro lugar. */claimed?:boolean;action:ShortageAction;label:string;notes:string[]};
export type Divergence={op:string;material:string;description:string;text:string};
export type Shortages={items:ShortageItem[];divergences:Divergence[];unconfirmed:{op:string;text:string}[];posted:number;checkedOps:number;/** Muda quando a falta ou as OPs sem conclusão mudam. */signature:{items:string;errors:string}};
/** O que já foi sugerido do 2000 nesta rodada, por material: vale para todas as BOMs. */
export type StockLedger=Map<string,number>;

const round=(value:number)=>Math.round(value*1000)/1000;
const fmt=(value:number|null)=>value===null?'—':value.toLocaleString('pt-BR',{maximumFractionDigits:3});
const when=(value:string)=>new Date(value).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'});
const ORDER:Record<ShortageAction,number>={none:0,transfer:1,review:2,available:3};

export function shortagesOf(input:ShortageInput,ledger:StockLedger=new Map()):Shortages{
  const groups=new Map<string,ShortageItem>(),divergences:Divergence[]=[],fromBom=new Set(input.fromBom);
  let checkedOps=0;
  for(const order of input.orders){
    const open=input.open[order.op];
    if(!open)continue;
    checkedOps++;
    const pending=input.pending[order.op],asked=new Set<string>();
    for(const item of open.items){
      const key=opItemMaterialKey(item.material)||`${order.op} sem código ${item.description}`,depot=item.depot||order.depot,id=depot+'|'+key;
      asked.add(key);
      const group=groups.get(id)||{material:item.material||'(sem código)',description:item.description,unit:item.unit,depot,ops:[],missing:0,own:null,warehouse:null,transfer:0,action:'review' as ShortageAction,label:'',notes:[]};
      group.ops.push(order.op);
      group.missing=group.missing===null||item.missing===null?null:round(group.missing+item.missing);
      if(item.reason&&item.reason!=='Sem saldo'&&!group.notes.includes(item.reason))group.notes.push(item.reason);
      groups.set(id,group);
      if(fromBom.has(order.op))continue;
      const expected=pending?.[key];
      if(!item.inBom)divergences.push({op:order.op,material:item.material,description:item.description,text:`A MIGO pede ${fmt(item.missing)} ${item.unit}; o item não está na BOM do site.`});
      else if(pending&&!expected)divergences.push({op:order.op,material:item.material,description:item.description,text:`A MIGO pede ${fmt(item.missing)} ${item.unit}; no site, a peça foi removida da BOM ou não vale para esta OP.`});
      else if(expected?.pending===0)divergences.push({op:order.op,material:item.material,description:item.description,text:`A MIGO pede ${fmt(item.missing)} ${item.unit}; pela MB51 o previsto na BOM já foi consumido.`});
      else if(expected?.pending!=null&&item.missing!==null&&round(expected.pending)!==round(item.missing))divergences.push({op:order.op,material:item.material,description:item.description,text:`MIGO: faltam ${fmt(item.missing)} ${item.unit}. BOM × OP: faltam ${fmt(expected.pending)} ${expected.unit}.`});
    }
    if(!fromBom.has(order.op))for(const [key,row] of Object.entries(pending||{}))if(row.pending&&!asked.has(key))divergences.push({op:order.op,material:row.material,description:row.description,text:`O BOM × OP espera mais ${fmt(row.pending)} ${row.unit}; a MIGO não pede este item.`});
  }
  // O 2000 é um saldo só: cada unidade é sugerida uma vez, mesmo se o material falta em outra BOM ou depósito.
  const items=[...groups.values()].sort((a,b)=>a.material.localeCompare(b.material)||a.depot.localeCompare(b.depot));
  for(const item of items){
    const key=opItemMaterialKey(item.material),own=input.stock[item.depot],warehouse=input.stock['2000'];
    item.own=own?own[key]??0:null;
    item.warehouse=warehouse?warehouse[key]??0:null;
    // Bloqueio, lote ou aviso do SAP: saldo não resolve, alguém precisa ler o motivo.
    if(item.notes.length){item.label='Ver o motivo';continue;}
    if(item.missing===null||item.own===null||item.warehouse===null){item.label='Conferir saldo';continue;}
    const need=round(item.missing-Math.max(0,item.own));
    if(need<=0){item.action='available';item.label=`Já há saldo no ${item.depot}`;continue;}
    const free=Math.max(0,round(item.warehouse-(ledger.get(key)||0)));
    item.transfer=round(Math.min(need,free));item.claimed=item.transfer<need&&(ledger.get(key)||0)>0;if(item.transfer)ledger.set(key,round((ledger.get(key)||0)+item.transfer));
    if(!item.transfer){item.action='none';item.label=item.warehouse>0?'2000 já comprometido':'Sem saldo no 2000';}
    else{item.action='transfer';item.label=item.transfer<need?`Transferir ${fmt(item.transfer)} · faltam ${fmt(round(need-item.transfer))}`:`Transferir ${fmt(item.transfer)} do 2000`;}
  }
  items.sort((a,b)=>ORDER[a.action]-ORDER[b.action]||(b.missing??0)-(a.missing??0)||a.material.localeCompare(b.material));
  const unconfirmed=input.results.filter(result=>['error','uncertain'].includes(result.status)).map(result=>({op:result.op,text:result.status==='uncertain'
    ?'Registro sem confirmação do SAP. Conferir na MB51 antes de lançar de novo.':'Não conferida nesta rodada: '+(result.message.split('||')[0].trim().slice(0,160)||'erro na MIGO')}));
  const signature={
    items:JSON.stringify(items.map(item=>[item.depot,opItemMaterialKey(item.material),item.missing,item.ops.slice().sort()]).sort((a,b)=>String(a).localeCompare(String(b)))),
    errors:JSON.stringify(unconfirmed.map(entry=>entry.op).sort()),
  };
  return {items,divergences,unconfirmed,posted:input.results.filter(result=>result.status==='posted').length,checkedOps,signature};
}

const TONE:Record<ShortageAction,Tone>={none:'red',transfer:'amber',review:'gray',available:'green'};
const plural=(n:number,one:string,many:string)=>`${n} ${n===1?one:many}`;
const MAX_ITEMS=80,MAX_DIVERGENCES=40;

const MAX_TILES=60,MAX_BARS=20;
/** Os gráficos da aba GRÁFICO, desenhados com células: chegam no Outlook sem anexo e sem imagem bloqueada. */
function chartBlocks(charts:BomChart[]):ReportBlock[]{
  const blocks:ReportBlock[]=[];
  for(const chart of charts){
    const shown=chart.ops.slice(-MAX_TILES),hidden=chart.ops.length-shown.length;
    blocks.push(
      {type:'section',title:'Status das OPs',note:[plural(chart.complete,'concluída','concluídas'),`${chart.waiting} aguardando Warehouse`,plural(chart.notStarted,'não iniciada','não iniciadas')].join(', ')+(hidden>0?`. Aqui, as ${shown.length} OPs mais recentes.`:'.')},
      {type:'tiles',items:shown.map(entry=>({label:entry.op.slice(-4),mark:entry.status==='complete'?'✓ 100%':entry.progress?.total?progressLabel(totalOf(entry.progress)):'Espera',tone:entry.status==='complete'?'green' as Tone:'amber' as Tone}))});
    const bars=chart.ops.filter(entry=>entry.status==='waiting'&&entry.progress?.total).slice(0,MAX_BARS);
    if(bars.length)blocks.push(
      {type:'section',title:'Materiais atendidos por OP',note:'BOM × MB51 e itens com OK, nas OPs aguardando Warehouse.'},
      {type:'progress',rows:bars.map(({op,progress})=>{
        const total=totalOf(progress!),percent=total.total?total.done/total.total*100:null;
        return {label:`OP ${op.slice(-4)}`,percent:percent===null?null:Math.min(percent,total.done===total.total?100:99),color:total.done===total.total?'#00854a':'#ffb224',
          value:`${progressLabel(total)} · `+(['A','B','C'] as const).map(name=>`${name} ${progressLabel(progress!.classes[name])}`).join(' · ')};
      })});
  }
  return blocks;
}
const totalOf=(progress:OpProgress)=>({total:progress.total,done:progress.done,pending:progress.pending,review:progress.review,percent:null});

/** Assunto e corpo. O texto é um relatório: sem saudação e sem pedido em nome de ninguém. */
export function shortageEmail(input:ShortageInput,found:Shortages=shortagesOf(input)):{subject:string;html:string}{
  const {items,divergences,unconfirmed}=found,count=(action:ShortageAction)=>items.filter(item=>item.action===action).length;
  const opsMissing=new Set(items.flatMap(item=>item.ops)).size,time=when(input.at),fromBom=new Set(input.fromBom),failed=new Set(unconfirmed.map(entry=>entry.op)),unread=(input.unread||[]).filter(op=>!failed.has(op));
  const headline=items.length?`${plural(items.length,'material','materiais')} em falta em ${plural(opsMissing,'OP','OPs')}`:found.checkedOps?'sem faltas':'sem leitura das OPs';
  const subject=`${input.name}: ${headline} · ${time}`;
  const blocks:ReportBlock[]=[
    {type:'header',eyebrow:'CONTROLE DE PRODUÇÃO',title:input.name,subtitle:`${headline[0].toUpperCase()+headline.slice(1)} · BR02 · rodada de ${time}`},
    {type:'kpis',items:[
      {label:'Materiais em falta',value:String(items.length),note:`em ${plural(opsMissing,'OP','OPs')}`,tone:items.length?'red':'green'},
      {label:'Transferir do 2000',value:String(count('transfer')),note:'há saldo no Warehouse',tone:'amber'},
      {label:'Sem saldo',value:String(count('none')),note:'nem no depósito nem no 2000',tone:'red'},
      input.results.length?{label:'OPs registradas',value:String(found.posted),note:'na MIGO, nesta rodada',tone:'green'}:{label:'OPs conferidas',value:String(found.checkedOps),note:fromBom.size?'pela MB51':'pela MIGO',tone:'green'},
    ]},
  ];
  if(input.stale.length)blocks.push({type:'callout',tone:'amber',title:'Dados que não atualizaram nesta rodada',text:`${input.stale.join(', ')}. A comparação usa a última leitura gravada no site.`});
  if(unconfirmed.length)blocks.push({type:'callout',tone:'red',title:`${plural(unconfirmed.length,'OP precisa','OPs precisam')} de conferência`,text:'O robô não concluiu estas ordens:',items:unconfirmed.slice(0,15).map(entry=>`**${entry.op}** ${entry.text}`)});
  if(unread.length)blocks.push({type:'callout',tone:'amber',title:`${plural(unread.length,'OP','OPs')} sem leitura`,text:`Estão em Aguardando Warehouse, mas o robô ainda não leu: ${unread.slice(0,15).join(', ')}${unread.length>15?` e mais ${unread.length-15}`:''}.`});
  if(items.length)blocks.push(
    {type:'section',title:'O que falta',note:(fromBom.size?'Falta pelo BOM × OP (BOM menos MB51)':'Falta pela MIGO depois do consumo')+', com o saldo lido na MB52.'
      +(items.some(item=>item.claimed)?' O saldo do 2000 é um só: o que já foi sugerido em outra linha ou no e-mail de outra BOM desta rodada está descontado.':'')},
    {type:'table',columns:[{label:'Material',bold:true},{label:'Falta',align:'right',nowrap:true},{label:'OPs'},{label:'Depósito',align:'right',nowrap:true},{label:'2000',align:'right',nowrap:true},{label:'O que fazer',nowrap:true}],
      rows:items.slice(0,MAX_ITEMS).map((item):ReportCell[]=>[
        `${item.material}\n${item.description}${item.notes.length?'\n'+item.notes.join(' ').slice(0,160):''}`,`${fmt(item.missing)} ${item.unit}`,
        item.ops.length>4?`${item.ops.slice(0,4).join(', ')} e mais ${item.ops.length-4}`:item.ops.join(', '),
        `${fmt(item.own)}\n${item.depot}`,fmt(item.warehouse),{text:item.label,tone:TONE[item.action]}]),
      ...(items.length>MAX_ITEMS?{more:`Mais ${items.length-MAX_ITEMS} materiais no site.`}:{})});
  blocks.push(...chartBlocks(input.charts||[]));
  if(divergences.length)blocks.push(
    {type:'section',title:'Diferenças entre o BOM × OP e a MIGO',note:'Itens em que a BOM do site e a ordem no SAP não contam a mesma coisa.'},
    {type:'table',columns:[{label:'OP',nowrap:true},{label:'Material',bold:true},{label:'Diferença'}],rows:divergences.slice(0,MAX_DIVERGENCES).map(entry=>[entry.op,`${entry.material}\n${entry.description}`,entry.text]),
      ...(divergences.length>MAX_DIVERGENCES?{more:`Mais ${divergences.length-MAX_DIVERGENCES} diferenças no site.`}:{})});
  const status=new Map(input.results.map(result=>[result.op,result]));
  const ops=input.orders.filter(order=>input.open[order.op]||status.has(order.op));
  if(ops.length)blocks.push({type:'section',title:'OPs conferidas'},{type:'table',columns:[{label:'OP',bold:true,nowrap:true},{label:'Leitura'},{label:'Documento SAP',nowrap:true},{label:'Em falta',align:'right'},{label:'Situação',nowrap:true}],
    rows:ops.slice(0,100).map((order):ReportCell[]=>{
      const open=input.open[order.op],result=status.get(order.op),missing=open?.items.length??null;
      const failed=result&&['error','uncertain'].includes(result.status);
      return [order.op,fromBom.has(order.op)?'BOM × MB51':'MIGO',open?.document||result?.document||'—',missing===null?'—':String(missing),failed?{text:'Conferir',tone:'red'}:missing?{text:'Com falta',tone:'amber'}:{text:'Completa',tone:'green'}];
    })});
  blocks.push({type:'button',text:'Abrir o BOM × OP',href:input.site+'/?modulo=consumo'},{type:'footer',text:`Enviado automaticamente pelo Controle de Produção no fim da rodada.${input.mb51At?` MB51 lida em ${when(input.mb51At)}.`:''}`});
  return {subject,html:renderReport(blocks)};
}
