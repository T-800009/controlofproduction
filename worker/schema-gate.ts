import type {PortalDatabase} from './database';
/**
 * Estrutura do banco (CREATE TABLE IF NOT EXISTS…), feita uma vez por instância do Worker.
 *  - write(db): antes de gravar. A estrutura precisa existir; o erro sobe.
 *  - read(db): antes de ler. Tenta criar, mas a leitura segue se o banco recusar
 *    (cota diária de gravação do D1 esgotada, por exemplo): as tabelas já existem.
 *    Depois de uma recusa, a próxima tentativa só acontece 1 minuto depois.
 */
const RETRY_MS=60_000;
export function schemaGate(create:(db:PortalDatabase)=>Promise<unknown>){
 const ready=new WeakMap<PortalDatabase,Promise<void>>(),failedAt=new WeakMap<PortalDatabase,number>();
 function run(db:PortalDatabase){
  let promise=ready.get(db);
  if(!promise){
   promise=Promise.resolve().then(()=>create(db)).then(()=>{failedAt.delete(db);},error=>{ready.delete(db);failedAt.set(db,Date.now());throw error;});
   ready.set(db,promise);
  }
  return promise;
 }
 return {
  write:(db:PortalDatabase)=>run(db),
  async read(db:PortalDatabase){
   if(!ready.has(db)&&Date.now()-(failedAt.get(db)??0)<RETRY_MS)return;
   await run(db).catch(()=>{});
  },
 };
}
/** Erro de tabela que ainda não existe (criada por uma versão nova num dia sem cota de gravação). */
export function missingTable(error:unknown,table:string){
 return new RegExp(`no such table:?\\s*${table}\\b`,'i').test(String((error as Error)?.message||error));
}
