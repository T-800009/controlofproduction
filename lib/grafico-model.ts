/**
 * Conteúdo do e-mail do BOM × OP (aba GRÁFICO). A janela "Enviar por e-mail" e o
 * envio automático usam esta mesma conta, para os dois saírem iguais.
 */
import {bomVinReport,vinSituation} from './bom-vin.ts';
import {lotForBom,pairOps,type ChassisControl,type OpChassis} from './chassis.ts';
import {chartDates,consumoChart,emailScope,graficoEmail,materialsToSend,statusChart,type ChartImage,type ChartSvg} from './grafico-email.ts';
import type {Dataset,Row} from './materials.ts';
import {summarizeOpProgress} from './op-progress.ts';
import {orderSituations} from './order-situation.ts';
import type {OpStatuses} from './op-status.ts';
import {productionDepot} from './production-depots.ts';
import type {ScrapForm} from './scrap-form.ts';
import {scrapOrders} from './scrap-orders.ts';
import {warehouseReport} from './warehouse.ts';

export type GraficoSources={
 data:Dataset;rows:Row[];ops:string[];stocks:(Dataset|null)[];statuses:OpStatuses;checks:Record<string,boolean>;
 /** Saldos 7000/2000, status das OPs e itens OK conferidos (o mesmo que o WAREHOUSE espera). */
 ready:boolean;
 /** MB51 lida: sem ela não há consumo por classe nem lista de faltas. */
 sourceReady:boolean;
 control:ChassisControl|null;coois:Row[]|null;forms:{list:ScrapForm[];readAt:string}|null;
};
export type GraficoWant={status:boolean;consumo:boolean;materials:boolean;excel:boolean;chassis:boolean;kpis:boolean;scrap:boolean;orders:boolean};
export const WANT_ALL:GraficoWant={status:true,consumo:true,materials:true,excel:true,chassis:true,kpis:true,scrap:true,orders:true};

