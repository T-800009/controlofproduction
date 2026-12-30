import {DatabaseError} from './database.ts';
/** Public errors are classified, not raw SQL/server exceptions. Details stay
 * in the Worker log, correlated by a reference that contains no user data. */
function reason(error:unknown){
 const parts:string[]=[];const seen=new Set<unknown>();let current=error;
 for(let i=0;i<4&&current&&!seen.has(current);i++){
  seen.add(current);parts.push(current instanceof Error?current.message:String(current));
  current=typeof current==='object'&&current!==null&&'cause' in current?current.cause:null;
 }
 return parts.join(' | ');
}
export function classifyFailure(error:unknown,now=Date.now()){
 if(error instanceof DatabaseError)return {code:error.code,message:error.message,retryAfter:error.retryAfter};
 const text=reason(error);
 const reset=new Date(now);reset.setUTCHours(24,0,0,0);
 const tomorrow=Math.max(1,Math.ceil((reset.getTime()-now)/1000));
 if(/daily row read limit|daily.{0,30}read.{0,30}limit/i.test(text))return {code:'D1_DAILY_READ_LIMIT',message:'O banco atingiu a cota diária de leitura do Cloudflare D1. A consulta fica bloqueada até a renovação da cota às 00:00 UTC (21h em Brasília) ou alteração do plano. Os dados continuam armazenados.',retryAfter:tomorrow};
 if(/daily row write limit|daily.{0,30}writ.{0,30}limit/i.test(text))return {code:'D1_DAILY_WRITE_LIMIT',message:'O banco atingiu a cota diária de gravação do Cloudflare D1: a consulta continua, mas importar, marcar e salvar voltam na renovação da cota, às 00:00 UTC (21h em Brasília).',retryAfter:tomorrow};
 if(/SQLITE_FULL|database or disk is full|storage.{0,60}limit|database.{0,30}(?:size limit|maximum size)/i.test(text))return {code:'D1_STORAGE_LIMIT',message:'O banco D1 atingiu o limite de armazenamento. Confira o uso do banco no Cloudflare antes de importar outra base.',retryAfter:300};
 if(/no such table|no such column|has no column named|SQLITE_SCHEMA/i.test(text))return {code:'D1_SCHEMA_MISMATCH',message:'A estrutura do banco não corresponde à versão do portal. Confira o banco vinculado como DB; a correção precisa preservar as BOMs e marcações existentes.',retryAfter:300};
 if(/(?:database.{0,50}(?:not found|does not exist)|invalid database id)/i.test(text))return {code:'D1_NOT_FOUND',message:'O banco vinculado ao portal não foi encontrado. Confira o vínculo D1 chamado DB nas configurações do Worker.',retryAfter:300};
 if(/(?:DB|db)\.(?:prepare|batch).{0,30}not a function/i.test(text))return {code:'D1_BINDING_INVALID',message:'O vínculo DB não está configurado como banco D1. Confira Bindings no Worker do Controle de Produção.',retryAfter:300};
 if(/overloaded|too many requests|rate.?limit|too many api requests/i.test(text))return {code:'SERVER_BUSY',message:'O servidor está temporariamente sobrecarregado. As tentativas automáticas foram espaçadas; tente novamente em alguns instantes.',retryAfter:60};
 if(/D1_ERROR|D1_EXEC_ERROR|D1_TYPE_ERROR/i.test(text))return {code:'D1_QUERY_FAILED',message:'A consulta ao banco D1 falhou. O motivo técnico foi registrado no log do Worker com a referência abaixo.',retryAfter:60};
 if(error instanceof SyntaxError)return {code:'INVALID_SAVED_DATA',message:'Um registro salvo não pôde ser interpretado. O motivo foi registrado no log; a base não foi substituída por dados de exemplo.',retryAfter:300};
 return {code:'SERVER_ERROR',message:'O servidor não conseguiu carregar os dados. O motivo foi registrado no log do Worker com a referência abaixo.',retryAfter:30};
}
/** Falha do banco ou da infraestrutura (cota do D1, estrutura, conexão): sobe para o tratamento
 * geral (503 com código e referência), em vez de virar "dados inválidos" com a mensagem crua. */
