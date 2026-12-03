import type {PortalDatabase} from './database';
import {schemaGate} from './schema-gate.ts';
/**
 * Acesso ao portal.
 *  - Alterar dados exige sessão de Administrador (ou Analista, onde a rota
 *    permite). Isso não depende de REQUIRE_PASSWORD. Consulta pode devolver
 *    somente o PDF assinado de um formulário emitido, conferido no servidor.
 *  - Consulta: modo "aberto" (qualquer pessoa com o endereço) ou
 *    "fechado" (só com o link de consulta ou com uma senha). O administrador
 *    escolhe no portal; sem escolha salva, REQUIRE_PASSWORD="true" começa fechado.
 */
export type PortalRole='admin'|'analyst'|'viewer';
export type AccessVia='password'|'link'|'open';
export type AccessMode='open'|'closed';
export interface PasswordEnv {PORTAL_PASSWORD?:string;PORTAL_ADMIN_PASSWORD?:string;PORTAL_ANALYST_PASSWORD?:string;PORTAL_VIEWER_PASSWORD?:string;REQUIRE_PASSWORD?:string;DB:PortalDatabase;}
export type Access={role:PortalRole|null;via:AccessVia|null;mode:AccessMode;adminConfigured:boolean;linkCreatedAt:string|null};
type Lang='pt'|'en';

const COOKIE='__Host-portal_session';
const LANG_COOKIE='wbyd_lang';
const THEME_COOKIE='wbyd_theme';
const NOTICE_COOKIE='wbyd_notice';
const PASSWORD_SESSION=8*3600;
const LINK_SESSION=30*24*3600;
function adminPassword(env:PasswordEnv){return env.PORTAL_ADMIN_PASSWORD||env.PORTAL_PASSWORD;}
function validPassword(value:unknown):value is string{return typeof value==='string'&&value.length>=12&&value.length<=256;}
export function configured(env:PasswordEnv){return validPassword(adminPassword(env));}
const hex=(b:ArrayBuffer)=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join('');
async function hash(s:string){return hex(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s)));}
async function tag(secret:string,token:string){const k=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);return hex(await crypto.subtle.sign('HMAC',k,new TextEncoder().encode(token)));}
function equal(a:string,b:string){if(a.length!==b.length)return false;let n=0;for(let i=0;i<a.length;i++)n|=a.charCodeAt(i)^b.charCodeAt(i);return n===0;}
function cookieValue(req:Request,name:string){const values=(req.headers.get('cookie')||'').split(';').map(s=>s.trim()).filter(s=>s.startsWith(name+'='));return values.length===1?values[0].slice(name.length+1):null;}
function sessionToken(req:Request){const t=cookieValue(req,COOKIE);return t&&/^[a-f0-9]{64}$/.test(t)?t:null;}
/** Sessão assinada (s.<nonce>.<expira>.<assinatura>): usada quando o banco não aceita gravação
 * (ex.: cota diária do D1 esgotada). Vale pela assinatura com a senha (ou o link) e o segredo das
 * sessões (session_epoch, só no banco); "Encerrar sessões" troca o segredo. */
const SIGNED=/^s\.([a-f0-9]{64})\.(\d{13,14})\.([a-f0-9]{64})$/;
function signedToken(req:Request){const t=cookieValue(req,COOKIE);const m=t?SIGNED.exec(t):null;return m?{nonce:m[1],expires:Number(m[2]),signature:m[3]}:null;}
const signedBase=(nonce:string,expires:number,epoch:string)=>`s.${nonce}.${expires}.${epoch}`;
/** Contador de tentativas em memória: reserva quando o banco não grava (por instância do Worker). */
const memoryAttempts=new Map<string,{count:number;until:number}>();
function countInMemory(key:string){
 const now=Date.now(),current=memoryAttempts.get(key);
 if(!current||current.until<=now){memoryAttempts.set(key,{count:1,until:now+900_000});if(memoryAttempts.size>5000)for(const [k,v] of memoryAttempts)if(v.until<=now)memoryAttempts.delete(k);return 1;}
 current.count++;return current.count;
}
const cookie=(value:string,age:number)=>`${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${age}`;
/** Link de consulta: a sessão fica presa ao link atual; trocar o link encerra todas. */
const linkSecret=(viewToken:string)=>'view-link:'+viewToken;
const newToken=()=>hex(crypto.getRandomValues(new Uint8Array(32)).buffer);
/** Tabelas do acesso. Ler (quem é o visitante, entrar) não depende de gravar: sem cota de
 * gravação do D1, readSchema segue com as tabelas que já existem. */