const count=(value:number)=>value.toLocaleString('pt-BR');
export const safeName=(text:string)=>text.replace(/[\\/:*?"<>|·]+/g,' ').replace(/\s+/g,' ').trim();
const MB51_NAMES:Record<string,string>={'Arquivo MB51 importado':'MB51 · Arquivo importado','Conector SAP':'MB51 · Robô SAP','Google Sheets':'MB51 · Google Sheets'};
/** Uma linha por MB51 lida, com a hora de cada uma e quanto ela acrescentou. */
const mb51Rows=(data:Dataset)=>data.mb51Sources?.length
 ?data.mb51Sources.map(({label,rows,added,readAt},index)=>({name:MB51_NAMES[label]||label,source:`${count(rows)} movimentos\n${!index?'base principal':added?`${count(added)} que não estavam nas anteriores`:'todos já estavam nas anteriores'}`,updatedAt:readAt}))
 :[{name:'BOM × MB51',source:data.source,updatedAt:data.updatedAt}];

export function graficoModel({data,rows,ops,stocks,statuses,checks,ready,sourceReady,control,coois,forms}:GraficoSources,want:GraficoWant){
 const depot=productionDepot(data),bomLabel=`${data.name} · ${data.revision}`;
 // Só vão as OPs que a equipe já marcou: aguardando Warehouse e concluídas.
 const scope=emailScope(summarizeOpProgress(rows,ops),statuses),summary=scope.included;
 // Materiais: só das OPs aguardando Warehouse (as concluídas já não pedem material).
 const report=warehouseReport(rows.filter(row=>statuses[String(row.op)]?.status==='waiting'),statuses,checks);
 const pending=materialsToSend(report.items),unknownStocks=report.items.filter(item=>item.request===null||item.state==='review').length;
 const included=summary.map(item=>item.op);
 const situations=sourceReady?orderSituations(rows,included,statuses):[];
 const scrap=sourceReady?scrapOrders({ops:included,rows,evidence:data.mb51Evidence,forms:forms?.list??null}):null;
 // Mesmo cruzamento por data do BOM × VIN.
 const lot=control?lotForBom(control.rows,data):null,factory=control&&coois?bomVinReport(data,control.rows,coois):null;
 let byOp=new Map<string,OpChassis>();
 if(lot?.lot&&control){
  if(factory){for(const {op,chassis,position} of factory.rows)if(op&&chassis)byOp.set(op,{...chassis,position});}
  else byOp=new Map([...pairOps(ops,control.rows)].filter(([,row])=>row.lot===lot.lot));
 }
 const linked=summary.filter(item=>byOp.has(item.op)).length;
 // O que dá para mandar agora: o consumo precisa da MB51; a lista, também dos saldos e das marcações.
 const can={status:summary.length>0,consumo:sourceReady&&summary.length>0,materials:sourceReady&&ready,chassis:linked>0,scrap:!!scrap&&summary.length>0,orders:sourceReady&&summary.length>0};
 const use={status:want.status&&can.status,consumo:want.consumo&&can.consumo,materials:want.materials&&can.materials,chassis:want.chassis&&can.chassis,kpis:want.kpis&&can.status,scrap:want.scrap&&can.scrap,orders:want.orders&&can.orders};
 const excel=use.materials&&want.excel;
 const chassis=use.chassis&&lot?.lot&&control?{lot:lot.lot,importedAt:control.importedAt,byOp,factoryLine:factory?.factoryLine,dateBased:factory?.dateBased,reviewByOp:new Map((factory?.rows||[]).filter(row=>row.op&&!row.chassis).map(row=>[row.op!,vinSituation(row)] as [string,string]))}:undefined;
 const charts:ChartSvg[]=[];
 if(use.status)charts.push(statusChart(summary,statuses,bomLabel,use.chassis?chartDates(byOp):undefined));
 if(use.consumo)charts.push(consumoChart(summary,statuses,bomLabel));
 const excelName=(now:Date)=>`Materiais a enviar ${safeName(bomLabel)} ${now.toLocaleDateString('pt-BR').replace(/\//g,'-')}.xlsx`;
 const message=(images:ChartImage[],{sender,link,now}:{sender:string;link:string;now:Date})=>
  graficoEmail({bom:{name:data.name,revision:data.revision,updatedAt:data.updatedAt},summary,statuses,items:report.items,consumption:sourceReady,materials:use.materials,charts:images,attachment:excel?excelName(now):undefined,sender,link,now,skipped:scope.skipped,chassis,kpis:use.kpis,rows,warehouseReady:can.materials,
   scrap:use.scrap&&scrap?scrap:undefined,situations:use.orders?situations:undefined,sources:[
    ...mb51Rows(data),
    ...(use.scrap&&scrap?[
     {name:'SCRAP · depósito 1500',source:`MB51, saídas 261 − 262\n${scrap.postings?`${count(scrap.postings)} ${scrap.postings===1?'movimento':'movimentos'} em ${count(scrap.postedOps)} ${scrap.postedOps===1?'OP':'OPs'}`:'nenhum movimento nestas OPs'}`,updatedAt:data.updatedAt},
     {name:'SCRAP FORM',source:forms?`Portal\n${scrap.forms?`${count(scrap.forms)} ${scrap.forms===1?'formulário':'formulários'} com estas OPs`:'nenhum formulário com estas OPs'}`:'',updatedAt:forms?.readAt},
    ]:[]),
    ...(can.materials?[{name:`${depot} · Produção`,source:stocks[0]?.source,updatedAt:stocks[0]?.updatedAt},{name:'2000 · Warehouse',source:stocks[1]?.source,updatedAt:stocks[1]?.updatedAt}]:[]),
    ...(use.scrap&&stocks[2]?[{name:'1500 · Saldo',source:stocks[2].source,updatedAt:stocks[2].updatedAt}]:[]),
   ]});
 /** Muda quando o status de uma OP, um item em falta ou o pedido ao Warehouse muda; a hora da leitura não conta. */
 const signature=JSON.stringify([situations.map(item=>[item.op,item.status,item.ok,item.review,item.missing.map(line=>[line.material,line.pending])]),pending.map(item=>[item.material,item.request,item.state])]);
 return {depot,bomLabel,scope,summary,report,pending,unknownStocks,situations,scrap,lot,linked,can,use,excel,excelName,charts,message,signature};
}
export type GraficoModel=ReturnType<typeof graficoModel>;
