import {useState} from 'react';
import {anaUploadRows} from '@/lib/ana-upload';
import type {Row} from '@/lib/materials';
import './ana-upload.css';
type Source='KOB1'|'ZPP009';
type Upload={name:string;sheets:{name:string;rows:Row[]}[];selected:string};
export default function AnaUpload({busy,onCompare}:{busy:boolean;onCompare:(kob:Row[],zpp:Row[],label:string)=>void}){
 const [files,setFiles]=useState<Partial<Record<Source,Upload>>>({});
 const [reading,setReading]=useState(false),[error,setError]=useState('');
 async function read(file:File|undefined,source:Source){
  if(!file)return;
  setReading(true);setError('');setFiles(current=>({...current,[source]:undefined}));
  try{
   if(file.size>30*1024*1024)throw Error('O limite é 30 MB por arquivo.');
   const x=await import('xlsx');
   const book=x.read(await file.arrayBuffer(),{type:'array',raw:true});
   const sheets:Upload['sheets']=[];
   for(const name of book.SheetNames){
    try{sheets.push({name,rows:anaUploadRows(x.utils.sheet_to_json(book.Sheets[name],{header:1,raw:true,defval:null,blankrows:true}) as unknown[][],source)});}catch{}
   }
   if(!sheets.length)throw Error(`${source}: nenhuma aba contém as colunas necessárias. ${source==='KOB1'?'Inclua Ordem, Material e Qtd.total entrada.':'Inclua Pro. No./Ordem, SAP No./Material e BOM QTY.'}`);
   setFiles(current=>({...current,[source]:{name:file.name,sheets,selected:sheets.length===1?sheets[0].name:''}}));
  }catch(e){setError((e as Error).message||'Não foi possível ler o arquivo.');}
  finally{setReading(false);}
 }
 const ready=files.KOB1?.selected&&files.ZPP009?.selected;
 return <section className="ana-upload panel" aria-label="Enviar KOB1 e ZPP009"><div><p className="eyebrow">ARQUIVOS SAP</p><h3>Conferir arquivos diretamente</h3><p>Selecione a KOB1 e a ZPP009 do mesmo período. Excel (.xlsx/.xls), CSV ou TXT. Os arquivos são lidos neste navegador e precisam ser selecionados novamente ao recarregar.</p></div><div className="ana-upload-grid">{(['KOB1','ZPP009'] as const).map(source=>{const upload=files[source];return <div key={source}><label><b>{source}</b><input type="file" aria-label={`Enviar arquivo ${source}`} accept=".xlsx,.xls,.csv,.txt,.tsv" disabled={busy||reading} onChange={e=>{void read(e.target.files?.[0],source);e.target.value='';}}/></label>{upload&&<><small>{upload.name}</small><label>Aba do arquivo<select aria-label={`Aba do arquivo ${source}`} value={upload.selected} disabled={busy||reading} onChange={e=>{const selected=e.target.value;setFiles(current=>({...current,[source]:{...upload,selected}}));}}><option value="">Selecione a aba</option>{upload.sheets.map(sheet=><option key={sheet.name} value={sheet.name}>{sheet.name} · {sheet.rows.length.toLocaleString('pt-BR')} linhas</option>)}</select></label></>}</div>;})}</div>{error&&<p role="alert" className="notice danger">{error}</p>}<button className="primary" disabled={!ready||busy||reading} onClick={()=>{const kob=files.KOB1!,zpp=files.ZPP009!;onCompare(kob.sheets.find(s=>s.name===kob.selected)!.rows,zpp.sheets.find(s=>s.name===zpp.selected)!.rows,`Arquivos enviados · KOB1: ${kob.name} (${kob.selected}) · ZPP009: ${zpp.name} (${zpp.selected})`);}}>{reading?'Lendo arquivo…':'Conferir KOB1 + ZPP009 enviadas'}</button><small>A seleção dos arquivos só entra no resultado ao clicar em Conferir. A opção Atualizar pelo Sheets continua disponível.</small></section>;
}