const tables=schemaGate(async db=>{
 await db.batch([
  db.prepare('CREATE TABLE IF NOT EXISTS portal_sessions(token_hash TEXT PRIMARY KEY, password_tag TEXT NOT NULL, expires INTEGER NOT NULL)'),
  db.prepare('CREATE TABLE IF NOT EXISTS portal_attempts(ip_hash TEXT PRIMARY KEY, attempts INTEGER NOT NULL, expires INTEGER NOT NULL)'),
  db.prepare('CREATE TABLE IF NOT EXISTS portal_settings(key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL)')
 ]);
 // Segredo das sessões assinadas: aleatório, só no banco (nunca vai ao navegador). Criado uma vez.
 const created=await db.prepare("INSERT OR IGNORE INTO portal_settings(key,value,updated_at) VALUES('session_epoch',?,?)").bind(newToken(),new Date().toISOString()).run().catch(()=>null);
 if(created?.meta?.changes)settingsCache=null;
});
const schema=(db:PortalDatabase)=>tables.write(db);
const readSchema=(db:PortalDatabase)=>tables.read(db);

/** POST só da própria página. Um formulário com Referrer-Policy no-referrer manda "Origin: null";
 * nesse caso vale o Sec-Fetch-Site, que o navegador preenche e uma página de fora não consegue forjar. */
export function sameOrigin(req:Request){
 const origin=req.headers.get('origin'),site=req.headers.get('sec-fetch-site');
 if(site&&site!=='same-origin'&&site!=='none')return false;
 if(origin===new URL(req.url).origin)return true;
 return origin==='null'&&site==='same-origin';
}

/** Volta só para um caminho do próprio portal (nunca //outro-site ou javascript:). */
export function safeNext(value:unknown){
 const next=typeof value==='string'?value:'';
 return /^\/(?![\/\\])[^\s\\]{0,500}$/.test(next)&&!/[\u0000-\u001f]/.test(next)?next:'/';
}

/* ---------------------------------------------------------------------- */
/* Configuração do acesso (tabela portal_settings)                         */
/* ---------------------------------------------------------------------- */
type SettingRow={key:string;value:string;updated_at:string};
let settingsCache:{db:PortalDatabase;at:number;rows:SettingRow[]}|null=null;
const SETTINGS_TTL=10_000;
async function settingRows(db:PortalDatabase){
 if(settingsCache&&settingsCache.db===db&&Date.now()-settingsCache.at<SETTINGS_TTL)return settingsCache.rows;
 await readSchema(db);
 const rows=(await db.prepare("SELECT key,value,updated_at FROM portal_settings WHERE key IN ('access_mode','view_token','session_epoch')").all<SettingRow>()).results;
 settingsCache={db,at:Date.now(),rows};
 return rows;
}
async function settings(env:PasswordEnv){
 const rows=await settingRows(env.DB),get=(key:string)=>rows.find(row=>row.key===key);
 const saved=get('access_mode')?.value;
 const mode:AccessMode=saved==='open'||saved==='closed'?saved:env.REQUIRE_PASSWORD==='true'?'closed':'open';
 const token=get('view_token');
 return {mode,viewToken:token&&/^[a-f0-9]{64}$/.test(token.value)?token.value:null,linkCreatedAt:token?.updated_at||null,epoch:get('session_epoch')?.value||'0'};
}
async function saveSetting(db:PortalDatabase,key:string,value:string){
 await schema(db);
 await db.prepare('INSERT INTO portal_settings(key,value,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at').bind(key,value,new Date().toISOString()).run();
 settingsCache=null;
}

