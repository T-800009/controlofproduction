import {applyPartFlags,flagsMap} from '@/lib/part-flags';
import {requestJson} from '@/lib/api';
import {clearAutomaticCache,readAutomatic} from '@/lib/automatic-worker-client';
import {readChassisLabelOrders} from '@/lib/automatic-client';
import type {ChartSvg} from '@/lib/grafico-email';
import {graficoModel,WANT_ALL,type GraficoModel,type GraficoSources} from '@/lib/grafico-model';
import type {Dataset} from '@/lib/materials';
import type {OpStatuses} from '@/lib/op-status';
import {orderSituations} from '@/lib/order-situation';
import {productionDepot} from '@/lib/production-depots';
import {shortageReport} from '@/lib/shortages';
import type {EmailFile} from '@/lib/stock-updater';
import {stockModule} from '@/lib/stock-modules';
import {PORTAL_VERSION} from '@/lib/version';
import {warehouseWorkbook} from '@/lib/warehouse';
import {loadChassisControl} from './chassis-control';

/* Destinatários e assinatura ficam no navegador, como nos outros e-mails do portal. */
const TO_KEY='wbyd:grafico:para',CC_KEY='wbyd:grafico:cc',SENDER_KEY='wbyd:email:nome',DOSSIE_TO_KEY='wbyd:dossie:destinatarios';
const get=(key:string)=>{try{return localStorage.getItem(key)||'';}catch{return '';}};
const set=(key:string,value:string)=>{try{if(value.trim())localStorage.setItem(key,value.trim());else localStorage.removeItem(key);}catch{/* Navegador sem armazenamento: só não lembra para a próxima vez. */}};
/** As pessoas do "Enviar por e-mail" do BOM × OP: a mesma lista vale para o envio automático. */
export const readPeople=()=>({to:get(TO_KEY)||get(DOSSIE_TO_KEY),cc:get(CC_KEY),sender:get(SENDER_KEY)});
/** Sem a lista de Devoluções como reserva: só o que foi salvo no e-mail do BOM × OP. */
export const savedPeople=()=>({to:get(TO_KEY),cc:get(CC_KEY)});
export function savePeople({to,cc,sender}:{to:string;cc:string;sender?:string}){set(TO_KEY,to);set(CC_KEY,cc);if(sender!==undefined)set(SENDER_KEY,sender);}

export const XLSX_TYPE='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
/** SVG → PNG no próprio navegador (o Outlook não mostra SVG). Sai com o dobro do tamanho, para ficar nítido. */
export async function svgToPng(chart:ChartSvg,scale=2):Promise<Uint8Array>{
  const url=URL.createObjectURL(new Blob([chart.svg],{type:'image/svg+xml'}));
  try{
    const image=new Image();
    await new Promise<void>((resolve,reject)=>{image.onload=()=>resolve();image.onerror=()=>reject(Error(`Não foi possível desenhar o gráfico "${chart.title}".`));image.src=url;});
    const canvas=document.createElement('canvas');canvas.width=chart.width*scale;canvas.height=chart.height*scale;
    const context=canvas.getContext('2d');
    if(!context)throw Error('Este navegador não gera imagens. Use o Chrome ou o Edge.');
    context.fillStyle='#ffffff';context.fillRect(0,0,canvas.width,canvas.height);context.scale(scale,scale);context.drawImage(image,0,0,chart.width,chart.height);
    const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/png'));
    if(!blob)throw Error(`Não foi possível gerar a imagem do gráfico "${chart.title}".`);
    return new Uint8Array(await blob.arrayBuffer());
  }finally{URL.revokeObjectURL(url);}
}
export const svgDataUrl=(svg:string)=>`data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(svg)))}`;
export async function graficoWorkbook(model:GraficoModel,data:Dataset,statuses:OpStatuses,stocks:(Dataset|null)[],rows:GraficoSources['rows']){
  const x=await import('xlsx');
  const book=warehouseWorkbook(x,{items:model.pending,statuses,report:model.report,bom:data,stocks,filter:'Solicitar ao Warehouse · OPs aguardando Warehouse',classLabel:'Todas as classes',version:PORTAL_VERSION,title:'Materiais a enviar pelo Warehouse',situations:{rows,orders:model.situations}});
  return new Uint8Array(x.write(book,{type:'array',bookType:'xlsx'}) as ArrayBuffer);
}