export function infrastructureFailure(error:unknown){
 if(error instanceof DatabaseError)return true;
 const code=classifyFailure(error).code;
 return code!=='SERVER_ERROR'&&code!=='INVALID_SAVED_DATA';
}
export function serverFailure(error:unknown,path:string){
 const failure=classifyFailure(error),reference=crypto.randomUUID();
 console.error('portal_request_failed',JSON.stringify({reference,path,code:failure.code,reason:reason(error).slice(0,1600)}));
 return Response.json({error:`${failure.message} Código: ${failure.code} · referência ${reference}.`,code:failure.code,reference,retryAfter:failure.retryAfter},{status:503,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Retry-After':String(failure.retryAfter)}});
}

const escapeHtml=(value:string)=>value.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]!);
/** Inglês das mensagens mais comuns na página de erro (a página é montada no servidor, fora do botão PT/EN). */
const EN_MESSAGES:Record<string,string>={
 D1_DAILY_WRITE_LIMIT:'The database reached the Cloudflare D1 daily write quota: viewing still works, but importing, marking and saving come back when the quota resets at 00:00 UTC (9 p.m. Brasília).',
 D1_DAILY_READ_LIMIT:'The database reached the Cloudflare D1 daily read quota. The portal comes back when the quota resets at 00:00 UTC (9 p.m. Brasília). The data remains stored.',
};
/** Página de erro para quem navega (não JSON): mensagem clara e o caminho de volta. */
/** Cores da página de erro: as mesmas da tela de entrada (claro por padrão; escuro pelo sol/lua ou pelo sistema). */
const PAGE_DARK='--bg:#1d1d1f;--glass:linear-gradient(170deg,rgb(255 255 255 / .17),rgb(255 255 255 / .07));--edge:inset 0 1.5px 1px rgb(255 255 255 / .34),0 24px 60px -16px rgb(0 0 0 / .7);--text:#f3f4f7;--text2:#c6cad3;--text3:#a2a8b4;--pill:linear-gradient(rgb(255 255 255 / .26),rgb(255 255 255 / .13));--pill-edge:inset 0 1px 0 rgb(255 255 255 / .35),0 0 0 .5px rgb(0 0 0 / .5),0 2px 8px rgb(0 0 0 / .35);--action:#0a6fe8;color-scheme:dark';
const PAGE_STYLE=`:root{--bg:#cbc6bd;--glass:linear-gradient(170deg,rgb(255 255 255 / .8),rgb(255 255 255 / .45));--edge:inset 0 1.5px 1px #fff,0 24px 60px -16px rgb(16 20 32 / .42);--text:#15171b;--text2:#3f3d39;--text3:#55524c;--pill:linear-gradient(rgb(255 255 255 / .95),rgb(255 255 255 / .66));--pill-edge:inset 0 1px 0 #fff,0 0 0 .5px rgb(52 46 36 / .16),0 2px 7px rgb(60 52 38 / .15);--action:#0067dd;color-scheme:light}
html[data-theme=dark]{${PAGE_DARK}}@media (prefers-color-scheme:dark){html:not([data-theme]){${PAGE_DARK}}}
body{margin:0;min-height:100vh;display:grid;place-items:center;color:var(--text);font:16px/1.5 Inter,-apple-system,"Segoe UI Variable Text","Segoe UI",system-ui,Arial,sans-serif;padding:24px;box-sizing:border-box;background:var(--bg)}
main{max-width:520px;padding:34px;border-radius:32px;background:var(--glass);box-shadow:var(--edge)}
h1{font-size:26px;line-height:1.15;letter-spacing:-.02em;margin:0 0 10px}p{margin:0 0 20px;color:var(--text2)}
a{display:inline-block;margin:0 8px 8px 0;padding:11px 20px;border-radius:99px;color:var(--text);text-decoration:none;font-weight:600;background:var(--pill);box-shadow:var(--pill-edge)}a.primary{background:linear-gradient(rgb(255 255 255 / .24),transparent 55%) var(--action);box-shadow:inset 0 1px 0 rgb(255 255 255 / .45),0 4px 14px -3px rgb(0 80 190 / .5);color:#fff}a:focus-visible{outline:3px solid #3f92ff;outline-offset:2px}
small{display:block;margin-top:12px;color:var(--text3);font-size:13.5px}`;
/** Página de erro para quem navega (não JSON): mensagem clara e o caminho de volta, no idioma e no tema da pessoa. */
export function serverFailurePage(error:unknown,path:string,lang:'pt'|'en'='pt',theme:'light'|'dark'|null=null){
 const failure=classifyFailure(error),reference=crypto.randomUUID();
 console.error('portal_request_failed',JSON.stringify({reference,path,code:failure.code,reason:reason(error).slice(0,1600)}));
 const t=lang==='en'?{title:'Production Control is temporarily limited',retry:'Try again',home:'Back to the portal',ref:'Reference'}:{title:'O Controle de Produção está com limite temporário',retry:'Tentar de novo',home:'Voltar ao portal',ref:'Referência'};
 const message=lang==='en'?EN_MESSAGES[failure.code]||'The server could not complete the request. The reason was recorded in the Worker log with the reference below.':failure.message;
 // Volta para a entrada (falha ao entrar) ou para a mesma página do portal (nunca //outro-site).
 const back=path.startsWith('/auth/')?'/entrar':/^\/(?![\/\\])[^\s]{0,300}$/.test(path)?path:'/';
 const html=`<!doctype html><html lang="${lang==='en'?'en':'pt-BR'}"${theme?` data-theme="${theme}"`:''}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${escapeHtml(t.title)}</title><style>${PAGE_STYLE}</style></head><body><main><h1>${escapeHtml(t.title)}</h1><p>${escapeHtml(message)}</p><a class="primary" href="${escapeHtml(back)}">${escapeHtml(t.retry)}</a><a href="/">${escapeHtml(t.home)}</a><small>${escapeHtml(t.ref)}: ${failure.code} · ${reference}</small></main></body></html>`;
 return new Response(html,{status:503,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Retry-After':String(failure.retryAfter)}});
}
