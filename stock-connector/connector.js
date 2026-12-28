(function(){
 // Windows JScript COM dispatch supports indexed property setters.
 var PORTAL="https://controlofproduction.ribero731.workers.dev",fs,shell,appDir,dataDir,token="",timer=null,job=null,polling=false,pauseUntil=0;
 var allowed={"7000":true,"7001":true,"2000":true,"1500":true,"MB51":true,"SAP":true,"MIGO":true,"EMAIL":true,"CO11N":true,"INBOX":true,"ESTORNO":true};
 function el(id){return document.getElementById(id);}
 function status(message){el("status").innerText=String(message);}
 function quote(value){return '"'+String(value).replace(/"/g,'')+'"';}
 function write(path,text){var f=fs.CreateTextFile(path,true,true);f.Write(text);f.Close();}
 function read(path){var f=fs.OpenTextFile(path,1,false,-1),text=f.ReadAll();f.Close();return text;}
 function remove(path){try{if(fs.FileExists(path))fs.DeleteFile(path,true);}catch(ignore){}}
 // Conexao com o site guardada criptografada pelo Windows (DPAPI, so este usuario).
 // O token passa por variavel de ambiente, nunca pela linha de comando.
 function tokenFile(){return dataDir+"\\site-token.dat";}
 function powershell(script,vars){
  var env=shell.Environment("PROCESS"),key,out="";
  for(key in vars)if(Object.prototype.hasOwnProperty.call(vars,key))env(key)=vars[key];
  try{var exec=shell.Exec('powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -Command "'+script+'"');out=exec.StdOut.ReadAll();}
  finally{for(key in vars)if(Object.prototype.hasOwnProperty.call(vars,key))try{env.Remove(key);}catch(ignore){}}
  return String(out).replace(/\s+$/,"");
 }
 function saveToken(value){try{powershell("Add-Type -AssemblyName System.Security;$b=[Text.Encoding]::ASCII.GetBytes($env:WBYD_T);[IO.File]::WriteAllBytes($env:WBYD_F,[Security.Cryptography.ProtectedData]::Protect($b,$null,'CurrentUser'))",{WBYD_T:value,WBYD_F:tokenFile()});}catch(ignore){}}
 function loadToken(){
  if(!fs.FileExists(tokenFile()))return "";
  try{var value=powershell("Add-Type -AssemblyName System.Security;[Text.Encoding]::ASCII.GetString([Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($env:WBYD_F),$null,'CurrentUser'))",{WBYD_F:tokenFile()});return /^[a-f0-9]{64}$/.test(value)?value:"";}catch(ignore){return "";}
 }
 function cscriptHost(){
  var root=shell.ExpandEnvironmentStrings("%SystemRoot%"),host=root+"\\System32\\cscript.exe";
  if(el("host").value==="32"&&fs.FileExists(root+"\\SysWOW64\\cscript.exe"))host=root+"\\SysWOW64\\cscript.exe";
  if(el("host").value==="64"&&fs.FileExists(root+"\\Sysnative\\cscript.exe"))host=root+"\\Sysnative\\cscript.exe";
  return host;
 }
 // Login automatico: abre o SAP e entra com o login salvo em Configurar-Automatico.cmd.
 // Sem login salvo, segue como antes (usa a sessao que estiver aberta).
 function autoLogin(){
  if(!fs.FileExists(dataDir+"\\sap-login.xml")||!fs.FileExists(appDir+"\\sap-login.vbs"))return "";
  status("Conferindo a sessao SAP (abre e faz login se precisar)...");
  var code=shell.Run(quote(cscriptHost())+" //nologo "+quote(appDir+"\\sap-login.vbs"),0,true);
  if(code===0||code===2)return "";
  var message="O login automatico do SAP falhou.";
  try{var lines=read(dataDir+"\\sap-login.log").split(/\r?\n/),i;for(i=lines.length-1;i>=0;i--)if(lines[i]){message=lines[i].split(" | ").slice(2).join(" | ")||message;break;}}catch(ignore){}
  return message;
 }
 function post(path,data,credential){
  if(path.indexOf("/api/stock-updater/agent/")!==0)throw new Error("Pedido nao permitido.");
  var http=new ActiveXObject("WinHttp.WinHttpRequest.5.1");http.SetTimeouts(10000,10000,20000,60000);
  http.Open("POST",PORTAL+path,false);http.Option(6)=false;http.SetRequestHeader("Content-Type","application/json; charset=utf-8");
  if(credential)http.SetRequestHeader("Authorization","Bearer "+credential);http.Send(JSON.stringify(data||{}));
  var result;try{result=JSON.parse(http.ResponseText);}catch(ignore){throw new Error("O site nao retornou uma resposta valida. Confira a conexao de rede.");}
  if(http.Status<200||http.Status>=300){var e=new Error(result.error||"Nao foi possivel falar com o site.");e.httpStatus=http.Status;throw e;}return result;
 }
 function connect(){
  var code=el("code").value.replace(/^\s+|\s+$/g,"");if(!/^[a-f0-9]{64}$/.test(code)){status("Cole o codigo completo gerado em Atualizar saldos no site.");return;}
  el("connect").disabled=true;
  try{var result=post("/api/stock-updater/agent/pair",{code:code,protocol:2});if(!/^[a-f0-9]{64}$/.test(result.token))throw new Error("Resposta de conexao incompleta.");token=result.token;saveToken(token);el("code").value="";el("setup").className="hidden";status("Windows conectado. Controle as consultas pela aba Atualizar saldos do site.");if(timer)clearInterval(timer);timer=setInterval(poll,10000);poll();}
  catch(e){status(e.message);}finally{el("connect").disabled=false;}
 }
 function disconnected(message){token="";remove(tokenFile());if(timer)clearInterval(timer);timer=null;el("setup").className="";status(message);}
 // auto-login: este Windows tem o login do SAP salvo, entao a fila pode continuar depois de uma queda.
 function features(){var list=["migo-sim","migo-post","email","email-files","co11n","inbox","estorno"];if(fs.FileExists(dataDir+"\\sap-login.xml"))list.push("auto-login");return list;}
 // O aviso "connection to partner broken" segura o SAP e o robo ate alguem clicar em OK.
 // Quando a tela para de andar, sap-queda.ps1 procura esse aviso, e so ele, e fecha.
 function closeDropNotice(){
  if(!fs.FileExists(appDir+"\\sap-queda.ps1"))return;
  try{shell.Run(quote(shell.ExpandEnvironmentStrings("%SystemRoot%")+"\\System32\\WindowsPowerShell\\v1.0\\powershell.exe")+" -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "+quote(appDir+"\\sap-queda.ps1"),0,false);}catch(ignore){}
 }
 function dropped(list){for(var i=0;i<list.length;i++)if(list[i]&&list[i].lost===true)return true;return false;}
 function poll(){
  if(!token||polling||job||new Date().getTime()<pauseUntil)return;polling=true;
  try{var result=post("/api/stock-updater/agent/poll",{features:features()},token);if(result.job)run(result.job);else if(result.openPortal===true)openPortal();}
  catch(e){if(e.httpStatus===401)disconnected(e.message);else status("Nao foi possivel consultar os pedidos. Nova tentativa em instantes. "+e.message);}
  finally{polling=false;}
 }
 // Os e-mails do BOM x OP sao montados pelo portal aberto como ADM. Sem nenhuma aba, abre uma no navegador padrao.
 function openPortal(){
  try{shell.Run(PORTAL+"/?modulo=atualizar-saldos",1,false);status("Abri o portal no navegador para montar os e-mails do BOM x OP. Se ele pedir, entre com a senha de ADM.");}
  catch(e){status("Abra o portal no navegador, como ADM, para montar os e-mails do BOM x OP.");}
 }
 function run(request){
  if(!request||!/^[a-f0-9-]{36}$/.test(request.id)||!Object.prototype.hasOwnProperty.call(allowed,request.depot)||request.plant!=="BR02"){status("O site enviou um pedido de consulta invalido.");return;}
  var mb51=request.depot==="MB51",checkSAP=request.depot==="SAP",migo=request.depot==="MIGO",email=request.depot==="EMAIL",co11n=request.depot==="CO11N",inbox=request.depot==="INBOX",estorno=request.depot==="ESTORNO";
  // CO11N: uma OP por pedido; so grava quando o site pede post:true.
  if(co11n&&(!request.co11n||!/^\d{8,16}$/.test(request.co11n.op))){fail(request.id,"A OP da CO11N e invalida.");return;}
  // MIGO: so registra quando o site pede post:true; sem isso, vai ate o Verificar.
  if(migo){
   if(Object.prototype.toString.call(request.migo)!=="[object Array]"||!request.migo.length||request.migo.length>100){fail(request.id,"A lista de OPs da MIGO esta vazia ou invalida.");return;}
   for(var m=0;m<request.migo.length;m++){var o=request.migo[m];if(!o||!/^\d{8,16}$/.test(o.op)||!/^\d{4}$/.test(o.depot)){fail(request.id,"A lista da MIGO contem uma OP ou deposito invalido.");return;}}
  }
  // Caixa de entrada: so le. O site manda os codigos dos materiais e quantos dias olhar.
  if(inbox){var inboxError=checkInbox(request.inbox);if(inboxError){fail(request.id,inboxError);return;}}
  // Estorno 262: so grava quando o site pede post:true; sem isso, vai ate o Verificar.
  if(estorno){var reverseError=checkReversal(request.estorno);if(reverseError){fail(request.id,reverseError);return;}}
  // E-mail: sai pelo Outlook deste usuario. O site manda destinatarios, assunto e corpo prontos.
  if(email){var mailError=checkEmail(request.email);if(mailError){fail(request.id,mailError);return;}}
  var variant=el(mb51?"variant51":"variant").value.replace(/^\s+|\s+$/g,"");
  if(!checkSAP&&!migo&&!email&&!co11n&&!inbox&&!estorno&&!/^[A-Za-z0-9_\/ -]{0,40}$/.test(variant)){fail(request.id,"Confira a variante do relatorio SAP.");return;}
  if(mb51){
   if(Object.prototype.toString.call(request.orders)!=="[object Array]"||!request.orders.length||request.orders.length>2500){fail(request.id,"A lista de OPs do BOM x OP esta vazia ou invalida.");return;}
   for(var i=0;i<request.orders.length;i++)if(!/^\d{8,16}$/.test(request.orders[i])){fail(request.id,"A lista do BOM x OP contem uma OP invalida.");return;}
  }
  var loginError=email||inbox?"":autoLogin();if(loginError){fail(request.id,loginError);return;}
  var input=dataDir+"\\"+request.id+".req",output=input+".result",progress=input+".status",cancel=input+".cancel";
  var params={action:"mb52",depot:request.depot,plant:"BR02",variant:variant,output:output,status:progress,cancel:cancel,exportDir:dataDir+"\\exportacoes",diagnostic:dataDir+"\\diagnostico-sap.txt"},lines=[],key;
  if(checkSAP)params.action="check";
  if(migo){params.action=request.post===true?"migo-post":"migo-sim";params.ordersFile=input+".orders";params.journal=dataDir+"\\migo-registros.log";}
  if(co11n){params.action=request.post===true?"co11n-post":"co11n-sim";params.op=request.co11n.op;params.journal=dataDir+"\\migo-registros.log";}
  if(inbox){params.action="inbox";params.days=String(request.inbox.days);params.ordersFile=input+".orders";}
  if(estorno){params.action=request.post===true?"estorno-post":"estorno-sim";params.ordersFile=input+".orders";params.journal=dataDir+"\\migo-registros.log";}
  if(email){params.action="email";params.bodyFile=input+".html";params.subject=request.email.subject;params.to=(request.email.to||[]).join(";");params.cc=(request.email.cc||[]).join(";");params.self=request.email.self===true?"1":"0";params.filesFile=input+".anexos.txt";params.filesDir=input+".anexos";}
  if(mb51){params.action="mb51";params.ordersFile=input+".orders";params.exe=appDir+"\\Apoio-SAP.exe";}
  for(key in params)if(Object.prototype.hasOwnProperty.call(params,key))lines.push(key+"="+String(params[key]).replace(/%/g,"%25").replace(/\r/g,"%0D").replace(/\n/g,"%0A"));
  try{
   var extra=[];
   if(email){
    write(params.bodyFile,request.email.html);var files=request.email.files||[],index=[];extra.push(params.filesFile);
    for(var a=0;a<files.length;a++){var part=input+".anexo"+a;extra.push(part);write(part,files[a].data);index.push(part+"|"+files[a].name+"|"+(files[a].cid||""));}
    write(params.filesFile,index.join("\r\n"));
   }
   if(mb51)write(params.ordersFile,request.orders.join("\r\n"));
   if(migo){var list=[];for(var k=0;k<request.migo.length;k++)list.push(request.migo[k].op+";"+request.migo[k].depot+(request.migo[k].skip?";"+request.migo[k].skip.join(","):""));write(params.ordersFile,list.join("\r\n"));}
   if(inbox)write(params.ordersFile,request.inbox.materials.join("\r\n"));
   if(estorno){var back=[];for(var b=0;b<request.estorno.length;b++){var e=request.estorno[b];back.push([e.n,e.mode,e.op,e.material,e.quantity,e.depot,e.document,e.year].join(";"));}write(params.ordersFile,back.join("\r\n"));}
   write(input,lines.join("\r\n"));var host=cscriptHost();
   var process=shell.Exec(quote(host)+" //nologo "+quote(appDir+"\\worker.vbs")+" "+quote(input));
   job={id:request.id,depot:request.depot,input:input,output:output,progress:progress,cancel:cancel,process:process,started:Date.now(),lastSent:0,timedOut:false,orders:request.orders,migo:request.migo,post:request.post===true,ordersFile:params.ordersFile||params.bodyFile,extra:extra,extraDir:params.filesDir,decimal:el("decimal51").value};
   status(jobLabel()+"...");job.timer=setInterval(check,1000);
  }catch(e){remove(input);if(params.ordersFile)remove(params.ordersFile);if(params.bodyFile)remove(params.bodyFile);removeExtra(extra,params.filesDir);job=null;fail(request.id,"O Windows nao iniciou a consulta. "+e.message);}
 }
 var MATERIAL=/^[A-Z0-9][A-Z0-9 .\/_-]{2,39}$/;
 function checkInbox(data){
  var isList=data&&Object.prototype.toString.call(data.materials)==="[object Array]",i;
  if(!isList||!data.materials.length||data.materials.length>400||typeof data.days!=="number"||!(data.days>=1&&data.days<=366)||data.days!==Math.floor(data.days))return "O pedido de leitura do Outlook veio incompleto do site.";
  for(i=0;i<data.materials.length;i++)if(typeof data.materials[i]!=="string"||!MATERIAL.test(data.materials[i]))return "Ha um codigo de material invalido no pedido.";
  return "";
 }
 function checkReversal(list){
  var i,e;
  if(Object.prototype.toString.call(list)!=="[object Array]"||!list.length||list.length>400)return "A lista de estornos esta vazia ou invalida.";
  for(i=0;i<list.length;i++){
   e=list[i];
   if(!e||typeof e.n!=="number"||(e.mode!=="D"&&e.mode!=="Q")||!/^\d{8,16}$/.test(e.op)||!MATERIAL.test(e.material)||!/^\d{4}$/.test(e.depot)||typeof e.quantity!=="number"||!(e.quantity>0&&e.quantity<1e9)||!/^\d+(\.\d{1,6})?$/.test(String(e.quantity)))return "Ha uma linha de estorno invalida.";
   if(e.mode==="D"?!/^\d{10}$/.test(e.document)||!/^\d{4}$/.test(e.year):e.document!==""||e.year!=="")return "Ha um documento invalido no estorno.";
  }
  return "";
 }
 function checkEmail(mail){
  var address=/^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,24}$/,list,i;
  if(!mail||typeof mail.subject!=="string"||!mail.subject||mail.subject.length>200||typeof mail.html!=="string"||!mail.html||mail.html.length>2000000)return "O e-mail veio incompleto do site.";
  list=(mail.to||[]).concat(mail.cc||[]);
  if(mail.self===true?list.length:!(mail.to||[]).length||list.length>20)return "A lista de destinatarios do e-mail e invalida.";
  for(i=0;i<list.length;i++)if(!address.test(list[i]))return "Destinatario invalido no e-mail.";
  // Anexos: so os graficos PNG e a planilha que o portal gera.
  list=mail.files||[];
  if(Object.prototype.toString.call(list)!=="[object Array]"||list.length>6)return "Os anexos do e-mail sao invalidos.";
  for(i=0;i<list.length;i++)if(!list[i]||typeof list[i].name!=="string"||list[i].name.length>160||/[\\\/:*?"<>|\u0000-\u001f]/.test(list[i].name)||!/\.(png|xlsx)$/i.test(list[i].name)||typeof list[i].data!=="string"||!/^[A-Za-z0-9+\/]+={0,2}$/.test(list[i].data)||list[i].cid&&!/^[A-Za-z0-9@._-]{1,80}$/.test(list[i].cid))return "Um anexo do e-mail e invalido.";
  return "";
 }
 function jobLabel(){return job.depot==="INBOX"?"Procurando os materiais nos e-mails do Outlook":job.depot==="ESTORNO"?(job.post?"Estornando na MIGO":"Simulando o estorno na MIGO (sem registrar)"):job.depot==="CO11N"?(job.post?"Apontando a OP na CO11N":"Conferindo a OP na CO11N (sem gravar)"):job.depot==="EMAIL"?"Enviando o e-mail do BOM x OP pelo Outlook":job.depot==="MIGO"?(job.post?"Consumindo na MIGO":"Simulando a MIGO (sem registrar)"):job.depot==="SAP"?"Testando a sessao SAP":job.depot==="MB51"?"Consultando MB51 das OPs do BOM x OP":"Consultando MB52 do deposito "+job.depot;}
 // started: o robo da MIGO chegou a rodar em modo de registro e nao disse como terminou.
 function fail(id,message,started){try{post("/api/stock-updater/agent/fail",{id:id,error:message,started:!!started},token);}catch(ignore){}status(message);}
 function cleanup(){if(!job)return;clearInterval(job.timer);remove(job.input);remove(job.output);remove(job.progress);remove(job.cancel);if(job.ordersFile)remove(job.ordersFile);removeExtra(job.extra,job.extraDir);job=null;}
 function removeExtra(files,folder){for(var i=0;files&&i<files.length;i++)remove(files[i]);try{if(folder&&fs.FolderExists(folder))fs.DeleteFolder(folder,true);}catch(ignore){}}
 function complete(id,rows,attempt){
  if(!job||job.id!==id)return;
  try{var result=post("/api/stock-updater/agent/complete",{id:id,rows:rows},token);if(!result.ok)throw new Error("O site nao confirmou a gravacao.");status(job.depot==="SAP"?"Sessao SAP disponivel.":job.depot==="EMAIL"?"E-mail do BOM x OP enviado.":job.depot==="CO11N"?"CO11N concluida. Veja o resultado no site.":job.depot==="INBOX"||job.depot==="ESTORNO"?"Consumo extra: resultado enviado ao site.":job.depot+": "+result.rows+" linhas atualizadas no site."+(job.saved||""));cleanup();}
  catch(e){if(attempt<2&&(!e.httpStatus||e.httpStatus>=500||e.httpStatus===409)){status("Conferindo a confirmacao do site...");setTimeout(function(){complete(id,rows,attempt+1);},5000);return;}fail(id,"Nao foi possivel concluir o envio. "+e.message,job&&job.post);cleanup();}
 }
 function check(){
  if(!job)return;
  try{
   var limit=job.depot==="MIGO"||job.depot==="ESTORNO"?60:job.depot==="EMAIL"?5:job.depot==="CO11N"?10:20;
   if(!job.timedOut&&Date.now()-job.started>limit*60000){job.timedOut=true;write(job.cancel,"cancel");fail(job.id,job.depot==="EMAIL"?"O Outlook nao respondeu em 5 minutos. Veja se ele abriu uma janela pedindo permissao.":"A consulta demorou mais de "+limit+" minutos. Confira a janela do SAP.",job.post);if(job.depot==="EMAIL")try{job.process.Terminate();}catch(ignore){}}
   if(job.process.Status!==0){
    clearInterval(job.timer);if(job.timedOut){cleanup();return;}
    if(!fs.FileExists(job.output))throw new Error("O Windows nao retornou o resultado da MB52. Confira se o Windows Script Host esta liberado.");
    var result=JSON.parse(read(job.output));if(!result.ok){job.post=false;throw new Error(result.error||"A consulta SAP nao foi concluida.");}
    if(job.depot==="SAP"){complete(job.id,[],0);return;}
    if(job.depot==="EMAIL"){complete(job.id,[{note:String(result.note||"")}],0);return;}
    if(job.depot==="CO11N"){if(result.format!=="co11n"||Object.prototype.toString.call(result.ops)!=="[object Array]")throw new Error("O robo nao devolveu o resultado da CO11N.");complete(job.id,result.ops,0);return;}
    if(job.depot==="INBOX"){if(result.format!=="inbox"||Object.prototype.toString.call(result.materials)!=="[object Array]")throw new Error("O robo nao devolveu a leitura do Outlook.");complete(job.id,[{scanned:result.scanned,unread:result.unread,partial:result.partial===true,materials:result.materials}],0);return;}
    if(job.depot==="ESTORNO"){if(result.format!=="estorno"||Object.prototype.toString.call(result.rows)!=="[object Array]")throw new Error("O robo nao devolveu o resultado do estorno.");if(dropped(result.rows))pauseUntil=new Date().getTime()+30000;complete(job.id,result.rows,0);return;}
    if(job.depot==="MIGO"){if(result.format!=="migo"||Object.prototype.toString.call(result.ops)!=="[object Array]")throw new Error("O robo nao devolveu a simulacao da MIGO.");if(dropped(result.ops))pauseUntil=new Date().getTime()+30000;status("Enviando o resultado da MIGO de "+result.ops.length+" OPs ao site...");complete(job.id,result.ops,0);return;}
    if(result.source!==job.depot||(result.format!=="sap-workbook"&&result.format!=="sap-text"))throw new Error("O SAP retornou um relatorio diferente do solicitado.");
    var raw=result.format==="sap-text"?window.T800Core.sapText(result.text):result.rows;
    var rows=job.depot==="MB51"?window.T800Core.mb51Export(raw,job.orders,"BR02",job.decimal):window.T800Core.stockExport(raw,job.depot,"BR02");
    if(rows.length<2)throw new Error("O relatorio SAP nao trouxe linhas. A leitura anterior permanece disponivel.");
    job.saved=saveCopy(job.depot,result.exportFile);
    status("Validando e enviando "+(rows.length-1)+" linhas ao site...");complete(job.id,rows,0);return;
   }
   if(!job.timedOut&&Date.now()-job.lastSent>20000){
    var message=jobLabel()+"...",now=new Date().getTime();
    try{if(fs.FileExists(job.progress)){var info=JSON.parse(read(job.progress));message=info.message||message;status(message);}}catch(partialStatus){}
    if(job.depot!=="EMAIL"&&job.depot!=="INBOX"&&message===job.lastMessage&&now-(job.watched||0)>35000){job.watched=now;closeDropNotice();}
    job.lastMessage=message;
    try{post("/api/stock-updater/agent/progress",{id:job.id,message:message},token);}catch(e){
     if(e.httpStatus===401||e.httpStatus===409){job.timedOut=true;write(job.cancel,"cancel");status(e.message);if(e.httpStatus===401)disconnected(e.message);}
    }
    job.lastSent=Date.now();
   }
  }catch(e){if(job){fail(job.id,e.message,job.post);write(job.cancel,"cancel");cleanup();}else status(e.message);}
 }
 // Ultima leitura de cada relatorio na pasta Downloads deste usuario, no Excel que o SAP gerou.
 // So troca os arquivos WBYD_ que o proprio robo cria. Falha aqui nunca para a consulta.
 function saveCopy(source,file){
  var part="";
  try{
   var folder=shell.ExpandEnvironmentStrings("%USERPROFILE%")+"\\Downloads",exports=(dataDir+"\\exportacoes\\").toLowerCase(),original;
   file=String(file||"");
   if(file.toLowerCase().indexOf(exports)!==0||file.indexOf("..")>=0)return "";
   // A MB52 vira .xls para a leitura; a copia prefere o .xlsx original, quando ele existe.
   original=file.replace(/\.xls$/i,".xlsx");if(fs.FileExists(original))file=original;
   if(!fs.FileExists(file))return "";
   if(!fs.FolderExists(folder))return " Nao achei a pasta Downloads; use Abrir exportacoes.";
   var name="WBYD_"+(source==="MB51"?"MB51":"MB52_"+source),extension="."+fs.GetExtensionName(file).toLowerCase(),target=folder+"\\"+name+extension;
   // Copia inteira primeiro e troca depois: quem abrir Downloads nunca pega um arquivo pela metade.
   part=folder+"\\"+name+".parcial";fs.CopyFile(file,part,true);
   try{if(fs.FileExists(target))fs.DeleteFile(target,true);}
   catch(inUse){var now=new Date();target=folder+"\\"+name+"_"+("0"+now.getHours()).slice(-2)+"h"+("0"+now.getMinutes()).slice(-2)+extension;if(fs.FileExists(target))fs.DeleteFile(target,true);}
   fs.MoveFile(part,target);
   return " Copia em Downloads: "+fs.GetFileName(target)+".";
  }catch(e){if(part)remove(part);return " A copia em Downloads nao foi salva: "+e.message;}
 }
 function openPortal(){shell.Run(quote(PORTAL+"/?modulo=atualizar-saldos"),1,false);}
 function openExports(){shell.Run(quote(dataDir+"\\exportacoes"),1,false);}
 try{
  fs=new ActiveXObject("Scripting.FileSystemObject");shell=new ActiveXObject("WScript.Shell");
  var path=decodeURIComponent(location.pathname);if(/^\/[A-Za-z]:/.test(path))path=path.slice(1);appDir=fs.GetParentFolderName(path.replace(/\//g,"\\"));
  dataDir=shell.ExpandEnvironmentStrings("%LOCALAPPDATA%")+"\\WBYD-Atualizar-Saldos";if(!fs.FolderExists(dataDir))fs.CreateFolder(dataDir);if(!fs.FolderExists(dataDir+"\\exportacoes"))fs.CreateFolder(dataDir+"\\exportacoes");
  window.resizeTo(590,720);
 }catch(e){status("Abra Conectar.cmd no Windows depois de extrair todos os arquivos. "+e.message);el("connect").disabled=true;}
 // Conexao salva neste usuario do Windows: retoma sozinho, sem pedir codigo.
 function resume(){
  var saved=loadToken();if(!saved)return;
  token=saved;el("setup").className="hidden";status("Conexao salva retomada. Aguardando os pedidos do site (o automatico roda pelo intervalo escolhido no site).");
  if(timer)clearInterval(timer);timer=setInterval(poll,10000);poll();
 }
 try{if(fs&&dataDir)resume();}catch(e){status(e.message);}
 window.onbeforeunload=function(){if(job){try{write(job.cancel,"cancel");fail(job.id,"A janela do conector foi fechada durante a consulta.",job.post);}catch(ignore){}}token="";};
 window.Connector={connect:connect,openPortal:openPortal,openExports:openExports};
}());
