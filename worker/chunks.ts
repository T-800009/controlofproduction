/*
 * Listas grandes gravadas em blocos de até ~90 KB (uma linha do banco por bloco).
 * O D1 cobra por linha gravada, então um bloco com centenas de itens custa o
 * mesmo que um item. 90 KB também cabe num comando SQL da cópia do banco
 * (scripts/copiar-banco-d1.mjs: o D1 aceita comandos de até 100 KB).
 */
const CHUNK_BYTES=90_000;
const utf8=new TextEncoder();
/** Divide a lista em blocos JSON ("[...]"), sem passar de ~90 KB cada (um item maior fica sozinho). */
export function packChunks(items:unknown[]):string[]{
 const chunks:string[]=[];let part:string[]=[],size=2;
 for(const item of items){
  const text=JSON.stringify(item),bytes=utf8.encode(text).length+1;
  if(part.length&&size+bytes>CHUNK_BYTES){chunks.push('['+part.join(',')+']');part=[];size=2;}
  part.push(text);size+=bytes;
 }
 if(part.length)chunks.push('['+part.join(',')+']');
 return chunks;
}
/** Uma linha guarda um item (formato antigo) ou um bloco de itens (lista). */
export function chunkItems(payload:string):any[]{
 const value=JSON.parse(payload);
 return Array.isArray(value)?value:[value];
}
