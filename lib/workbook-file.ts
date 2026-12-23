/**
 * Um .xlsx é um ZIP cujo índice é a última coisa gravada. Quando o SAP (ou o download)
 * para no meio, o índice não existe e o leitor devolve um erro técnico, como
 * "Bad compressed size: 0 != 282". Aqui isso vira uma instrução.
 */
import type {ParsingOptions,WorkBook} from 'xlsx';

export const INCOMPLETE_WORKBOOK='O arquivo está incompleto: a exportação ou o download parou antes do fim. Exporte de novo, espere o SAP terminar e confira se ele abre no Excel antes de enviar.';
export const UNREADABLE_WORKBOOK='Não foi possível abrir esta planilha. Abra no Excel, salve como .xlsx e envie de novo.';
const zip=(bytes:Uint8Array,at:number,a:number,b:number)=>bytes[at]===0x50&&bytes[at+1]===0x4b&&bytes[at+2]===a&&bytes[at+3]===b;

/** Só responde por ZIP (.xlsx/.xlsm); .xls, CSV e TXT seguem direto para o leitor. */
export function isIncompleteWorkbook(bytes:Uint8Array):boolean{
 if(!zip(bytes,0,3,4))return false;
 for(let at=bytes.length-22;at>=0;at--)if(zip(bytes,at,5,6))return false;
 return true;
}
export function openWorkbook(read:(data:Uint8Array,options:ParsingOptions)=>WorkBook,bytes:Uint8Array,options:ParsingOptions={}):WorkBook{
 if(isIncompleteWorkbook(bytes))throw Error(INCOMPLETE_WORKBOOK);
 try{return read(bytes,{...options,type:'array'});}
 catch(error){
  // As mensagens do leitor são técnicas e em inglês; o detalhe fica só para diagnóstico.
  throw Error(`${UNREADABLE_WORKBOOK} (${(error as Error)?.message||'sem detalhe'})`);
 }
}