/* ---------------------------------------------------------------------- */
/* Quem é o visitante                                                      */
/* ---------------------------------------------------------------------- */
async function session(req:Request,env:PasswordEnv,viewToken:string|null,epoch='0'):Promise<{role:PortalRole;via:AccessVia}|null>{
 const signed=signedToken(req);
 if(signed){
  const now=Date.now();
  if(signed.expires<=now||signed.expires>now+(LINK_SESSION+3600)*1000)return null;
  const base=signedBase(signed.nonce,signed.expires,epoch);
  const candidates:[PortalRole,AccessVia,string|undefined][]=[['admin','password',adminPassword(env)],['analyst','password',env.PORTAL_ANALYST_PASSWORD],['viewer','password',env.PORTAL_VIEWER_PASSWORD]];
  for(const [role,via,secret] of candidates)if(validPassword(secret)&&equal(signed.signature,await tag(secret,base)))return {role,via};
  if(viewToken&&equal(signed.signature,await tag(linkSecret(viewToken),base)))return {role:'viewer',via:'link'};
  return null;
 }
 const token=sessionToken(req);if(!token)return null;await readSchema(env.DB);
 const row=await env.DB.prepare('SELECT password_tag,expires FROM portal_sessions WHERE token_hash=?').bind(await hash(token)).first<{password_tag:string;expires:number}>();
 if(!row||row.expires<=Date.now())return null;
 const admin=adminPassword(env);
 if(validPassword(admin)&&equal(row.password_tag,await tag(admin,token)))return {role:'admin',via:'password'};
 const analyst=env.PORTAL_ANALYST_PASSWORD;
 if(validPassword(analyst)&&equal(row.password_tag,await tag(analyst,token)))return {role:'analyst',via:'password'};
 const viewer=env.PORTAL_VIEWER_PASSWORD;
 if(validPassword(viewer)&&equal(row.password_tag,await tag(viewer,token)))return {role:'viewer',via:'password'};
 if(viewToken&&equal(row.password_tag,await tag(linkSecret(viewToken),token)))return {role:'viewer',via:'link'};
 return null;
}
export async function resolveAccess(req:Request,env:PasswordEnv):Promise<Access>{
 const config=await settings(env),adminConfigured=configured(env);
 const found=await session(req,env,config.viewToken,config.epoch);
 if(found)return {...found,mode:config.mode,adminConfigured,linkCreatedAt:config.linkCreatedAt};
 if(config.mode==='open')return {role:'viewer',via:'open',mode:'open',adminConfigured,linkCreatedAt:config.linkCreatedAt};
 return {role:null,via:null,mode:'closed',adminConfigured,linkCreatedAt:config.linkCreatedAt};
}
/** Compatibilidade: papel da sessão por senha ou link (null sem sessão). */
export async function sessionRole(req:Request,env:PasswordEnv):Promise<PortalRole|null>{
 const config=await settings(env);return (await session(req,env,config.viewToken,config.epoch))?.role??null;
}
export async function authenticated(req:Request,env:PasswordEnv){return !!(await sessionRole(req,env));}

