/**
 * Situação de cada OP pelos dados: verde se todos os materiais da BOM estão atendidos,
 * amarela se falta algum. Só fica Não iniciada a OP sem nenhum consumo e sem chassi na linha.
 * Material com OK manual conta como atendido, igual às listas do BOM × OP.
 */
import type {LineBom} from './line-orders.ts';
import type {Row} from './materials.ts';
import type {OpStatus,OpStatuses} from './op-status.ts';
import {itemState} from './order-situation.ts';
import {manualCheckKey} from './warehouse.ts';

/** weak: poucos materiais consumidos, pode ser lançamento na ordem errada. Se a equipe desfizer, não volta. */
export type AutoStatus={op:string;status:Exclude<OpStatus,'not_started'>;reason:string;weak?:boolean};
/** Nas MB51 reais, OP que começou tem dezenas de materiais. */
export const START_MATERIALS=5;
/** Começo do motivo da OP que estava verde e voltou para amarela. A MIGO não lança nessas sozinha. */
export const REOPENED='Estava Concluída';
const count=(value:number)=>value.toLocaleString('pt-BR');
const day=(iso:string)=>/^\d{4}-\d{2}-\d{2}/.test(iso)?iso.slice(0,10).split('-').reverse().join('/'):'';
type Input={rows:readonly Row[];ops:readonly string[];statuses:OpStatuses;checks?:Record<string,boolean>};

function tallyOrders({rows,ops,checks={}}:Omit<Input,'statuses'>){
 const tally=new Map(ops.map(op=>[String(op),{total:0,ok:0,manual:0,missing:0,consumed:0}]));
 for(const row of rows){
  const item=tally.get(String(row.op??'').trim()),state=item&&itemState(row);
  if(!item||!state)continue;
  item.total++;
  if(state==='ok')item.ok++;else if(checks[manualCheckKey(row)])item.manual++;else if(state==='missing')item.missing++;
  const consumed=row.consumedWithScrap??row.consumed;
  if(typeof consumed==='number'&&consumed>0)item.consumed++;
 }
 return tally;
}
/** `line`: a leitura do BOM × VIN desta BOM. Vínculo previsto não muda a situação de ninguém. */
export function autoStatuses({line,statuses,...input}:Input&{line?:LineBom|null}):AutoStatus[]{
 const onLine=new Map((line?.orders||[]).filter(order=>!order.forecast).map(order=>[order.op,order]));
 const changes:AutoStatus[]=[];
 for(const [op,item] of tallyOrders(input)){
  const current=statuses[op]?.status||'not_started',chassis=onLine.get(op);
  if(item.total>0&&item.ok+item.manual===item.total){
   if(current!=='complete')changes.push({op,status:'complete',reason:item.manual?`${count(item.ok)} de ${count(item.total)} materiais consumidos na MB51 e ${count(item.manual)} com OK manual`:`MB51: ${item.total===1?'o único material':`os ${count(item.total)} materiais`} da BOM ${item.total===1?'foi consumido':'foram consumidos'}`});
  }else if(current==='complete'){
   if(item.missing)changes.push({op,status:'waiting',reason:`${REOPENED}, mas ${item.missing===1?'falta 1 material':`faltam ${count(item.missing)} materiais`} na MB51`});
  }else if(current==='not_started'){
   if(chassis)changes.push({op,status:'waiting',reason:`Chassi entrou na linha${day(chassis.entry||chassis.exit)?' em '+day(chassis.entry||chassis.exit):''}`});
   else if(item.consumed)changes.push({op,status:'waiting',reason:`MB51: ${item.consumed===1?'1 material já consumido':`${count(item.consumed)} materiais já consumidos`}`,...(item.consumed<START_MATERIALS?{weak:true}:{})});
  }
 }
 return changes;
}
/** Verdes que a MB51 carregada não consegue provar nem desmentir: o robô precisa ler no SAP. */
export function unprovenOrders({statuses,...input}:Input):string[]{
 return [...tallyOrders(input)].filter(([op,item])=>statuses[op]?.status==='complete'&&item.total>0&&!item.ok&&!item.manual&&!item.missing).map(([op])=>op);
}
/** Hora da MB51 do robô e da enviada em arquivo que estão nesta tela. */
export function sapReadAt(data:{mb51Sources?:{label:string;readAt:string}[]}):{readAt:string;fileAt:string}{
 const at=(label:string)=>data.mb51Sources?.find(source=>source.label===label)?.readAt||'';
 return {readAt:at('Conector SAP'),fileAt:at('Arquivo enviado')};
}
