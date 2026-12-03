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
const PAGE_DARK='--sky:linear-gradient(180deg,#151d27 0%,#0f151c 50%,#0b1015 100%);--orb1:rgb(120 150 190 / .20);--orb2:rgb(60 80 110 / .22);--card:linear-gradient(180deg,rgb(36 46 58 / .82),rgb(20 27 35 / .78));--edge:rgb(255 255 255 / .10);--text:#e8edf3;--text2:#b1bdca;--text3:#8794a3;--line:#374555;--button:linear-gradient(180deg,rgb(60 74 92 / .92),rgb(34 44 56 / .92));color-scheme:dark';
const PAGE_STYLE=`:root{--sky:linear-gradient(180deg,#c8d3de 0%,#dae2ea 42%,#e6ebf0 100%);--orb1:rgb(255 255 255 / .7);--orb2:rgb(150 170 194 / .28);--card:linear-gradient(180deg,rgb(255 255 255 / .9),rgb(246 249 252 / .78));--edge:rgb(255 255 255 / .9);--text:#111b26;--text2:#3a4857;--text3:#56657a;--line:#b4c0cd;--button:linear-gradient(180deg,#fff,#e9edf2);color-scheme:light}
html[data-theme=dark]{${PAGE_DARK}}@media (prefers-color-scheme:dark){html:not([data-theme]){${PAGE_DARK}}}
body{margin:0;min-height:100vh;display:grid;place-items:center;color:var(--text);font:15px/1.6 "Segoe UI Variable Text","Segoe UI",system-ui,-apple-system,Arial,sans-serif;padding:24px;box-sizing:border-box;background:radial-gradient(900px 520px at 8% -8%,var(--orb1),transparent 60%),radial-gradient(900px 600px at 96% -4%,var(--orb2),transparent 62%),var(--sky);background-attachment:fixed}
main{position:relative;overflow:hidden;max-width:520px;padding:28px 30px;border:1px solid var(--edge);border-radius:20px;background:var(--card);box-shadow:0 30px 70px -28px rgb(12 24 38 / .5);-webkit-backdrop-filter:blur(20px) saturate(160%);backdrop-filter:blur(20px) saturate(160%)}main::before{content:"";position:absolute;inset:0 0 auto;height:3px;background:linear-gradient(90deg,#2a5f9e,#4b91e2)}
h1{font-size:18px;margin:0 0 10px}p{margin:0 0 18px;color:var(--text2)}
a{display:inline-block;margin:0 10px 8px 0;padding:9px 14px;border-radius:11px;border:1px solid var(--line);color:var(--text);text-decoration:none;font-weight:600;background:var(--button)}a.primary{background:linear-gradient(180deg,rgb(255 255 255 / .42) 0%,rgb(255 255 255 / .12) 48%,rgb(255 255 255 / 0) 52%),linear-gradient(180deg,#5a9de6,#1f5cae);color:#fff;border-color:#1a4f96;text-shadow:0 1px 1px rgb(0 30 70 / .35)}
small{display:block;margin-top:10px;color:var(--text3);font-size:12px}`;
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