/* ---------------------------------------------------------------------- */
/* Página de entrada (PT/EN)                                               */
/* ---------------------------------------------------------------------- */
const TEXT={
 pt:{brand:'CONTROLE DE PRODUÇÃO',title:'Entrar · WBYD Controle de Produção',adminTitle:'Entrar como administrador',adminText:'Qualquer pessoa com o endereço pode consultar o portal. A senha de administrador libera importar planilhas, marcar, editar e apagar.',closedTitle:'Acesso ao portal',closedText:'Digite a senha. Para só consultar, abra o link de consulta enviado pelo administrador.',setupTitle:'Senha de administrador não cadastrada',setupText:'O Secret PORTAL_PASSWORD não existe ou tem menos de 12 caracteres. Cadastre no Cloudflare: Workers & Pages → controlofproduction → Settings → Variables and Secrets → Add → Secret.',adminLabel:'Senha de administrador',label:'Senha',button:'Entrar',back:'Voltar para a consulta',footerOpen:'BR02 · Consulta livre · Alterações só com a senha de administrador',footerClosed:'BR02 · Acesso restrito · Para só consultar, use o link do administrador'},
 en:{brand:'PRODUCTION CONTROL',title:'Sign in · WBYD Production Control',adminTitle:'Sign in as administrator',adminText:'Anyone with the address can view the portal. The administrator password unlocks importing spreadsheets, marking, editing and deleting.',closedTitle:'Portal access',closedText:'Enter the password. To view only, open the view-only link sent by the administrator.',setupTitle:'Administrator password not set',setupText:'The PORTAL_PASSWORD secret is missing or shorter than 12 characters. Add it in Cloudflare: Workers & Pages → controlofproduction → Settings → Variables and Secrets → Add → Secret.',adminLabel:'Administrator password',label:'Password',button:'Sign in',back:'Back to view-only mode',footerOpen:'BR02 · Open view-only access · Changes only with the administrator password',footerClosed:'BR02 · Restricted access · To view only, use the administrator’s link'}
} as const;
export const LOGIN_MESSAGES={
 wrong:{pt:'Senha incorreta. Tente novamente.',en:'Wrong password. Try again.'},
 tooMany:{pt:'Muitas tentativas. Aguarde 15 minutos antes de tentar novamente.',en:'Too many attempts. Wait 15 minutes before trying again.'},
 badLink:{pt:'Link de consulta inválido ou substituído. Peça o link novo ao administrador.',en:'Invalid or replaced view-only link. Ask the administrator for the new link.'},
 format:{pt:'Formato inválido.',en:'Invalid format.'},
 big:{pt:'Envio muito grande.',en:'Request too large.'},
 empty:{pt:'Informe a senha.',en:'Enter the password.'},
 origin:{pt:'Origem inválida. Abra o portal pelo endereço e tente de novo.',en:'Invalid origin. Open the portal from its address and try again.'},
 method:{pt:'Método não permitido.',en:'Method not allowed.'}
} as const;
export function requestLang(req?:Request):Lang{
 if(!req)return 'pt';
 const asked=new URL(req.url).searchParams.get('lang');if(asked==='en'||asked==='pt')return asked;
 return cookieValue(req,LANG_COOKIE)==='en'?'en':'pt';
}
/** Tema escolhido no portal (cookie wbyd_theme); sem escolha, a página segue o sistema. */
export function requestTheme(req?:Request):'light'|'dark'|null{
 if(!req)return null;
 const value=cookieValue(req,THEME_COOKIE);
 return value==='light'||value==='dark'?value:null;
}
const esc=(value:string)=>value.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]!);
const MARK='<svg viewBox="0 0 48 48" width="40" height="40" fill="none" aria-hidden="true"><path d="M5 10 13 37 24 18 35 37 43 10" stroke="currentColor" stroke-width="5.5" stroke-linecap="square" stroke-linejoin="round"/><path d="M20 7h8l-4 7z" fill="#e32636"/></svg>';
type LoginOptions={lang?:Lang;mode?:AccessMode;next?:string;setup?:boolean;rememberLang?:boolean;theme?:'light'|'dark'|null};
export function loginPage(message='',status=200,setup=false,options:LoginOptions={}){
 const lang=options.lang||'pt',t=TEXT[lang],mode=options.mode||'closed',next=safeNext(options.next||'/'),open=mode==='open';
 const isSetup=setup||!!options.setup;
 const title=isSetup?t.setupTitle:open?t.adminTitle:t.closedTitle;
 const text=isSetup?t.setupText:open?t.adminText:t.closedText;
 const langLink=(code:Lang)=>`<a href="/entrar?lang=${code}&amp;next=${encodeURIComponent(next)}"${code===lang?' aria-current="true"':''}>${code.toUpperCase()}</a>`;
 const form=isSetup?'':`<form method="post" action="/auth/login"><input type="hidden" name="next" value="${esc(next)}"><label for="password">${open?t.adminLabel:t.label}</label><input id="password" name="password" type="password" autocomplete="current-password" required maxlength="256" autofocus><button type="submit">${t.button}</button></form>`;
 const back=open?`<a class="back" href="${esc(next)}">← ${t.back}</a>`:'';
 const themeAttr=options.theme?` data-theme="${options.theme}"`:'';
 const html=`<!doctype html><html lang="${lang==='en'?'en':'pt-BR'}"${themeAttr}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${t.title}</title><style>
:root{--sky:linear-gradient(180deg,#c8d3de 0%,#dae2ea 42%,#e6ebf0 100%);--orb1:rgb(255 255 255 / .7);--orb2:rgb(150 170 194 / .28);--orb3:rgb(255 255 255 / 0);--card:linear-gradient(180deg,rgb(255 255 255 / .9),rgb(246 249 252 / .78));--edge:rgb(255 255 255 / .9);--ring:rgb(18 32 48 / .14);--text:#111b26;--text2:#3a4857;--text3:#56657a;--line:#d3dbe3;--line2:#aab7c5;--field:#fff;--err-bg:#fdecee;--err-line:#f5b5bc;--err-text:#a3141f;--seg:rgb(18 32 48 / .06);--seg-on:linear-gradient(180deg,#fff,#e6edf5);--on-edge:#7ea4d1;--shadow:0 30px 70px -28px rgb(12 24 38 / .5);--tile:linear-gradient(180deg,rgb(255 255 255 / .95),rgb(255 255 255 / .45));color-scheme:light}
html[data-theme=dark]{--sky:linear-gradient(180deg,#151d27 0%,#0f151c 50%,#0b1015 100%);--orb1:rgb(120 150 190 / .20);--orb2:rgb(60 80 110 / .22);--orb3:rgb(0 0 0 / 0);--card:linear-gradient(180deg,rgb(36 46 58 / .82),rgb(20 27 35 / .78));--edge:rgb(255 255 255 / .10);--ring:rgb(0 0 0 / .35);--text:#e8edf3;--text2:#b1bdca;--text3:#8794a3;--line:#25303c;--line2:#374555;--field:#10171f;--err-bg:rgb(255 107 118 / .14);--err-line:rgb(255 107 118 / .4);--err-text:#ffd5d9;--seg:rgb(255 255 255 / .05);--seg-on:linear-gradient(180deg,rgb(75 145 226 / .32),rgb(75 145 226 / .14));--on-edge:rgb(110 170 240 / .55);--shadow:0 34px 80px -24px rgb(0 0 0 / .8);--tile:linear-gradient(180deg,rgb(255 255 255 / .16),rgb(255 255 255 / .04));color-scheme:dark}
@media (prefers-color-scheme:dark){html:not([data-theme]){--sky:linear-gradient(180deg,#151d27 0%,#0f151c 50%,#0b1015 100%);--orb1:rgb(120 150 190 / .20);--orb2:rgb(60 80 110 / .22);--orb3:rgb(0 0 0 / 0);--card:linear-gradient(180deg,rgb(36 46 58 / .82),rgb(20 27 35 / .78));--edge:rgb(255 255 255 / .10);--ring:rgb(0 0 0 / .35);--text:#e8edf3;--text2:#b1bdca;--text3:#8794a3;--line:#25303c;--line2:#374555;--field:#10171f;--err-bg:rgb(255 107 118 / .14);--err-line:rgb(255 107 118 / .4);--err-text:#ffd5d9;--seg:rgb(255 255 255 / .05);--seg-on:linear-gradient(180deg,rgb(75 145 226 / .32),rgb(75 145 226 / .14));--on-edge:rgb(110 170 240 / .55);--shadow:0 34px 80px -24px rgb(0 0 0 / .8);--tile:linear-gradient(180deg,rgb(255 255 255 / .16),rgb(255 255 255 / .04));color-scheme:dark}}
*{box-sizing:border-box}html,body{margin:0;min-height:100%}body{min-height:100vh;display:grid;place-items:center;color:var(--text);font:16px/1.5 "Segoe UI Variable Text","Segoe UI",system-ui,-apple-system,Arial,sans-serif;padding:24px;-webkit-font-smoothing:antialiased;background:radial-gradient(900px 520px at 8% -8%,var(--orb1),transparent 60%),radial-gradient(900px 600px at 96% -4%,var(--orb2),transparent 62%),radial-gradient(1100px 700px at 30% 116%,var(--orb3),transparent 60%),var(--sky);background-attachment:fixed}
main{position:relative;overflow:hidden;width:min(440px,100%);padding:32px 32px 26px;background:var(--card);border:1px solid var(--edge);border-radius:20px;box-shadow:0 0 0 1px var(--ring),inset 0 1px 0 rgb(255 255 255 / .6),var(--shadow);-webkit-backdrop-filter:blur(20px) saturate(160%);backdrop-filter:blur(20px) saturate(160%)}main::before{content:"";position:absolute;inset:0 0 auto;height:3px;background:linear-gradient(90deg,#2a5f9e,#4b91e2)}
header{display:flex;align-items:center;gap:12px;margin-bottom:26px}header svg{color:var(--text);flex-shrink:0;padding:4px;border:1px solid var(--edge);border-radius:12px;background:var(--tile);box-shadow:0 0 0 1px var(--ring)}header div{flex:1}header b{display:block;font-weight:800;font-size:19px;line-height:1;letter-spacing:-.3px}header span{display:block;font-size:10px;font-weight:600;letter-spacing:1.8px;color:var(--text3);margin-top:5px}
nav{display:flex;gap:2px;background:var(--seg);border:1px solid var(--line2);border-radius:10px;padding:3px}nav a{color:var(--text3);text-decoration:none;font-size:11.5px;font-weight:700;padding:3px 9px;border-radius:7px}nav a[aria-current]{background:var(--seg-on);color:var(--text);box-shadow:0 0 0 1px var(--on-edge)}
h1{font-size:23px;line-height:1.25;margin:0 0 8px;letter-spacing:-.4px;font-weight:750}p{color:var(--text2);margin:0 0 6px;font-size:14.5px;line-height:1.6}.error{margin:16px 0 0;padding:10px 12px;border-radius:10px;background:var(--err-bg);border:1px solid var(--err-line);color:var(--err-text);font-size:14px}
label{display:block;margin:22px 0 8px;font-size:13.5px;font-weight:650}input{width:100%;padding:12px 14px;border-radius:11px;border:1px solid var(--line2);background:var(--field);color:var(--text);font:inherit;box-shadow:inset 0 1px 2px rgb(8 46 82 / .08)}input:focus{outline:none;border-color:#3b86e0;box-shadow:0 0 0 3px rgb(42 111 201 / .22)}
button{width:100%;margin-top:14px;padding:12px;border:1px solid #1a4f96;border-radius:11px;background:linear-gradient(180deg,rgb(255 255 255 / .42) 0%,rgb(255 255 255 / .12) 48%,rgb(255 255 255 / 0) 52%),linear-gradient(180deg,#5a9de6,#1f5cae);color:#fff;font:inherit;font-weight:700;cursor:pointer;text-shadow:0 1px 1px rgb(0 30 70 / .35);box-shadow:inset 0 1px 0 rgb(255 255 255 / .5),0 6px 14px -8px rgb(31 92 174 / .75)}button:hover{background:linear-gradient(180deg,rgb(255 255 255 / .48) 0%,rgb(255 255 255 / .14) 48%,rgb(255 255 255 / 0) 52%),linear-gradient(180deg,#6eabec,#2668bf)}button:focus-visible{outline:2px solid var(--text);outline-offset:2px}
.back{display:inline-block;margin-top:18px;color:var(--text2);font-size:14px}footer{margin-top:24px;padding-top:16px;border-top:1px solid var(--line);color:var(--text3);font-size:12px}
</style></head><body><main><header>${MARK}<div><b>WBYD</b><span>${t.brand}</span></div><nav aria-label="Idioma / Language">${langLink('pt')}${langLink('en')}</nav></header><h1>${title}</h1><p>${text}</p>${message?`<p class="error" role="alert">${esc(message)}</p>`:''}${form}${back}<footer>${open?t.footerOpen:t.footerClosed}</footer></main></body></html>`;
 const headers=new Headers({'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",'X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'same-origin','X-Robots-Tag':'noindex, nofollow'});
 if(options.rememberLang)headers.append('Set-Cookie',`${LANG_COOKIE}=${lang}; Path=/; Secure; SameSite=Lax; Max-Age=31536000`);
 return new Response(html,{status,headers});
}
function redirect(location:string,...cookies:string[]){const headers=new Headers({'Location':location,'Cache-Control':'no-store'});for(const value of cookies)headers.append('Set-Cookie',value);return new Response(null,{status:303,headers});}

