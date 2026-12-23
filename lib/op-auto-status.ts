/**
 * Situação da OP pelos dados: Não iniciada → Aguardando Warehouse → Concluída.
 * Só anda para a frente e só com prova: chassi confirmado na linha (BOM × VIN) ou
 * consumo na MB51 para começar; todos os materiais da BOM consumidos para concluir.
 * OK manual não conta aqui, para a conclusão bater com o SAP.
 */
import type {LineBom} from './line-orders.ts';
import type {Row} from './materials.ts';
import type {OpStatus,OpStatuses} from './op-status.ts';
import {itemState} from './order-situation.ts';

export type AutoStatus={op:string;status:Exclude<OpStatus,'not_started'>;reason:string};
/** Um ou dois materiais podem ser lançamento na ordem errada. Nas MB51 reais, OP que começou tem dezenas. */
export const START_MATERIALS=5;
const count=(value:number)=>value.toLocaleString('pt-BR');
const day=(iso:string)=>/^\d{4}-\d{2}-\d{2}/.test(iso)?iso.slice(0,10).split('-').reverse().join('/'):'';

/** `line`: a leitura do BOM × VIN desta BOM. Vínculo previsto não muda a situação de ninguém. */
export function autoStatuses({rows,ops,statuses,line}:{rows:readonly Row[];ops:readonly string[];statuses:OpStatuses;line?:LineBom|null}):AutoStatus[]{
 const tally=new Map(ops.map(op=>[String(op),{total:0,ok:0,consumed:0}]));
 for(const row of rows){
  const item=tally.get(String(row.op??'').trim()),state=item&&itemState(row);
  if(!item||!state)continue;
  item.total++;
  if(state==='ok')item.ok++;
  const consumed=row.consumedWithScrap??row.consumed;
  if(typeof consumed==='number'&&consumed>0)item.consumed++;
 }
 const onLine=new Map((line?.orders||[]).filter(order=>!order.forecast).map(order=>[order.op,order]));
 const changes:AutoStatus[]=[];
 for(const [op,item] of tally){
  const current=statuses[op]?.status||'not_started',chassis=onLine.get(op);
  if(current==='complete')continue;
  if(item.total>0&&item.ok===item.total){changes.push({op,status:'complete',reason:`MB51: ${item.total===1?'o único material':`os ${count(item.total)} materiais`} da BOM ${item.total===1?'foi consumido':'foram consumidos'}`});continue;}
  if(current!=='not_started')continue;
  if(chassis)changes.push({op,status:'waiting',reason:`Chassi entrou na linha${day(chassis.entry||chassis.exit)?' em '+day(chassis.entry||chassis.exit):''}`});
  else if(item.consumed>=START_MATERIALS)changes.push({op,status:'waiting',reason:`MB51: ${count(item.consumed)} materiais já consumidos`});
 }
 return changes;
}
