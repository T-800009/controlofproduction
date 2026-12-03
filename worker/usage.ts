import type {PortalDatabase} from './database';
/**
 * Uso do banco para o ADM: tamanho do D1, PDFs e prints guardados e crescimento
 * por mês, comparados com o plano grátis do Cloudflare. Só roda quando o ADM abre
 * a janela (as contagens leem as tabelas inteiras).
 */
export const FREE_PLAN={dbBytes:500*1024*1024,readsPerDay:5_000_000,writesPerDay:100_000,requestsPerDay:100_000,cpuMsPerRequest:10,databases:10,accountBytes:5*1024*1024*1024};
type Monthly={month:string;bytes:number};
async function safe<T>(task:()=>Promise<T>,fallback:T):Promise<T>{try{return await task();}catch{return fallback;}}
async function files(db:PortalDatabase,table:'scrap_files'|'dossie_files'){
 const key=table==='scrap_files'?"form_id||':'||version":"dossie_id||':'||file_id";
 const total=await safe(()=>db.prepare(`SELECT COUNT(DISTINCT ${key}) AS files,COALESCE(SUM(LENGTH(data)),0) AS bytes FROM ${table}`).first<{files:number;bytes:number}>(),null);
 const monthly=await safe(async()=>(await db.prepare(`SELECT substr(created_at,1,7) AS month,COALESCE(SUM(LENGTH(data)),0) AS bytes FROM ${table} GROUP BY month ORDER BY month DESC LIMIT 6`).all<Monthly>()).results,[] as Monthly[]);
 return {files:Number(total?.files||0),bytes:Number(total?.bytes||0),monthly};
}
async function count(db:PortalDatabase,table:string){
 return Number((await safe(()=>db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{n:number}>(),null))?.n||0);
}
/** Itens das bases: as linhas novas guardam blocos de itens (worker/chunks.ts), as antigas um item cada. */
async function items(db:PortalDatabase){
 return Number((await safe(()=>db.prepare("SELECT COALESCE(SUM(CASE WHEN json_type(payload)='array' THEN json_array_length(payload) ELSE 1 END),0) AS n FROM entries").first<{n:number}>(),null))?.n||0);
}
export async function usageReport(db:PortalDatabase,provider:string){
 // D1 informa o tamanho do banco em toda resposta (meta.size_after); o Turso não.
 const probe=await safe(()=>db.prepare('SELECT 1').run(),null);
 const size=Number((probe?.meta as {size_after?:number}|undefined)?.size_after);
 const [pdfs,prints,scrapForms,ccForms,dossies,datasets,entries,notes]=await Promise.all([
  files(db,'scrap_files'),files(db,'dossie_files'),count(db,'scrap_forms'),count(db,'cc_forms'),count(db,'dossies'),count(db,'datasets'),items(db),count(db,'ana_notes')
 ]);
 // Crescimento: média dos meses completos mais recentes com arquivos (o mês atual ainda está em andamento).
 const current=new Date().toISOString().slice(0,7);
 const byMonth=new Map<string,number>();
 for(const item of [...pdfs.monthly,...prints.monthly])if(item.month&&item.month!==current)byMonth.set(item.month,(byMonth.get(item.month)||0)+Number(item.bytes||0));
 const recent=[...byMonth.entries()].sort((a,b)=>b[0].localeCompare(a[0])).slice(0,3);
 const monthlyGrowth=recent.length?Math.round(recent.reduce((sum,[,bytes])=>sum+bytes,0)/recent.length):null;
 const dbBytes=Number.isFinite(size)&&size>0?size:null;
 const monthsLeft=dbBytes!==null&&monthlyGrowth?Math.max(0,Math.floor((FREE_PLAN.dbBytes-dbBytes)/monthlyGrowth)):null;
 return {provider,dbBytes,limits:FREE_PLAN,pdfs:{files:pdfs.files,bytes:pdfs.bytes},prints:{files:prints.files,bytes:prints.bytes},counts:{scrapForms,ccForms,dossies,datasets,entries,notes},monthlyGrowth,monthsLeft,measuredAt:new Date().toISOString()};
}