/* ---------------------------------------------------------------------- */
/* Rotas: /entrar, /auth/login, /auth/logout, /consulta/<link>             */
/* ---------------------------------------------------------------------- */
async function countAttempt(env:PasswordEnv,key:string){
 try{return await countAttemptInDb(env,key);}catch{return countInMemory(key);}
}
async function countAttemptInDb(env:PasswordEnv,key:string){
 const now=Date.now();
 const attempt=await env.DB.prepare('INSERT INTO portal_attempts(ip_hash,attempts,expires) VALUES(?,1,?) ON CONFLICT(ip_hash) DO UPDATE SET attempts=CASE WHEN expires<=? THEN 1 ELSE attempts+1 END, expires=CASE WHEN expires<=? THEN ? ELSE expires END RETURNING attempts').bind(key,now+900000,now,now,now+900000).first<{attempts:number}>();
 return attempt?.attempts??99;
}
/** Cria a sessão no banco. Se o banco não gravar (cota diária do D1 esgotada), a sessão sai
 * assinada (signed=true): entra do mesmo jeito, sem gravar nada. */
async function startSession(env:PasswordEnv,secret:string,age:number):Promise<{cookie:string;signed:boolean}>{
 const token=newToken(),now=Date.now();
 try{
  await env.DB.batch([
   env.DB.prepare('INSERT INTO portal_sessions(token_hash,password_tag,expires) VALUES(?,?,?)').bind(await hash(token),await tag(secret,token),now+age*1000),
   env.DB.prepare('DELETE FROM portal_sessions WHERE expires<=?').bind(now),
   env.DB.prepare('DELETE FROM portal_attempts WHERE expires<=?').bind(now)
  ]);
  return {cookie:cookie(token,age),signed:false};
 }catch(error){
  console.warn('portal_session_signed',error instanceof Error?error.message.slice(0,200):'');
  return {cookie:await signedCookie(env,secret,age),signed:true};
 }
}
async function signedCookie(env:PasswordEnv,secret:string,age:number){
 const nonce=newToken(),expires=Date.now()+age*1000,{epoch}=await settings(env);
 return cookie(`s.${nonce}.${expires}.${await tag(secret,signedBase(nonce,expires,epoch))}`,age);
}
/** Aviso para a tela (cookie legível pelo navegador, sem dado nenhum): o banco não está gravando
 * hoje. Expira na renovação da cota do D1, às 00:00 UTC. */