/** Lê do zero tudo o que a aba GRÁFICO usa para uma BOM, na mesma ordem e com as mesmas regras da tela. */
export async function loadGraficoSources(id:string):Promise<GraficoSources>{
  const query='?id='+encodeURIComponent(id);
  const [base,status,flags]=await Promise.all([requestJson('/api/data'+query,undefined,60_000) as Promise<Dataset>,requestJson('/api/op-status'+query) as Promise<{statuses?:OpStatuses}>,requestJson('/api/part-flags'+query) as Promise<{flags?:[]}>]);
  if(base?.id!==id||!Array.isArray(base.rows)||!base.rows.length)throw Error('A BOM não foi lida por inteiro.');
  if(!status.statuses)throw Error('O status das OPs não foi lido.');
  const depot=productionDepot(base),stock=(kind:string)=>readAutomatic({id:kind,name:stockModule(kind)!.name,revision:'',source:'',rows:[]} as Dataset);
  const data=await readAutomatic(base);
  const [own,warehouse]=await Promise.all([stock(depot),stock('2000')]);
  // O 1500, o controle de produção e os SCRAP FORM só complementam: sem eles o e-mail sai do mesmo jeito.
  const [scrapStock,control,coois,forms]=await Promise.all([stock('1500').catch(()=>null),loadChassisControl().then(result=>result.data).catch(()=>null),readChassisLabelOrders(id).then(result=>result.rows).catch(()=>null),
    requestJson('/api/scrap-forms').then(body=>Array.isArray(body?.forms)?{list:body.forms,readAt:new Date().toISOString()}:null).catch(()=>null)]);
  const report=applyPartFlags(shortageReport(data,depot==='7000'?own:null,scrapStock,warehouse,depot==='7001'?own:null,true),flagsMap((flags.flags||[]).filter((flag:{removed?:boolean})=>flag.removed)));
  const ops=(data.ops||base.ops||[]).map(String);
  return {data,rows:report.allRows,ops,stocks:[own,warehouse,scrapStock],statuses:status.statuses,checks:{},ready:true,sourceReady:true,control,coois,forms};
}
export const divergentOrders=({rows,ops,statuses}:GraficoSources)=>orderSituations(rows,ops,statuses).filter(item=>item.divergent).map(item=>item.op);
export const freshSources=()=>clearAutomaticCache();

export type GraficoParcel={subject:string;html:string;preview:string;files:EmailFile[];signature:string;model:GraficoModel};
const base64=(bytes:Uint8Array)=>{let text='';for(let i=0;i<bytes.length;i+=0x8000)text+=String.fromCharCode(...bytes.subarray(i,i+0x8000));return btoa(text);};
/** O mesmo e-mail do botão "E-mail pronto (Outlook)": gráficos no corpo e a planilha em anexo. */
export async function graficoParcel(sources:GraficoSources,sender:string):Promise<GraficoParcel>;
/** unlessSignature: nada mudou desde o último envio, então nem desenha os gráficos. */
export async function graficoParcel(sources:GraficoSources,sender:string,options:{unlessSignature:(signature:string)=>Promise<boolean>}):Promise<GraficoParcel|null>;
export async function graficoParcel(sources:GraficoSources,sender:string,{unlessSignature}:{unlessSignature?:(signature:string)=>Promise<boolean>}={}):Promise<GraficoParcel|null>{
  const model=graficoModel(sources,WANT_ALL),{data}=sources;
  if(!model.summary.length)throw Error('Nenhuma OP marcada como Aguardando Warehouse ou Concluída.');
  if(await unlessSignature?.(model.signature))return null;
  const now=new Date(),options={sender,now,link:`${location.origin}/?bom=${encodeURIComponent(data.id)}&modulo=grafico`};
  const chart=(item:ChartSvg,src:string)=>({id:item.id,title:item.title,alt:item.alt,width:item.width,height:item.height,src});
  const mail=model.message(model.charts.map(item=>chart(item,`cid:grafico-${item.id}@wbyd`)),options),preview=model.message(model.charts.map(item=>chart(item,svgDataUrl(item.svg))),options);
  const files:EmailFile[]=[];
  for(const item of model.charts)files.push({name:item.file,cid:`grafico-${item.id}@wbyd`,data:base64(await svgToPng(item))});
  if(model.excel)files.push({name:model.excelName(now),data:base64(await graficoWorkbook(model,data,sources.statuses,sources.stocks,sources.rows))});
  return {subject:mail.subject,html:mail.html,preview:preview.html,files,signature:model.signature,model};
}
