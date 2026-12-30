import {stockUpdaterRoute,stockUpdaterAgentRoute} from './stock-updater';
import {authRoute,accessRoute,loginPage,resolveAccess,requestLang,requestTheme,sameOrigin,type PortalRole,type PasswordEnv} from './auth';
import {automaticSource,automaticCoois,automaticAnaSource,automaticPostoSheet} from './automatic';
import {ensureSchema,ensureReadSchema,list,listPlans,updatePlanUnits,read,save,savePostoLayout,removeDataset,updateDatasetMeta,DatasetRemovalError,listManualChecks,manualChecksRevision,manualChecksStatus,updateManualChecks,clearManualChecks,opStatusRevision,sapReadTimes,listOpStatuses,updateOpStatus,updateOpStatuses,MB51_FILE_ID,SAP_MB51_ID} from './storage';
import {FILE_FORMAT} from '../lib/mb51-file';
import {isOpStatus} from '../lib/op-status';
import {applyOpAuto,withAuto} from './op-auto';
import {askRecheck,reopenRule} from './stock-updater';
import {anaNotesRoute} from './ana-notes';
import {anaExplanationsRoute,type ExplanationAI} from './ana-explanations';
import {pcpAssistantRoute} from './pcp-assistant';
import {isScrapReminderCron,runScrapReminders,scrapReminderPreview,type ReminderEnv} from './pcp-reminders';
import {chassisRoute} from './chassis';
import {chassisLabelsRoute} from './chassis-labels';
import {partFlagsRoute} from './part-flags';
import {migoOpenRoute} from './migo-open';
import {inventoryCountsRoute} from './inventory-counts';
import {opItemsRoute} from './op-items';
import {bomQuantityRoute} from './bom-quantity';
import {STOCK_MODULES,stockModule} from '../lib/stock-modules';
import {PORTAL_VERSION} from '../lib/version';
import {infrastructureFailure,serverFailure,serverFailurePage} from './server-errors';
import {secured} from './security-headers';
import {readSupply,saveSupply,SupplyError} from './supply-audit';
import {listReturns,saveReturn,ReturnError} from './warehouse-returns';
import {checkPostoFileScope,validatePostoRows,type PostoResponse,type PostoRow} from '../lib/posto-a-posto';
import {allowRequest,underLimit,record,VIEW_LIMITS} from './rate-limit';
import {usageReport} from './usage';
import {resolveDatabase,databaseProvider,type DatabaseEnv} from './database';
import {DossieError,listDossies,getDossie,createDossies,updateDossie,sendDossie,answerDossie,closeDossie,reopenDossie,deleteDossie,addDossieFile,deleteDossieFile,readDossieFile,bomLookup} from './dossies';
import {ScrapError,docKind,listScrapForms,lookupMaterials,readScrapFile,listScrapPdfReviews,readScrapPdfReview,createScrapForm,importScrapForm,importScrapSheet,migrateList,migrateForm,updateScrapDraft,uploadScrapPdf,confirmScrapSignature,reopenScrapForm,updateScrapPosting,markScrapSent,deleteScrapForm} from './scrap-forms';
import {qaScrapFormRoute} from './qa-scrap-form';
/** Connector snapshots (MB51, MB52) older than this give way to the Google sheet. */
const SNAPSHOT_FRESH_MS=12*60*60*1000;
interface Env extends Omit<PasswordEnv,'DB'>,DatabaseEnv,ReminderEnv {GOOGLE_SERVICE_ACCOUNT_JSON?:string;REQUIRE_PASSWORD?:string;ASSETS:Fetcher;ETIQUETAS?:Fetcher;AI?:ExplanationAI;BYD_QA_SCRAP_DRAFT_PUBLIC_KEY?:string;}
function json(value:unknown,status=200){return Response.json(value,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});}
async function bodyLimited(req:Request){
 if(Number(req.headers.get('content-length')||0)>15000000)throw Error('Use até 15 MB por envio.');
 const reader=req.body?.getReader();if(!reader)throw Error('Envio vazio.');let size=0;const chunks:string[]=[];const decoder=new TextDecoder();
 while(true){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>15000000){await reader.cancel();throw Error('Use até 15 MB por envio.');}chunks.push(decoder.decode(value,{stream:true}));}
 chunks.push(decoder.decode());return JSON.parse(chunks.join(''));
}
export default {
 async fetch(req:Request,bindings:Env):Promise<Response>{return secured(await handle(req,bindings));},
 async scheduled(controller:ScheduledController,bindings:Env){
  if(isScrapReminderCron(bindings,controller.cron))await runScrapReminders(await resolveDatabase(bindings),bindings);
 },
};
async function handle(req:Request,bindings:Env):Promise<Response>{
  const url=new URL(req.url),path=url.pathname;
  try{
   if(path==='/api/integracoes/qa/scrap-form')return await qaScrapFormRoute(req,bindings.BYD_QA_SCRAP_DRAFT_PUBLIC_KEY,()=>resolveDatabase(bindings));
   const env={...bindings,DB:await resolveDatabase(bindings)};
   if(path.startsWith('/api/stock-updater/agent/'))return await stockUpdaterAgentRoute(req,env.DB,()=>automaticCoois(env));
   // Consulta não edita dados. A devolução do PDF assinado tem permissão própria.
   const access=await resolveAccess(req,env);
   const route=await authRoute(req,env,access);if(route)return route;
   if(!access.role){
    if(path.startsWith('/api/'))return json({error:access.adminConfigured?'Acesso de consulta fechado. Abra o link de consulta ou entre com a senha.':'O responsável precisa configurar a senha do portal.',code:'LOGIN_REQUIRED'},access.adminConfigured?401:503);
    return loginPage('',access.adminConfigured?200:503,!access.adminConfigured,{lang:requestLang(req),mode:'closed',next:path+url.search,theme:requestTheme(req)});
   }
   const role:PortalRole=access.role;
   const isAdmin=role==='admin';
   if(role==='viewer'&&path.startsWith('/api/')&&!allowRequest((access.via==='open'?'open:':'view:')+(req.headers.get('CF-Connecting-IP')||'local'),access.via==='open'?VIEW_LIMITS.open:VIEW_LIMITS.session)){
    return Response.json({error:'Muitas consultas seguidas deste endereço. Aguarde um minuto e tente de novo.',code:'RATE_LIMITED',retryAfter:60},{status:429,headers:{'Cache-Control':'no-store','Retry-After':'60'}});
   }
   // Leituras do Google (MB51, saldos, fontes da Ana) custam cota da planilha: consulta sem senha tem freio próprio.
   if(role==='viewer'&&(path==='/api/automatic'||path==='/api/posto-sheet'||path==='/api/etiquetas-postos'||path==='/api/coois'||path==='/api/ana-source')&&!allowRequest('source:'+(req.headers.get('CF-Connecting-IP')||'local'),VIEW_LIMITS.sources)){
    return Response.json({error:'Muitas atualizações seguidas deste endereço. Aguarde um minuto e clique em Atualizar dados de novo.',code:'RATE_LIMITED',retryAfter:60},{status:429,headers:{'Cache-Control':'no-store','Retry-After':'60'}});
   }
   if(path==='/api/version')return json({version:PORTAL_VERSION,d1WriteQuotaSafe:true,signedSessionFallback:true,checkPages:true,chunkedEntries:true,readOnlyWithoutPassword:true,adminPasswordForChanges:true,accessModes:['open','closed'],viewLink:true,securityHeaders:true,loginOriginFix:true,viewerRateLimit:true,usagePanel:true,anaEmailTrilingual:true,checkBomsExplanations:true,checkBomsTextRevision:!!bindings.AI,languageToggle:true,chassisControl:true,chassisLabels:true,graficoEmailStartedOps:true,partFlags:true,manualOpItems:true,anyPdfImport:true,formalEmail:true,staleTabGuard:true,attachAnyPdf:true,ccApprovalOnLastPage:true,dossies:true,scrapForms:true,costCenterForms:true,costCenterFromSpreadsheet:true,costCenterMaxItems:300,legacyImport:true,scrapFormSignatureCheck:true,costCenterSheetRead:false,allOpsOk:true,stock7000Projects:true,planBoms:true,bomDelete:true,bomImportWithoutOpColumns:true,bomEditOps:true,stock7000SingleMb51Read:true,databaseProvider:databaseProvider(bindings),tursoSupported:true,databaseErrorCodes:true,revisionOnlyPolling:true,mb51Trace:true,scrapDocumentReconciliation:true,backgroundSourceProcessing:true,stockSources:STOCK_MODULES.map(stock=>({id:stock.id,sheet:stock.sheet})),warehouseClassFilter:true,spacedNavigation:true,operationalStatusChart:true,warehouseConsolidated:true,warehouseSharedBalance:true,opCardsWithoutSapCounts:true,responsiveLayout:true,anaNotesSingleColumn:true,anaOrderCards:true,production7000First:true,productionDepots:{BC12:"7000",BC22:"7001"},stock7001:true,stockUpdater:true,warehouse2000Comparison:true,mb51OrderCoverage:true,automaticSource:true,coois:true,cooisOptional:true,anaCheck:true,anaVisualOverview:true,anaPortugueseDescriptions:true,anaSharedNotes:true,anaAnalystRole:true,anaCooisPendingFlag:true,anaNativeSap:true,anaCostReferences:true,anaCurrencyTotals:true,anaCoverageAudit:true,opStatusAndConsumptionViews:true,anaOptionalMm60:true,anaSources:['KOB1','ZPP009','MM60','COOIS'],physicalFinalization:false,manualOpStatus:true,stockSingleRead:true,stock2000:true,stockHeaderMapping:true,opClassChart:true,mainChartNavigation:true,fullWidthLayout:true,topTableScroll:true,sapOnlyPending:false,neutralTheme:true,excelFormula:false,formulaKeyFallback:true,footerBomUpload:true,multipleBoms:true,autoBomRevision:true,scrap:true,scrapDiagnostics:true,scrapConsumption:true,scrapNetting:true,overageNotShortage:true,sharedAdminChecks:true,viewerReadOnly:true,bulkManualChecks:true,instantSharedChecks:true,refreshIntervalMinutes:0,manualRefreshOnly:true,fixedBomItems:true,performanceOptimized:true});
   if(path==='/api/stock-updater'||path==='/api/stock-updater/connector')return await stockUpdaterRoute(req,env.DB,access,()=>automaticCoois(env));
   if(path==='/api/session')return json({role,via:access.via,mode:access.mode,adminConfigured:access.adminConfigured,canEdit:role!=='viewer',canMark:isAdmin,canWriteAna:isAdmin||role==='analyst'});
   if(path==='/api/access')return await accessRoute(req,env,access);
   if(path==='/api/warehouse-returns'){
    if(req.method==='GET')return json({records:await listReturns(env.DB),canEdit:isAdmin});
    if(req.method!=='POST')return json({error:'Método não permitido.'},405);
    if(!isAdmin)return json({error:'Somente o administrador pode registrar a conferência do Warehouse.'},403);
    if(!sameOrigin(req))return json({error:'Origem inválida.'},403);
    if(!req.headers.get('content-type')?.startsWith('application/json'))return json({error:'Formato inválido.'},415);
    try{const body=await bodyLimited(req);return json({record:await saveReturn(env.DB,body?.data,body?.version),canEdit:true});}
    catch(error){if(error instanceof ReturnError)return json({error:error.message},error.status);throw error;}
   }
   if(path==='/api/posto-a-posto'){
    if(req.method!=='GET'&&req.method!=='POST')return json({error:'Método não permitido.'},405);
    if(req.method==='POST'){
     if(!isAdmin)return json({error:'Somente o administrador pode importar o Posto a Posto.'},403);
     if(!sameOrigin(req))return json({error:'Origem inválida.'},403);
     if(!req.headers.get('content-type')?.startsWith('application/json'))return json({error:'Formato inválido.'},415);
    }
    const id=url.searchParams.get('id')||'',plan=/^plano:[a-z0-9-]{1,120}$/.test(id);
    if(!plan&&!/^consumo:.{1,190}$/.test(id))return json({error:'Escolha uma BOM para consultar o Posto a Posto.'},400);
    await ensureReadSchema(env.DB);
    const project=(await (plan?listPlans:list)(env.DB)).find(p=>p.id===id);
    if(!project)return json({error:'BOM não encontrada. Atualize a análise antes de escolher o Posto a Posto.'},404);
    const response=(stored:Awaited<ReturnType<typeof read>>):PostoResponse=>({
     canImport:isAdmin,name:project.name,revision:project.revision,version:stored?.version||'new',
     layout:stored&&stored.name===project.name&&stored.revision===project.revision?{
      rows:stored.rows as PostoRow[],fileName:stored.source,sheet:stored.sheetName||'',importedAt:stored.updatedAt||''
     }:null,
    });
    if(req.method==='GET')return json(response(await read(env.DB,'posto:'+id)));
    try{
     const body=await bodyLimited(req);
     if(body?.name!==project.name||body?.revision!==project.revision)return json({error:'A revisão da BOM mudou. Atualize a análise e selecione a planilha desta revisão.'},409);
     const fileName=String(body.fileName??'').split(/[\\/]/).pop()!.replace(/[\u0000-\u001f\u007f]/g,'').trim();
     const sheet=String(body.sheet??'').trim();
     if(!fileName||fileName.length>160||!sheet||sheet.length>80||typeof body.version!=='string')throw Error('Informe o arquivo e a aba do Posto a Posto.');
     checkPostoFileScope(fileName,project);
     const rows=validatePostoRows(body.rows);
     await ensureSchema(env.DB);
     return json(response(await savePostoLayout(env.DB,project,rows,fileName,sheet,body.version)));
    }catch(e){
     if(infrastructureFailure(e))throw e;
     const message=(e as Error).message;
     return json({error:message},message.startsWith('Outra atualização foi salva')?409:400);
    }
   }
   if(path==='/api/supply-audit'){
    if(req.method==='GET')return json({audit:await readSupply(env.DB),canEdit:isAdmin});
    if(req.method!=='POST')return json({error:'Método não permitido.'},405);
    if(!isAdmin)return json({error:'Somente o administrador pode salvar a conferência de entregas.'},403);
    if(!sameOrigin(req))return json({error:'Origem inválida.'},403);
    if(!req.headers.get('content-type')?.startsWith('application/json'))return json({error:'Formato inválido.'},415);
    try{const body=await bodyLimited(req);return json({audit:await saveSupply(env.DB,body?.data,body?.version),canEdit:true});}
    catch(error){if(error instanceof SupplyError)return json({error:error.message},error.status);throw error;}
   }
   if(path==='/api/usage'){
    // Uso do banco × plano grátis do Cloudflare: só o ADM (as contagens leem tabelas inteiras).
    if(!isAdmin||access.via!=='password')return json({error:'Somente o administrador vê o uso do banco.'},403);
    if(req.method!=='GET')return json({error:'Método não permitido.'},405);
    if(!env.DB)return json({error:'Banco de dados não configurado.'},503);
    return json(await usageReport(env.DB,databaseProvider(bindings)));
   }
   if(path==='/api/ana-notes')return await anaNotesRoute(req,env.DB,role);
   if(path==='/api/ana-explanations')return await anaExplanationsRoute(req,env.DB,env.AI);
   if(path==='/api/pcp-assistant'){
    if(req.method!=='POST')return json({error:'Método não permitido.'},405);
    if(!sameOrigin(req))return json({error:'Origem inválida.'},403);
    return await pcpAssistantRoute(req,env.DB,access,env.AI);
   }
   if(path==='/api/pcp-reminders'){
    if(req.method!=='GET')return json({error:'Método não permitido.'},405);
    if(access.via!=='password'||(role!=='admin'&&role!=='analyst'))return json({error:'Entre como Analista ou ADM para consultar as assinaturas pendentes.'},403);
    return json(await scrapReminderPreview(env.DB,env));
   }
   if(path==='/api/chassis')return await chassisRoute(req,env.DB,role);
   if(path==='/api/chassis-labels')return await chassisLabelsRoute(req,env.DB,role);
   if(path==='/api/part-flags')return await partFlagsRoute(req,env.DB,role);
   if(path==='/api/migo-open')return await migoOpenRoute(req,env.DB);
   if(path==='/api/inventory-counts')return await inventoryCountsRoute(req,env.DB,role);
   if(path==='/api/op-items')return await opItemsRoute(req,env.DB,role);
   if(path==='/api/bom-quantity')return await bomQuantityRoute(req,env.DB,role);
   if(path==='/api/data'){
    if(!env.DB)return json({error:'Banco de dados não configurado.'},503);
    // Ler não depende de gravar: sem cota de gravação do D1, a consulta continua.
    await (req.method==='GET'?ensureReadSchema:ensureSchema)(env.DB);
    if(req.method==='GET'){
     const id=url.searchParams.get('id');if(id&&!/^consumo:.{1,190}$/.test(id)&&!stockModule(id))return json({error:'Módulo inválido.'},400);
     if(!id)return json(await list(env.DB));
     const found=await read(env.DB,id);
     if(!found)return json({error:'BOM não encontrada. Ela pode ter sido apagada; escolha outra BOM ativa.',code:'DATASET_NOT_FOUND'},404);
     return json(found);
    }
    if(req.method==='DELETE'){
     if(!isAdmin)return json({error:'Somente o administrador pode apagar uma BOM.'},403);
     if(!sameOrigin(req))return json({error:'Origem inválida.'},403);
     try{return json(await removeDataset(env.DB,url.searchParams.get('id')||'',url.searchParams.get('version')||''));}
     catch(e){if(e instanceof DatasetRemovalError)return json({error:e.message},e.status);throw e;}
    }
    if(req.method==='POST'){
     if(!isAdmin)return json({error:'Somente o administrador pode importar ou alterar bases.'},403);
     if(!sameOrigin(req))return json({error:'Origem inválida.'},403);
     if(!req.headers.get('content-type')?.startsWith('application/json'))return json({error:'Formato inválido.'},415);
     try{const saved=await save(env.DB,await bodyLimited(req));if(saved.id.startsWith('consumo:'))await clearManualChecks(env.DB,saved.id);return json(saved);}catch(e){if(infrastructureFailure(e))throw e;return json({error:(e as Error).message},400);}
    }
    return json({error:'Método não permitido.'},405);
   }
   if(path==='/api/scrap-forms'){
    if(!env.DB)return json({error:'Banco de dados não configurado.'},503);
    const canEdit=role==='admin'||role==='analyst';
    const canUploadSigned=canEdit||access.adminConfigured;
    try{
     if(req.method==='GET'){
      const file=url.searchParams.get('file');
      const review=url.searchParams.get('review'),reviews=url.searchParams.get('reviews');
      if(review!==null||reviews!==null){
       if(!canEdit)return json({error:'Somente Analista ou Administrador pode acessar PDFs para conferência.'},403);
       if(review===null)return json({reviews:await listScrapPdfReviews(env.DB,reviews,docKind(url.searchParams.get('doc')))});
       const found=await readScrapPdfReview(env.DB,file,review);
       return new Response(found.bytes,{headers:{'Content-Type':'application/pdf','Content-Disposition':`attachment; filename*=UTF-8''${encodeURIComponent(found.name)}`,'Cache-Control':'private, no-store','Content-Security-Policy':"default-src 'none'; sandbox"}});
      }
      if(file!==null){
       const found=await readScrapFile(env.DB,file,Number(url.searchParams.get('version')));
       return new Response(found.bytes,{headers:{'Content-Type':'application/pdf','Content-Disposition':`${url.searchParams.has('download')?'attachment':'inline'}; filename*=UTF-8''${encodeURIComponent(found.name)}`,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','X-Frame-Options':'SAMEORIGIN','X-File-Sha256':found.sha256,'X-File-Kind':found.kind}});
      }
      const lookup=url.searchParams.get('lookup');
      if(lookup!==null)return json(await lookupMaterials(env.DB,lookup.slice(0,1000)));
      return json({forms:await listScrapForms(env.DB,docKind(url.searchParams.get('doc'))),canEdit,canUploadSigned,canDelete:role==='admin',role});
     }
     if(req.method!=='POST')return json({error:'Método não permitido.'},405);
     if(!sameOrigin(req))return json({error:'Origem inválida.'},403);
     if(!req.headers.get('content-type')?.startsWith('application/json'))return json({error:'Formato inválido.'},415);
     let body:any;
     try{body=await bodyLimited(req);}catch(e){return json({error:e instanceof SyntaxError?'Formato inválido.':(e as Error).message},400);}
     if(!body||typeof body!=='object')return json({error:'Formato inválido.'},400);
     // Consulta devolve somente o PDF assinado de um formulário já emitido.
     // Criar, editar, emitir, reabrir, excluir e alterar dados continuam protegidos.
     if(!canEdit&&!(canUploadSigned&&body.action==='upload'&&body.kind==='signed'))return json({error:'O perfil Consulta pode devolver o PDF assinado. Use o acesso de Analista ou Administrador para alterar os formulários.'},403);
     // Devolução sem senha: no máximo 30 PDFs guardados por hora por endereço (freio contra envio em massa).
     const uploadKey='scrap-upload:'+(req.headers.get('CF-Connecting-IP')||'local');
     if(role==='viewer'&&!underLimit(uploadKey,30))return Response.json({error:'Muitos PDFs enviados deste endereço na última hora. Aguarde um pouco ou peça ao Analista para anexar.',code:'RATE_LIMITED',retryAfter:600},{status:429,headers:{'Cache-Control':'no-store','Retry-After':'600'}});
     const revision=body.revision,kind=docKind(body.doc);
     switch(body.action){
      case 'create':return json({form:await createScrapForm(env.DB,body.data,role,new Date(),kind)});
      case 'update':return json({form:await updateScrapDraft(env.DB,body.id,revision,body.data,kind)});
      case 'import':return json({form:await importScrapForm(env.DB,body,role,kind)});
      case 'migrateList':if(role!=='admin')return json({error:'Somente o administrador traz dados do site antigo.'},403);return json(await migrateList(env.DB,body));
      case 'migrateForm':if(role!=='admin')return json({error:'Somente o administrador traz dados do site antigo.'},403);return json(await migrateForm(env.DB,body,role));
      case 'importSheet':if(kind!=='scrap')return json({error:'Ação inválida.'},400);return json(await importScrapSheet(env.DB,body,role));
      case 'upload':{const result=await uploadScrapPdf(env.DB,body,role,kind);if(role==='viewer')record(uploadKey,3_600_000);return json(result);}
      case 'confirm':return json({form:await confirmScrapSignature(env.DB,body.id,revision,body.field,role,kind)});
      case 'reopen':return json({form:await reopenScrapForm(env.DB,body.id,revision,role,kind)});
      case 'posting':return json({form:await updateScrapPosting(env.DB,body.id,revision,{costCenter:body.costCenter,sapDocument:body.sapDocument,pr:body.pr,prDate:body.prDate,po:body.po},kind)});
      case 'sent':return json({form:await markScrapSent(env.DB,body.id,kind)});
      case 'delete':return json(await deleteScrapForm(env.DB,body.id,revision,role,kind));
      default:return json({error:'Ação inválida.'},400);
     }
    }catch(e){if(e instanceof ScrapError)return json({error:e.message},e.status);throw e;}
   }
   if(path==='/api/dossies'){
    // DOSSIÊ WAREHOUSE: todos veem; Analista e Administrador abrem, cobram e encerram.
    if(!env.DB)return json({error:'Banco de dados não configurado.'},503);
    const canEdit=role==='admin'||role==='analyst';
    try{
     if(req.method==='GET'){
      const file=url.searchParams.get('file');
      if(file!==null){
       const found=await readDossieFile(env.DB,url.searchParams.get('dossie'),file);
       return new Response(found.bytes,{headers:{'Content-Type':found.type,'Content-Disposition':`inline; filename*=UTF-8''${encodeURIComponent(found.name)}`,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','X-Frame-Options':'SAMEORIGIN','Content-Security-Policy':"default-src 'none'; sandbox"}});
      }
      const lookup=url.searchParams.get('lookup');
      if(lookup!==null)return json(await bomLookup(env.DB,lookup.slice(0,1000)));
      const id=url.searchParams.get('id');
      if(id!==null){
       const found=/^[a-f0-9-]{36}$/i.test(id)?await getDossie(env.DB,id):null;
       return found?json({dossie:found,canEdit,canDelete:role==='admin',role}):json({error:'Dossiê não encontrado. Ele pode ter sido apagado; atualize a lista.',code:'DOSSIE_NOT_FOUND'},404);
      }
      return json({dossies:await listDossies(env.DB),canEdit,canDelete:role==='admin',role});
     }
     if(req.method!=='POST')return json({error:'Método não permitido.'},405);
     if(!canEdit)return json({error:'O perfil Consulta vê os dossiês. Use o acesso de Analista ou Administrador para abrir, cobrar e encerrar.'},403);
     if(!sameOrigin(req))return json({error:'Origem inválida.'},403);
     if(!req.headers.get('content-type')?.startsWith('application/json'))return json({error:'Formato inválido.'},415);
     let body:any;
     try{body=await bodyLimited(req);}catch(e){return json({error:e instanceof SyntaxError?'Formato inválido.':(e as Error).message},400);}
     if(!body||typeof body!=='object')return json({error:'Formato inválido.'},400);
     switch(body.action){
      case 'create':return json({dossies:await createDossies(env.DB,body.items,role)});
      case 'update':return json({dossie:await updateDossie(env.DB,body.id,body.revision,body.data,role)});
      case 'send':return json({dossie:await sendDossie(env.DB,body.id,body.revision,role)});
      case 'answer':return json({dossie:await answerDossie(env.DB,body.id,body.revision,{response:body.response,responseBy:body.responseBy,respondedAt:body.respondedAt},role)});
      case 'close':return json({dossie:await closeDossie(env.DB,body.id,body.revision,{outcome:body.outcome,outcomeNote:body.outcomeNote,returnDocument:body.returnDocument},role)});
      case 'reopen':return json({dossie:await reopenDossie(env.DB,body.id,body.revision,role)});
      case 'delete':return json(await deleteDossie(env.DB,body.id,body.revision,role));
      case 'file':return json({dossie:await addDossieFile(env.DB,{id:body.id,revision:body.revision,name:body.name,data:body.data},role)});
      case 'file-delete':return json({dossie:await deleteDossieFile(env.DB,{id:body.id,revision:body.revision,fileId:body.fileId},role)});
      default:return json({error:'Ação inválida.'},400);
     }
    }catch(e){if(e instanceof DossieError)return json({error:e.message},e.status);throw e;}
   }
   if(path==='/api/plan-boms'){
    // BOMs do plano (OEBOM): consulta para todos; cadastrar, mudar ônibus restantes e apagar só o administrador.
    if(!env.DB)return json({error:'Banco de dados não configurado.'},503);
    await (req.method==='GET'?ensureReadSchema:ensureSchema)(env.DB);
    if(req.method==='GET'){
     const id=url.searchParams.get('id');
     if(!id)return json({plans:await listPlans(env.DB),canEdit:isAdmin});
     if(!/^plano:[a-z0-9-]{1,120}$/.test(id))return json({error:'BOM do plano inválida.'},400);
     const found=await read(env.DB,id);
     return found?json(found):json({error:'BOM do plano não encontrada.',code:'DATASET_NOT_FOUND'},404);
    }
    if(!isAdmin)return json({error:'Somente o administrador pode cadastrar ou alterar BOMs do plano.'},403);
    if(!sameOrigin(req))return json({error:'Origem inválida.'},403);
    try{
     if(req.method==='DELETE')return json(await removeDataset(env.DB,url.searchParams.get('id')||'',url.searchParams.get('version')||''));
     if(req.method!=='POST')return json({error:'Método não permitido.'},405);
     if(!req.headers.get('content-type')?.startsWith('application/json'))return json({error:'Formato inválido.'},415);
     const body=await bodyLimited(req);
     if(body?.action==='units')return json(await updatePlanUnits(env.DB,String(body.id||''),body.units));
     if(body?.action==='save'){if(!String(body.data?.id||'').startsWith('plano:'))return json({error:'BOM do plano inválida.'},400);return json(await save(env.DB,body.data));}
     return json({error:'Ação inválida.'},400);
    }catch(e){
     if(e instanceof DatasetRemovalError)return json({error:e.message},e.status);
     if(e instanceof SyntaxError)return json({error:'Formato inválido.'},400);
     if(infrastructureFailure(e))throw e;
     return json({error:(e as Error).message},400);
    }
   }
   if(path==='/api/data-meta'){
    if(!env.DB)return json({error:'Banco de dados não configurado.'},503);
    if(req.method!=='POST')return json({error:'Método não permitido.'},405);
    if(!isAdmin)return json({error:'Somente o administrador pode renomear uma BOM.'},403);
    if(!sameOrigin(req))return json({error:'Origem inválida.'},403);
    if(!req.headers.get('content-type')?.startsWith('application/json'))return json({error:'Formato inválido.'},415);
    await ensureSchema(env.DB);
    try{const body=await bodyLimited(req);return json(await updateDatasetMeta(env.DB,String(body?.id||''),String(body?.version||''),body||{}));}
    catch(e){if(e instanceof DatasetRemovalError)return json({error:e.message},e.status);if(e instanceof SyntaxError)return json({error:'Formato inválido.'},400);throw e;}
   }
   if(path==='/api/op-status'){
    if(!env.DB)return json({error:'Banco de dados não configurado.'},503);
    const id=url.searchParams.get('id')||'';
    if(!/^consumo:.{1,190}$/.test(id))return json({error:'BOM inválida.'},400);
    await (req.method==='GET'?ensureReadSchema:ensureSchema)(env.DB);
    if(req.method==='GET'){
     const [revision,sap]=await Promise.all([opStatusRevision(env.DB,id),sapReadTimes(env.DB).catch(()=>({}))]);
     if(url.searchParams.has('revision')&&Number(url.searchParams.get('revision'))===revision)return json({unchanged:true,revision,canEdit:role==='admin',...sap});
     return json({...await withAuto(env.DB,id,await listOpStatuses(env.DB,id)),canEdit:role==='admin',...sap});
    }
    if(req.method!=='POST')return json({error:'Método não permitido.'},405);
    if(role!=='admin')return json({error:'Somente o administrador pode alterar o status das OPs.'},403);
    if(!sameOrigin(req))return json({error:'Origem inválida.'},403);
    if(!req.headers.get('content-type')?.startsWith('application/json'))return json({error:'Formato inválido.'},415);
    try{
     const payload=await bodyLimited(req);
     if(payload.id===id&&payload.auto!==undefined){
      const {recheck,...result}=await applyOpAuto(env.DB,id,payload.auto,{check:payload.check,readAt:payload.readAt,fileAt:payload.fileAt,rule:()=>reopenRule(env.DB!,id)});
      if(recheck.length)await askRecheck(env.DB,recheck);
      return json({...result,recheck:recheck.length,canEdit:true});
     }
     if(payload.id===id&&Array.isArray(payload.ops)&&isOpStatus(payload.status))return json({...await withAuto(env.DB,id,await updateOpStatuses(env.DB,id,payload.ops,payload.status)),canEdit:true});
     if(payload.id!==id||typeof payload.op!=='string'||!isOpStatus(payload.status))return json({error:'Status ou OP inválidos.'},400);
     return json({...await withAuto(env.DB,id,await updateOpStatus(env.DB,id,payload.op,payload.status)),canEdit:true});
    }catch(e){if(infrastructureFailure(e))throw e;return json({error:(e as Error).message},400);}
   }
   if(path==='/api/checks'){
    if(!env.DB)return json({error:'Banco de dados não configurado.'},503);
    const id=url.searchParams.get('id')||'';
    if(!/^consumo:.{1,190}$/.test(id))return json({error:'BOM inválida.'},400);
    await (req.method==='GET'?ensureReadSchema:ensureSchema)(env.DB);
    if(req.method==='GET'){
     // Viewers poll this endpoint frequently. Return only a revision when
     // nothing changed; the complete mark list is sent only after a change.
     const revision=Number(url.searchParams.get('revision'));
     if(url.searchParams.has('revision')&&Number.isSafeInteger(revision)&&revision>=0){
      const current=await manualChecksRevision(env.DB,id);
      if(revision===current)return json({unchanged:true,revision:current,role,canMark:role==='admin'});
     }
     return json({...await listManualChecks(env.DB,id),role,canMark:role==='admin'});
    }
    if(role!=='admin')return json({error:'Somente o administrador pode marcar itens como OK.'},403);
    if(!sameOrigin(req))return json({error:'Origem inválida.'},403);
    if(!req.headers.get('content-type')?.startsWith('application/json'))return json({error:'Formato inválido.'},415);
    try{
     const payload=await bodyLimited(req) as {id?:string;keys?:unknown;checked?:unknown;clear?:unknown};
     if(payload.id!==id)return json({error:'BOM inválida.'},400);
     // Limpar tudo: apaga as páginas da BOM numa transação (não precisa reenviar cada item).
     if(payload.clear===true){await clearManualChecks(env.DB,id);return json({...await manualChecksStatus(env.DB,id),cleared:true,role,canMark:true});}
     if(!Array.isArray(payload.keys)||payload.keys.some(key=>typeof key!=='string'))return json({error:'Informe as marcações em formato válido.'},400);
     const result=await updateManualChecks(env.DB,id,payload.keys as string[],payload.checked!==false,'admin');
     return json({...result,role,canMark:true});
    }catch(e){if(infrastructureFailure(e))throw e;return json({error:(e as Error).message||'Não foi possível salvar as marcações.'},400);}
   }
   if(path==='/api/automatic'){
    if(req.method!=='GET')return json({error:'Método não permitido.'},405);
    if(!env.DB)return json({error:'Banco de dados não configurado.'},503);
    const id=url.searchParams.get('id')||'';
    if(!/^consumo:.{1,190}$/.test(id)&&!stockModule(id)&&id!=='scrap')return json({error:'Módulo inválido.'},400);
    // A snapshot sent by the SAP connector wins only while it is fresh. An old
    // one (e.g. copied with the database to a new account, or a connector that
    // stopped sending) must not hide the robot's newer data in the Google sheet.
    // Saldo marcado como recebido (robô ou Enviar MB52 nova) vale até chegar outro.
    const fresh=(at:unknown)=>{const time=Date.parse(String(at||''));return Number.isFinite(time)&&Date.now()-time<SNAPSHOT_FRESH_MS;};
    let stale:{snapshot:any;kind:'stock'|'mb51'}|null=null;
    if(stockModule(id)){const snapshot=await read(env.DB,id);if(snapshot?.stockOrigin==='sap-agent'){if(snapshot.readAt)snapshot.updatedAt=snapshot.readAt;if(snapshot.received||fresh(snapshot.updatedAt))return Response.json({dataset:snapshot},{headers:{'Cache-Control':'no-store','X-Source-Format':'portal-stock','X-Source-Read-At':snapshot.updatedAt||''}});stale={snapshot,kind:'stock'};}}
    // MB51 do conector SAP mesmo antiga: o BOM × OP soma todas as fontes, e um
    // lançamento nunca muda, então a leitura do robô sempre entra na união.
    // A enviada pelo ADM vai como está guardada, compactada: quem abre é o navegador.
    if(id.startsWith('consumo:')&&url.searchParams.get('source')==='arquivo'){
     const file=await read(env.DB,MB51_FILE_ID) as (Awaited<ReturnType<typeof read>>&{readAt?:string})|null;
     return Response.json({parts:(file?.rows||[]).map(row=>row.data),version:file?.version||'new'},{headers:{'Cache-Control':'no-store','X-Source-Format':FILE_FORMAT,'X-Source-Read-At':file?.readAt||''}});
    }
    if(id.startsWith('consumo:')&&id!=='consumo:ana-migos'&&url.searchParams.get('source')==='sap'){
     const snapshot=await read(env.DB,SAP_MB51_ID);
     if(!snapshot)return json({error:'O conector SAP ainda não enviou a MB51.'},404);
     return Response.json({rows:snapshot.rows,orders:snapshot.ops},{headers:{'Cache-Control':'no-store','X-Source-Format':'portal-mb51','X-Source-Read-At':snapshot.updatedAt||''}});
    }
    if(id.startsWith('consumo:')&&id!=='consumo:ana-migos'&&url.searchParams.get('source')!=='google'){
     const snapshot=await read(env.DB,SAP_MB51_ID);
     if(snapshot){if(fresh(snapshot.updatedAt))return Response.json({rows:snapshot.rows,orders:snapshot.ops},{headers:{'Cache-Control':'no-store','X-Source-Format':'portal-mb51','X-Source-Read-At':snapshot.updatedAt||''}});stale={snapshot,kind:'mb51'};}
    }
    const fallback=()=>stale?.kind==='stock'?Response.json({dataset:stale.snapshot},{headers:{'Cache-Control':'no-store','X-Source-Format':'portal-stock','X-Source-Read-At':stale.snapshot.updatedAt||''}})
     :stale?Response.json({rows:stale.snapshot.rows,orders:stale.snapshot.ops},{headers:{'Cache-Control':'no-store','X-Source-Format':'portal-mb51','X-Source-Read-At':stale.snapshot.updatedAt||''}}):null;
    try{const google=await automaticSource(id,env);if(google.ok||!stale)return google;await google.body?.cancel();return fallback()!;}
    catch{return fallback()||json({error:'Falha na leitura Google. Confira a conexão e tente novamente.'},502);}
   }
   if(path==='/api/etiquetas-postos'){
    if(req.method!=='GET')return json({error:'Método não permitido.'},405);
    // Service binding na mesma conta; sem ele, o endereço público do site de etiquetas.
    const target='https://etiquetas.ribero731.workers.dev/api/postos';
    try{
     const response=bindings.ETIQUETAS?await bindings.ETIQUETAS.fetch(target):await fetch(target,{signal:AbortSignal.timeout(20000)});
     if(!response.ok){await response.body?.cancel();return json({error:`O site de etiquetas respondeu HTTP ${response.status}.`},502);}
     const body=await response.json() as any;
     const listas=(Array.isArray(body?.listas)?body.listas:[]).map((l:any)=>({projeto:String(l?.projeto||''),importadoEm:String(l?.importadoEm||''),
      itens:(Array.isArray(l?.itens)?l.itens:[]).map((i:any)=>({posto:i?.posto??'',codigo:i?.codigo??'',partNumber:i?.partNumber??'',endereco:i?.endereco??'',qtde:i?.qtde??'',unidade:i?.unidade??''}))}));
     return json({listas});
    }catch(e){return json({error:'Não foi possível falar com o site de etiquetas. '+((e as Error).message||'')},502);}
   }
   if(path==='/api/posto-sheet'){
    if(req.method!=='GET')return json({error:'Método não permitido.'},405);
    return await automaticPostoSheet(env);
   }
   if(path==='/api/coois'){
    if(req.method!=='GET')return json({error:'Método não permitido.'},405);
    if(!env.DB)return json({error:'Banco de dados não configurado.'},503);
    const id=url.searchParams.get('id')||'';
    if(!/^consumo:.{1,190}$/.test(id))return json({error:'Módulo inválido.'},400);
    try{return await automaticCoois(env);}catch(e){return json({error:(e as Error).message||'Falha na leitura da COOIS.'},502);}
   }
   if(path==='/api/ana-source'){
    if(req.method!=='GET')return json({error:'Método não permitido.'},405);
    if(!env.DB)return json({error:'Banco de dados não configurado.'},503);
    const sheet=(url.searchParams.get('sheet')||'').toUpperCase();
    if(!['KOB1','ZPP009','MM60','COOIS'].includes(sheet))return json({error:'Fonte Ana inválida.'},400);
    try{return await automaticAnaSource(sheet,env);}catch(e){return json({error:(e as Error).message||'Falha na leitura da fonte da Ana.'},502);}
   }
   if(path.startsWith('/api/'))return json({error:'Rota não encontrada.'},404);
   const response=await env.ASSETS.fetch(req),headers=new Headers(response.headers);
   // Arquivo de /assets/ que não existe mais (página aberta durante uma publicação):
   // 404 sem cache, em vez da página inteira guardada como se fosse o CSS/JS por um ano.
   if(path.startsWith('/assets/')&&(response.status===404||headers.get('content-type')?.includes('text/html'))){
    await response.body?.cancel();
    return new Response('Arquivo de uma versão anterior do site. Recarregue a página.',{status:404,headers:{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'}});
   }
   headers.set('Cache-Control',path.startsWith('/assets/')?'private, max-age=31536000, immutable':'no-store');
   const page=new Response(response.body,{status:response.status,headers});
   // A página já sai no tema escolhido (cookie do sol/lua): nada de piscar claro/escuro ao abrir.
   const theme=requestTheme(req);
   if(theme&&headers.get('content-type')?.includes('text/html')&&typeof HTMLRewriter!=='undefined')
    return new HTMLRewriter().on('html',{element(element){element.setAttribute('data-theme',theme);}}).transform(page);
   return page;
  }catch(error){
   // Quem navega (formulário de entrada, páginas) vê uma página; a tela do portal recebe JSON.
   const navigation=!path.startsWith('/api/')&&(req.method==='POST'||(req.headers.get('accept')||'').includes('text/html'));
   return navigation?serverFailurePage(error,path,requestLang(req),requestTheme(req)):serverFailure(error,path);
  }
}