function quotaNotice(){
 const reset=new Date();reset.setUTCHours(24,0,0,0);
 return `${NOTICE_COOKIE}=write-quota; Path=/; Secure; SameSite=Lax; Max-Age=${Math.max(60,Math.ceil((reset.getTime()-Date.now())/1000))}`;
}
export async function authRoute(req:Request,env:PasswordEnv,access?:Access):Promise<Response|null>{
 const url=new URL(req.url),path=url.pathname,lang=requestLang(req);
 const consulta=path.match(/^\/consulta\/([^/]*)$/);
 if(!['/auth/login','/auth/logout','/entrar'].includes(path)&&!consulta)return null;
 const current=access||await resolveAccess(req,env);
 const page=(message:string,status:number,next=url.searchParams.get('next')||'/')=>loginPage(message,status,false,{lang,mode:current.mode,next,setup:!current.adminConfigured,rememberLang:url.searchParams.has('lang'),theme:requestTheme(req)});
 if(path==='/entrar'||(path==='/auth/login'&&req.method==='GET')){
  if(req.method!=='GET'&&req.method!=='HEAD')return new Response(LOGIN_MESSAGES.method[lang],{status:405,headers:{Allow:'GET'}});
  return page('',current.adminConfigured?200:503);
 }
 if(consulta){
  if(req.method!=='GET'&&req.method!=='HEAD')return new Response(LOGIN_MESSAGES.method[lang],{status:405,headers:{Allow:'GET'}});
  const token=consulta[1],config=await settings(env);await readSchema(env.DB);
  const ip=await hash('link:'+(req.headers.get('CF-Connecting-IP')||'local'));
  if(!/^[a-f0-9]{64}$/.test(token)||!config.viewToken||!equal(token,config.viewToken)){
   const attempts=await countAttempt(env,ip);
   if(attempts>20){const r=page(LOGIN_MESSAGES.tooMany[lang],429,'/');r.headers.set('Retry-After','900');return r;}
   return page(LOGIN_MESSAGES.badLink[lang],404,'/');
  }
  // Quem já entrou como ADM ou Analista continua com o mesmo acesso.
  if(current.role&&current.via==='password'&&current.role!=='viewer')return redirect(safeNext(url.searchParams.get('next')));
  const started=await startSession(env,linkSecret(config.viewToken),LINK_SESSION);
  return redirect(safeNext(url.searchParams.get('next')),started.cookie,...(started.signed?[quotaNotice()]:[]));
 }
 if(req.method!=='POST')return new Response(LOGIN_MESSAGES.method[lang],{status:405,headers:{Allow:'POST'}});
 if(!sameOrigin(req))return page(LOGIN_MESSAGES.origin[lang],403);
 await readSchema(env.DB);
 if(path==='/auth/logout'){const token=sessionToken(req);if(token)await env.DB.prepare('DELETE FROM portal_sessions WHERE token_hash=?').bind(await hash(token)).run().catch(()=>{});return redirect('/',cookie('',0));}
 if(!current.adminConfigured)return page('',503);
 if(!req.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded'))return page(LOGIN_MESSAGES.format[lang],415);
 const reader=req.body?.getReader();if(!reader)return page(LOGIN_MESSAGES.empty[lang],400);
 let raw='',size=0;const decoder=new TextDecoder();while(true){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>4096){await reader.cancel();return page(LOGIN_MESSAGES.big[lang],413);}raw+=decoder.decode(value,{stream:true});}raw+=decoder.decode();
 const form=new URLSearchParams(raw),password=form.get('password')||'',next=safeNext(form.get('next'));
 if(password.length>256)return page(LOGIN_MESSAGES.wrong[lang],400,next);
 const ip=await hash(req.headers.get('CF-Connecting-IP')||'local');
 if(await countAttempt(env,ip)>10){const response=page(LOGIN_MESSAGES.tooMany[lang],429,next);response.headers.set('Retry-After','900');return response;}
 const typed=await hash(password);
 const candidates:[PortalRole,string|undefined][]=[['admin',adminPassword(env)],['analyst',env.PORTAL_ANALYST_PASSWORD],['viewer',env.PORTAL_VIEWER_PASSWORD]];
 let matched:string|null=null,role:PortalRole|null=null;
 for(const [candidateRole,secret] of candidates){if(!matched&&validPassword(secret)&&equal(typed,await hash(secret))){matched=secret;role=candidateRole;}}
 if(!matched||!role)return page(LOGIN_MESSAGES.wrong[lang],401,next);
 // Entrou certo: zera as tentativas deste endereço (se o banco não gravar, a sessão sai assinada mesmo assim).
 memoryAttempts.delete(ip);
 await env.DB.prepare('DELETE FROM portal_attempts WHERE ip_hash=?').bind(ip).run().catch(()=>{});
 const started=await startSession(env,matched,role==='viewer'?LINK_SESSION:PASSWORD_SESSION);
 return redirect(next,started.cookie,...(started.signed?[quotaNotice()]:[]));
}

