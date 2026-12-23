import {useState} from 'react';
import {FileSpreadsheet,TriangleAlert} from 'lucide-react';
import {anaUploadRows} from '@/lib/ana-upload';
import {kob1Cut,kob1CutWarning} from '@/lib/kob1-limit';
import type {Row} from '@/lib/materials';
import {readWorkbook} from '@/lib/xlsx-read';
import './ana-upload.css';
type Source='KOB1'|'ZPP009';
type Sheet={name:string;rows:Row[];cut:number|null};
type Upload={name:string;sheets:Sheet[];selected:string};
const LIMIT=30*1024*1024;

export default function AnaUpload({busy,onCompare}:{busy:boolean;onCompare:(kob:Row[],zpp:Row[],label:string)=>void}){
 const [files,setFiles]=useState<Partial<Record<Source,Upload>>>({});
 const [reading,setReading]=useState<Source|null>(null),[errors,setErrors]=useState<Partial<Record<Source,{file:string;message:string}>>>({});
 async function read(file:File|undefined,source:Source){
  if(!file)return;
  setReading(source);setErrors(current=>({...current,[source]:undefined}));setFiles(current=>({...current,[source]:undefined}));
  try{
   if(file.size>LIMIT)throw Error('O limite é 30 MB por arquivo.');
   const [x,book]=await Promise.all([import('xlsx'),file.arrayBuffer().then(data=>readWorkbook(data,{raw:true,cellHTML:false,cellFormula:false}))]);
   const sheets:Sheet[]=[];
   for(const name of book.SheetNames){
    try{const rows=anaUploadRows(x.utils.sheet_to_json(book.Sheets[name],{header:1,raw:true,defval:null,blankrows:true}) as unknown[][],source);sheets.push({name,rows,cut:source==='KOB1'?kob1Cut(rows):null});}catch{}
   }
   if(!sheets.length)throw Error(`${source}: nenhuma aba contém as colunas necessárias. ${source==='KOB1'?'Inclua Ordem, Material e Qtd.total entrada.':'Inclua Pro. No./Ordem, SAP No./Material e BOM QTY.'}`);
   setFiles(current=>({...current,[source]:{name:file.name,sheets,selected:sheets.length===1?sheets[0].name:''}}));
  }catch(e){setErrors(current=>({...current,[source]:{file:file.name,message:(e as Error).message||'Não foi possível ler o arquivo.'}}));}
  finally{setReading(null);}
 }
 const picked=(source:Source)=>files[source]?.sheets.find(sheet=>sheet.name===files[source]!.selected);
 const kob=picked('KOB1'),zpp=picked('ZPP009'),locked=busy||reading!==null;
 return <section className="ana-upload panel" aria-label="Enviar KOB1 e ZPP009">
  <div><p className="eyebrow">ARQUIVOS SAP</p><h3>Conferir arquivos diretamente</h3><p>Selecione a KOB1 e a ZPP009 do mesmo período. Excel (.xlsx/.xls), CSV ou TXT. Os arquivos são lidos neste navegador e precisam ser selecionados novamente ao recarregar.</p></div>
  <div className="ana-upload-grid">{(['KOB1','ZPP009'] as const).map(source=>{
   const upload=files[source],error=errors[source],sheet=picked(source);
   return <div key={source}>
    <b>{source}</b>
    <div className="ana-upload-file">
     <label className="ana-upload-pick" data-disabled={locked||undefined}><FileSpreadsheet size={16} aria-hidden="true"/>{upload||error?'Trocar arquivo':'Escolher arquivo'}
      <input type="file" aria-label={`Enviar arquivo ${source}`} accept=".xlsx,.xls,.csv,.txt,.tsv" disabled={locked} onChange={e=>{void read(e.target.files?.[0],source);e.target.value='';}}/></label>
     {reading===source?<span>Lendo arquivo…</span>:upload||error?<span translate="no">{upload?.name||error?.file}</span>:<span>Nenhum arquivo escolhido</span>}
    </div>
    {upload&&<label>Aba do arquivo<select aria-label={`Aba do arquivo ${source}`} value={upload.selected} disabled={locked} onChange={e=>{const selected=e.target.value;setFiles(current=>({...current,[source]:{...upload,selected}}));}}><option value="">Selecione a aba</option>{upload.sheets.map(item=><option key={item.name} value={item.name}>{item.name} · {item.rows.length.toLocaleString('pt-BR')} linhas</option>)}</select></label>}
    {sheet?.cut&&<div className="ana-review-warning" role="note"><TriangleAlert size={18} aria-hidden="true"/><p>{kob1CutWarning(sheet.cut)}</p></div>}
    {error&&<p role="alert" className="notice danger">{error.message}</p>}
   </div>;})}</div>
  <button className="primary" disabled={!kob||!zpp||locked} onClick={()=>{if(kob&&zpp)onCompare(kob.rows,zpp.rows,`Arquivos enviados · KOB1: ${files.KOB1!.name} (${kob.name}) · ZPP009: ${files.ZPP009!.name} (${zpp.name})`);}}>{reading?'Lendo arquivo…':'Conferir KOB1 + ZPP009 enviadas'}</button>
  <small>A seleção dos arquivos só entra no resultado ao clicar em Conferir. A opção Atualizar pelo Sheets continua disponível.</small>
 </section>;
}