/* ---------------------------------------------------------------------- */
/* /api/access: o administrador escolhe o modo e gera o link de consulta    */
/* ---------------------------------------------------------------------- */
const jsonResponse=(value:unknown,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
async function accessSummary(env:PasswordEnv,origin:string){
 const config=await settings(env);await readSchema(env.DB);
 const counts=await env.DB.prepare('SELECT COUNT(*) AS total FROM portal_sessions WHERE expires>?').bind(Date.now()).first<{total:number}>();
 return {mode:config.mode,link:config.viewToken?`${origin}/consulta/${config.viewToken}`:null,linkCreatedAt:config.linkCreatedAt,activeSessions:Number(counts?.total||0),analystConfigured:validPassword(env.PORTAL_ANALYST_PASSWORD),viewerPasswordConfigured:validPassword(env.PORTAL_VIEWER_PASSWORD)};
}
export async function accessRoute(req:Request,env:PasswordEnv,access:Access):Promise<Response>{
 const url=new URL(req.url);
 if(access.role!=='admin'||access.via!=='password')return jsonResponse({error:'Somente o administrador gerencia o acesso.'},403);
 if(req.method==='GET')return jsonResponse(await accessSummary(env,url.origin));
 if(req.method!=='POST')return jsonResponse({error:'Método não permitido.'},405);
 if(!sameOrigin(req))return jsonResponse({error:'Origem inválida.'},403);
 if(!req.headers.get('content-type')?.startsWith('application/json'))return jsonResponse({error:'Formato inválido.'},415);
 let body:any;try{const text=await req.text();if(text.length>2000)throw Error();body=JSON.parse(text);}catch{return jsonResponse({error:'Formato inválido.'},400);}
 if(body?.action==='mode'){
  if(body.mode!=='open'&&body.mode!=='closed')return jsonResponse({error:'Escolha aberto ou fechado.'},400);
  await saveSetting(env.DB,'access_mode',body.mode);
  return jsonResponse(await accessSummary(env,url.origin));
 }
 if(body?.action==='link'){
  // Link novo: o antigo para de funcionar e as sessões abertas por ele terminam.
  await saveSetting(env.DB,'view_token',newToken());
  return jsonResponse(await accessSummary(env,url.origin));
 }
 if(body?.action==='end-sessions'){
  const token=sessionToken(req);
  await env.DB.prepare('DELETE FROM portal_sessions WHERE token_hash<>?').bind(token?await hash(token):'').run();
  // Sessões assinadas param de valer com o segredo novo; quem está pedindo continua dentro.
  await saveSetting(env.DB,'session_epoch',newToken());
  const response=jsonResponse(await accessSummary(env,url.origin));
  if(!token){const secret=adminPassword(env);if(validPassword(secret))response.headers.append('Set-Cookie',(await startSession(env,secret,PASSWORD_SESSION)).cookie);}
  return response;
 }
 return jsonResponse({error:'Ação inválida.'},400);
}
