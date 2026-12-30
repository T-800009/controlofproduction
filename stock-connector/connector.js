(function(){
 // Windows JScript COM dispatch supports indexed property setters.
 var PORTAL="https://controlofproduction.ribero731.workers.dev",fs,shell,appDir,dataDir,token="",timer=null,job=null,polling=false,pauseUntil=0,login=null,LOGIN_LIMIT=240000,LOGIN_PAUSE=600000,loginFailed=null;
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
 // Modo normal: quem abre o SAP e o usuario. O robo procura a sessao dele e espera ate 3 minutos.
 // So abre e entra sozinho com a opcao marcada na janela e o login salvo em Configurar-Automatico.cmd.
 // Roda por fora: a janela do robo continua respondendo e mostra em que etapa o SAP esta.
 function loginFile(name){try{var path=dataDir+"\\sap-login."+name;return fs.FileExists(path)?read(path).replace(/^\s+|\s+$/g,""):"";}catch(ignore){return "";}}
 function autoOpen(){return fs.FileExists(dataDir+"\\abrir-sap.txt")&&fs.FileExists(dataDir+"\\sap-login.xml");}
 function autoLogin(id,next){
  if(!fs.FileExists(appDir+"\\sap-login.vbs")){next("");return;}
  var open=autoOpen();
  remove(dataDir+"\\sap-login.result");remove(dataDir+"\\sap-login.status");
  status(open?"Conferindo a sessao SAP (abre e faz login se precisar)...":"Procurando o SAP que voce abriu...");
  // Falhou ha pouco: por 10 minutos so confere se voce ja entrou no SAP, sem abrir outra tela de login.
  var process,now=new Date().getTime(),look=open&&!!loginFailed&&now-loginFailed.at<LOGIN_PAUSE;
  try{process=shell.Exec(quote(cscriptHost())+" //nologo "+quote(appDir+"\\sap-login.vbs")+(look?" /conferir":open?"":" /esperar"));}catch(e){next("O Windows nao iniciou o login do SAP. "+e.message);return;}
  login={id:id,process:process,started:now,sent:now,changed:now,watched:now,stage:"",look:look,next:next};
  login.timer=setInterval(watchLogin,1000);
 }
 function endLogin(message,kill,silent){
  var current=login;if(!current)return;
  clearInterval(current.timer);login=null;
  if(kill)try{current.process.Terminate();}catch(ignore){}
  if(message&&current.look)message=loginFailed.message;
  else if(!silent)loginFailed=message?{at:new Date().getTime(),message:message}:null;
  if(!silent)current.next(message);
 }
 function watchLogin(){
  if(!login)return;
  var now=new Date().getTime(),stage=loginFile("status"),where,answer;
  if(stage&&stage!==login.stage){login.stage=stage;login.changed=now;status(stage+"...");}
  where=login.stage?" (etapa: "+login.stage+")":"";
  if(login.process.Status!==0||now-login.started>LOGIN_LIMIT){
   answer=/^(\d)\|([\s\S]*)$/.exec(loginFile("result"));
   if(login.process.Status===0&&!answer){endLogin("O SAP nao terminou de entrar em 4 minutos"+where+". Veja se ha uma janela do SAP esperando um clique, feche as telas de login abertas e entre a mao.",true);return;}
   if(answer)endLogin(answer[1]==="0"||answer[1]==="2"?"":answer[2]||"O login automatico do SAP falhou.",login.process.Status===0);
   else endLogin("O login do SAP parou sem dizer o motivo"+where+". Entre no SAP a mao e deixe aberto.");
   return;
  }
  if(now-login.changed>35000&&now-login.watched>35000){login.watched=now;closeDropNotice();}
  if(now-login.sent>20000){
   login.sent=now;
   try{post("/api/stock-updater/agent/progress",{id:login.id,message:"SAP: "+(login.stage||"abrindo")+"..."},token);}
   catch(e){if(e.httpStatus===401||e.httpStatus===409){endLogin("",true,true);status(e.message);if(e.httpStatus===401)disconnected(e.message);}}
  }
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
 function features(){if(fileMode())return ["email","email-files","inbox"];var list=["migo-sim","migo-post","email","email-files","co11n","inbox","estorno"];if(autoOpen())list.push("auto-login");return list;}
 // O aviso "connection to partner broken" segura o SAP e o robo ate alguem clicar em OK.
 // Quando a tela para de andar, sap-queda.ps1 procura esse aviso, e so ele, e fecha.
 function closeDropNotice(){
  if(!fs.FileExists(appDir+"\\sap-queda.ps1"))return;
  try{shell.Run(quote(shell.ExpandEnvironmentStrings("%SystemRoot%")+"\\System32\\WindowsPowerShell\\v1.0\\powershell.exe")+" -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "+quote(appDir+"\\sap-queda.ps1"),0,false);}catch(ignore){}
 }
 function dropped(list){for(var i=0;i<list.length;i++)if(list[i]&&list[i].lost===true)return true;return false;}
 function poll(){
  if(!token||polling||job||login||files||ask||test||new Date().getTime()<pauseUntil)return;polling=true;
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
  if(fileMode()&&!email&&!inbox){
   if(checkSAP||migo||co11n||estorno){fail(request.id,"O robo esta no modo arquivos e nao usa o SAP. Para consumir na MIGO por ele, desligue esse modo na janela do robo.");return;}
   startFiles({id:request.id,depot:request.depot,orders:request.orders});return;
  }
  if(email||inbox)start("");else autoLogin(request.id,start);
  function start(loginError){
  if(loginError){fail(request.id,loginError);return;}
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
  try{var result=post("/api/stock-updater/agent/complete",{id:id,rows:rows},token);if(!result.ok)throw new Error("O site nao confirmou a gravacao.");status(job.depot==="SAP"?"Sessao SAP disponivel.":job.depot==="EMAIL"?"E-mail do BOM x OP enviado.":job.depot==="CO11N"?"CO11N concluida. Veja o resultado no site.":job.depot==="INBOX"||job.depot==="ESTORNO"?"Consumo extra: resultado enviado ao site.":job.depot+": "+result.rows+" linhas atualizadas no site."+(job.saved||""));if(job.lines)saveCount(job.depot,job.lines);if(job.file)markUsed(job.depot,job.file.key);cleanup();}
  catch(e){if(attempt<2&&(!e.httpStatus||e.httpStatus>=500||e.httpStatus===409)){status("Conferindo a confirmacao do site...");setTimeout(function(){complete(id,rows,attempt+1);},5000);return;}fail(id,"Nao foi possivel concluir o envio. "+e.message,job&&job.post);cleanup();}
 }
 function check(){
  if(!job)return;
  try{
   var limit=job.file?15:job.depot==="MIGO"||job.depot==="ESTORNO"?60:job.depot==="EMAIL"?5:job.depot==="CO11N"?10:20;
   if(!job.timedOut&&Date.now()-job.started>limit*60000){job.timedOut=true;write(job.cancel,"cancel");fail(job.id,job.file?"O Excel nao respondeu ao ler "+job.file.name+".":job.depot==="EMAIL"?"O Outlook nao respondeu em 5 minutos. Veja se ele abriu uma janela pedindo permissao.":"A consulta demorou mais de "+limit+" minutos. Confira a janela do SAP.",job.post);if(job.depot==="EMAIL"||job.file)try{job.process.Terminate();}catch(ignore){}}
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
    job.saved=job.file?" Arquivo: "+job.file.name+".":saveCopy(job.depot,result.exportFile);
    sendReport(raw);return;
   }
   if(!job.timedOut&&Date.now()-job.lastSent>20000){
    var message=jobLabel()+"...",now=new Date().getTime();
    try{if(fs.FileExists(job.progress)){var info=JSON.parse(read(job.progress));message=info.message||message;status(message);}}catch(partialStatus){}
    if(!job.file&&job.depot!=="EMAIL"&&job.depot!=="INBOX"&&message===job.lastMessage&&now-(job.watched||0)>35000){job.watched=now;closeDropNotice();}
    job.lastMessage=message;
    try{post("/api/stock-updater/agent/progress",{id:job.id,message:message},token);}catch(e){
     if(e.httpStatus===401||e.httpStatus===409){job.timedOut=true;write(job.cancel,"cancel");status(e.message);if(e.httpStatus===401)disconnected(e.message);}
    }
    job.lastSent=Date.now();
   }
  }catch(e){if(job&&job.file&&!job.timedOut)retryFile(e.message);else if(job){fail(job.id,e.message,job.post);write(job.cancel,"cancel");cleanup();}else status(e.message);}
 }
 // ---- Testar SAP: mostra o que o proprio SAP responde ao robo. So usa o que ja esta aberto. ----
 var test=null;
 function showOpen(){el("opensap").checked=autoOpen();}
 function setOpen(){
  var on=el("opensap").checked,path=dataDir+"\\abrir-sap.txt";
  if(login||job){el("opensap").checked=!on;status("Espere a consulta atual terminar para trocar o modo.");return;}
  if(on&&!fs.FileExists(dataDir+"\\sap-login.xml")){el("opensap").checked=false;status("Antes, salve o login em Configurar-Automatico.cmd (opcao 1).");return;}
  if(on)write(path,"1");else remove(path);
  status(on?"O robo abre o SAP e entra sozinho quando precisar.":"O robo so usa o SAP que voce abrir.");
 }
 function keepHost(){try{write(dataDir+"\\host.txt",el("host").value);}catch(ignore){}}
 function loadHost(){try{var saved=fs.FileExists(dataDir+"\\host.txt")?read(dataDir+"\\host.txt"):"";if(saved==="32"||saved==="64")el("host").value=saved;}catch(ignore){}}
 function testSap(second){
  if(job||login||files||test){status("Espere a consulta atual terminar para testar o SAP.");return;}
  var output=dataDir+"\\teste-sap.txt";
  if(!fs.FileExists(appDir+"\\Testar-SAP.vbs")){status("Extraia todos os arquivos do ZIP e abra Conectar.cmd de novo.");return;}
  remove(output);status("Testando o SAP que esta aberto...");
  try{test={process:shell.Exec(quote(cscriptHost())+" //nologo "+quote(appDir+"\\Testar-SAP.vbs")+" "+quote(output)),output:output,started:new Date().getTime(),first:second||""};}
  catch(e){test=null;if(second)el("host").value=second;status("O Windows nao iniciou o teste. "+e.message);return;}
  test.timer=setInterval(watchTest,500);
 }
 function watchTest(){
  if(!test)return;
  var current=test,late=new Date().getTime()-current.started>60000,text="",code,host=el("host").value;
  if(current.process.Status===0&&!late)return;
  clearInterval(current.timer);test=null;
  if(late&&current.process.Status===0){try{current.process.Terminate();}catch(ignore){}status("O SAP nao respondeu ao teste em 1 minuto. Veja se ele esta com uma janela esperando um clique, feche e teste de novo.");return;}
  try{text=fs.FileExists(current.output)?read(current.output):"";}catch(ignore){}
  code=/^([A-Z_]+)\r?\n([\s\S]*)$/.exec(text);
  if(!code){el("host").value=current.first||host;status("O teste terminou sem resultado. O Windows pode estar bloqueando scripts.");return;}
  // O SAP nao apareceu neste host: tenta o outro (32 ou 64 bits) uma vez e fica com o que funcionar.
  if(/^(FECHADO|SCRIPT_LOCAL|SEM_TELA|CAIU)$/.test(code[1])&&!current.first){testSaved=code[2];el("host").value=host==="32"?"64":"32";testSap(host);return;}
  if(current.first&&code[1]!=="OK"){el("host").value=current.first;code[2]=testSaved;}
  if(code[1]==="OK")keepHost();
  if(code[1]==="OK")loginFailed=null;
  tested=code[2];el("copytest").className="";status(code[2].replace(/\s+$/,""));
 }
 var tested="",testSaved="";
 function copyTest(){try{window.clipboardData.setData("Text",tested);el("copytest").innerText="Resultado copiado";}catch(e){status("Nao consegui copiar. Selecione o texto do resultado.");}}
 // ---- Modo arquivos: o usuario exporta a MB51 e a MB52 no SAP e o robo so le o Excel salvo.
 // Neste modo ele nao abre, nao clica e nao fala com o SAP. ----
 var FILE_AGE=3*3600000,kinds={},files=null,ask=null,skipped=0;
 function fileMode(){return fs.FileExists(dataDir+"\\modo-arquivos.txt");}
 function showMode(){var on=fileMode();el("files").checked=on;el("filebox").className=on?"":"hidden";}
 function setFiles(){
  var on=el("files").checked;
  if(job||login||files||ask){el("files").checked=!on;status("Espere a consulta atual terminar para trocar o modo.");return;}
  if(on)write(dataDir+"\\modo-arquivos.txt","1");else remove(dataDir+"\\modo-arquivos.txt");
  showMode();status(on?"Modo arquivos ligado. No site, clique em Atualizar tudo e exporte os relatorios quando eu pedir.":"Modo arquivos desligado. O robo volta a usar a sessao do SAP que voce abrir.");
 }
 // Downloads, a pasta padrao do SAP GUI e a Area de Trabalho.
 function fileFolders(){var home=shell.ExpandEnvironmentStrings("%USERPROFILE%"),all=[home+"\\Downloads",home+"\\Documents\\SAP\\SAP GUI",home+"\\Desktop"],out=[],i;for(i=0;i<all.length;i++)if(fs.FolderExists(all[i]))out.push(all[i]);return out;}
 function listFiles(){
  var out=[],list=fileFolders(),now=new Date().getTime(),i,e,f,name,when,size;
  for(i=0;i<list.length;i++)try{
   for(e=new Enumerator(fs.GetFolder(list[i]).Files);!e.atEnd();e.moveNext()){
    f=e.item();name=String(f.Name);
    // WBYD_ sao as copias do proprio robo; ~$ e o Excel aberto.
    if(!/\.xlsx?$/i.test(name)||/^(~\$|wbyd_)/i.test(name))continue;
    when=new Date(f.DateLastModified).getTime();size=Number(f.Size);
    if(now-when>FILE_AGE||size<1024||size>41943040)continue;
    out.push({path:String(f.Path),name:name,when:when,size:size,key:String(f.Path).toLowerCase()+"|"+size+"|"+when});
   }
  }catch(ignore){}
  out.sort(function(a,b){return b.when-a.when;});return out.slice(0,12);
 }
 function lines(name){try{var path=dataDir+"\\"+name;return fs.FileExists(path)?read(path).split(/\r?\n/):[];}catch(ignore){return [];}}
 // Cada arquivo vale uma vez por relatorio: reenviar o mesmo deixaria dado velho com hora nova.
 function usedAt(source,key){var list=lines("arquivos-usados.txt"),i,p;for(i=0;i<list.length;i++){p=list[i].split("\t");if(p[0]===source&&p[1]===key)return p[2]||"antes";}return "";}
 function clock(){var d=new Date();return ("0"+d.getHours()).slice(-2)+":"+("0"+d.getMinutes()).slice(-2);}
 function markUsed(source,key){try{var list=lines("arquivos-usados.txt").slice(-60);list.push([source,key,clock()].join("\t"));write(dataDir+"\\arquivos-usados.txt",list.join("\r\n"));}catch(ignore){}}
 // Quantas linhas o relatorio tinha da ultima vez: um filtro esquecido no SAP apagaria metade do deposito no site.
 function lastCount(source){var list=lines("linhas-"+source+".txt");return Number(list[0])||0;}
 function saveCount(source,count){try{write(dataDir+"\\linhas-"+source+".txt",String(count));}catch(ignore){}}
 function layoutOf(source){return el(source==="MB51"?"variant51":"variant").value;}
 function wanted(source){return source==="MB51"?"a MB51 das OPs (movimentos 261 e 262, sem filtro de data, layout "+layoutOf(source)+")":"a MB52 do centro BR02 com o deposito "+source+" (pode ser um arquivo so com 7000, 7001, 2000 e 1500, layout "+layoutOf(source)+")";}
 function launch(name,params,text){
  var input=dataDir+"\\"+name+".req",all={output:input+".result",status:input+".status",cancel:input+".cancel"},list=[],key;
  for(key in params)if(Object.prototype.hasOwnProperty.call(params,key))all[key]=params[key];
  if(text!==undefined){all.ordersFile=input+".orders";write(all.ordersFile,text);}
  for(key in all)if(Object.prototype.hasOwnProperty.call(all,key))list.push(key+"="+String(all[key]).replace(/%/g,"%25").replace(/\r/g,"%0D").replace(/\n/g,"%0A"));
  remove(all.output);remove(all.cancel);write(input,list.join("\r\n"));
  return {process:shell.Exec(quote(cscriptHost())+" //nologo "+quote(appDir+"\\worker.vbs")+" "+quote(input)),input:input,output:all.output,progress:all.status,cancel:all.cancel,ordersFile:all.ordersFile,started:new Date().getTime()};
 }
 function dropScan(scan,kill){if(!scan)return;if(kill)try{write(scan.cancel,"cancel");}catch(ignore){}remove(scan.input);remove(scan.output);remove(scan.progress);if(!kill)remove(scan.cancel);remove(scan.ordersFile);}
 function startFiles(request,note,started){
  var now=new Date().getTime();
  files={id:request.id,source:request.depot,orders:request.orders,started:started||now,sent:0,limit:(request.depot==="MB51"?18:10)*60000,note:note||"",text:"",scan:null};
  // Pulou ou deixou passar um arquivo agora ha pouco: os outros nao seguram a fila.
  if(now-skipped<20*60000&&!started)files.limit=20000;
  if(request.orders)write(dataDir+"\\ops-mb51.txt",request.orders.join("\r\n"));
  el("skip").className="";files.timer=setInterval(watchFiles,2000);watchFiles();
 }
 function endFiles(){if(!files)return;clearInterval(files.timer);dropScan(files.scan,!!files.scan);files=null;el("skip").className="hidden";}
 function readKinds(scan){
  var i,item,result=null;
  try{if(fs.FileExists(scan.output))result=JSON.parse(read(scan.output));}catch(ignore){}
  for(i=0;i<scan.asked.length;i++){item=result&&result.ok&&result.files&&result.files[i];kinds[scan.asked[i].key]=item||{kind:"",depots:[],error:result&&result.error||"Nao consegui ler."};}
 }
 function fits(kind,source){
  var i;if(!kind||!kind.kind)return false;if(source==="MB51")return kind.kind==="MB51";
  if(kind.kind!=="MB52")return false;for(i=0;i<kind.depots.length;i++)if(kind.depots[i]===source)return true;return false;
 }
 function watchFiles(){
  if(!files)return;
  try{
   var now=new Date().getTime(),list=listFiles(),fresh=[],pick=null,note="",text="",i,kind,when;
   if(files.scan){
    if(files.scan.process.Status!==0){readKinds(files.scan);dropScan(files.scan);files.scan=null;}
    else if(now-files.scan.started>180000){for(i=0;i<files.scan.asked.length;i++)kinds[files.scan.asked[i].key]={kind:"",depots:[],error:"O Excel nao respondeu."};try{files.scan.process.Terminate();}catch(ignore){}dropScan(files.scan);files.scan=null;}
   }
   for(i=0;i<list.length;i++){
    kind=kinds[list[i].key];
    if(!kind){if(now-list[i].when>3000&&fresh.length<6)fresh.push(list[i]);continue;}
    if(!fits(kind,files.source))continue;
    when=usedAt(files.source,list[i].key);
    if(when){if(!note)note="O arquivo "+list[i].name+" ja foi enviado as "+when+". Exporte de novo.";continue;}
    if(kind.bad){if(!note)note=list[i].name+": "+kind.bad;continue;}
    if(files.source!=="MB51"&&!kind.unit){if(!note)note="O arquivo "+list[i].name+" veio sem a coluna UM basica. No SAP, preencha o campo Layout com "+layoutOf(files.source)+" e exporte de novo.";continue;}
    pick=list[i];break;
   }
   if(fresh.length&&!files.scan&&!pick){
    var paths=[];for(i=0;i<fresh.length;i++)paths.push(fresh[i].path);
    files.scan=launch("arquivos",{action:"file-kind"},paths.join("\r\n"));files.scan.asked=fresh;
   }
   if(pick){readFile(pick);return;}
   if(now-files.started>files.limit&&!files.scan){var late=files.id,name=files.source;skipped=now;endFiles();fail(late,"Nao recebi o arquivo da "+(name==="MB51"?"MB51":"MB52 do deposito "+name)+". "+(note||"Exporte no SAP, salve em Downloads e atualize de novo."));return;}
   text=files.scan?"Achei arquivo novo. Vendo se e o relatorio certo...":"Exporte "+wanted(files.source)+" e salve em Downloads. Estou esperando."+(note||files.note?"\n\n"+(note||files.note):"");
   if(text!==files.text){files.text=text;status(text);}
   if(now-files.sent>20000){
    files.sent=now;
    try{post("/api/stock-updater/agent/progress",{id:files.id,message:"Esperando o arquivo da "+(files.source==="MB51"?"MB51":"MB52 com o deposito "+files.source)+" na pasta Downloads..."+(note?" "+note:"")},token);}
    catch(e){if(e.httpStatus===401||e.httpStatus===409){endFiles();status(e.message);if(e.httpStatus===401)disconnected(e.message);}}
   }
  }catch(e){var broken=files&&files.id;endFiles();if(broken)fail(broken,"Nao consegui procurar os arquivos. "+e.message);}
 }
 function readFile(pick){
  var request={id:files.id,depot:files.source,orders:files.orders},started=files.started,run;endFiles();
  run=launch(request.id,{action:"file-read",source:request.depot,file:pick.path});
  job={id:request.id,depot:request.depot,input:run.input,output:run.output,progress:run.progress,cancel:run.cancel,process:run.process,started:run.started,lastSent:0,timedOut:false,orders:request.orders,post:false,extra:[],decimal:el("decimal51").value,file:pick,waitedFrom:started};
  status("Lendo "+pick.name+"...");job.timer=setInterval(check,1000);
 }
 // Arquivo com problema nao derruba o pedido: explica e espera outro.
 function retryFile(message){
  var request={id:job.id,depot:job.depot,orders:job.orders},from=job.waitedFrom,key=job.file.key;
  if(!kinds[key])kinds[key]={kind:"",depots:[]};kinds[key].bad=message;cleanup();startFiles(request,message,from);
 }
 // Copiou a lista inteira para a MB51 e exportou depois: OP que nao aparece e porque nao tem consumo.
 function listWasCopied(){var p=lines("ops-copiadas.txt");return !!p[0]&&Number(p[0])<job.file.when&&p.slice(1).join(",")===job.orders.join(",");}
 function copyOps(){
  var orders=files&&files.orders||job&&job.depot==="MB51"&&job.orders||lines("ops-mb51.txt");
  if(!orders.length||!orders[0]){status("Ainda nao tenho a lista. No site, clique em Atualizar tudo e eu mostro as OPs aqui.");return;}
  window.clipboardData.setData("Text",orders.join("\r\n"));
  write(dataDir+"\\ops-copiadas.txt",String(new Date().getTime())+"\r\n"+orders.join("\r\n"));
  el("copied").innerText=orders.length+" OPs copiadas. Na MB51, abra a selecao multipla do campo Ordem e aperte Shift+F12.";
 }
 function question(text,yes,rows){
  ask={text:text,yes:yes,rows:rows,started:new Date().getTime(),sent:0};
  el("question").innerText=text;el("askbox").className="";status("Preciso da sua confirmacao, aqui em cima.");try{window.focus();}catch(ignore){}
  ask.timer=setInterval(function(){
   if(!ask||!job)return;var now=new Date().getTime();
   if(now-ask.started>15*60000){closeAsk();skipped=now;fail(job.id,"O robo pediu uma confirmacao no Windows e ninguem respondeu.");cleanup();return;}
   if(now-ask.sent>20000){ask.sent=now;try{post("/api/stock-updater/agent/progress",{id:job.id,message:"Esperando sua confirmacao na janela do robo..."},token);}catch(e){if(e.httpStatus===401||e.httpStatus===409){closeAsk();cleanup();status(e.message);if(e.httpStatus===401)disconnected(e.message);}}}
  },2000);
 }
 function closeAsk(){if(!ask)return;clearInterval(ask.timer);ask=null;el("askbox").className="hidden";}
 function answer(yes){
  if(!ask||!job)return;var current=ask;closeAsk();
  if(yes){job.agreed=job.agreed||{};job.agreed[current.yes]=true;try{sendReport(current.rows);}catch(e){if(job)retryFile(e.message);}}
  else retryFile("Arquivo recusado por voce. Exporte de novo.");
 }
 function skipFile(){if(!files)return;var id=files.id,name=files.source;skipped=new Date().getTime();endFiles();fail(id,"Voce pulou o arquivo da "+(name==="MB51"?"MB51":"MB52 do deposito "+name)+". Os dados anteriores continuam no site.");}
 /** Confere e envia. No modo arquivos, pergunta antes quando o arquivo parece incompleto. */
 function sendReport(raw){
  var gap,before,rows,agreed=job.agreed||{};
  if(job.file){
   raw=window.T800Core.fileRows(raw,job.depot,job.orders,"BR02");
   if(job.depot==="MB51"&&!agreed.orders&&!listWasCopied()){
    gap=window.T800Core.missingOrders(raw,job.orders);
    if(gap.length){question("O arquivo "+job.file.name+" tem consumo de "+(job.orders.length-gap.length)+" das "+job.orders.length+" OPs do BOM x OP. Nao aparecem: "+gap.slice(0,12).join(", ")+(gap.length>12?" e mais "+(gap.length-12):"")+".\n\nSe voce colou a lista inteira na MB51, essas OPs nao tem consumo e pode usar. Se nao colou, copie as OPs e exporte de novo.","orders",raw);return;}
   }
  }
  rows=job.depot==="MB51"?window.T800Core.mb51Export(raw,job.orders,"BR02",job.decimal):window.T800Core.stockExport(raw,job.depot,"BR02");
  if(rows.length<2)throw new Error("O relatorio SAP nao trouxe linhas. A leitura anterior permanece disponivel.");
  before=lastCount(job.depot);
  if(job.file&&!agreed.count&&before>=50&&rows.length-1<before*0.6){question("O arquivo "+job.file.name+" tem "+(rows.length-1)+" linhas de "+(job.depot==="MB51"?"MB51":"deposito "+job.depot)+". Da ultima vez eram "+before+". Pode ter ficado um filtro no SAP. O arquivo esta completo?","count",raw);return;}
  job.lines=rows.length-1;
  status("Validando e enviando "+(rows.length-1)+" linhas ao site...");complete(job.id,rows,0);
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
  token=saved;el("setup").className="hidden";status(fileMode()?"Conexao salva retomada, no modo arquivos. No site, clique em Atualizar tudo e exporte os relatorios quando eu pedir.":"Conexao salva retomada. Aguardando os pedidos do site (o automatico roda pelo intervalo escolhido no site).");
  if(timer)clearInterval(timer);timer=setInterval(poll,10000);poll();
 }
 try{if(fs&&dataDir){loadHost();showOpen();showMode();resume();}}catch(e){status(e.message);}
 window.onbeforeunload=function(){if(files){var waiting=files.id;endFiles();fail(waiting,"A janela do robo foi fechada enquanto esperava o arquivo.");}closeAsk();if(login){var opening=login.id;endLogin("",true,true);fail(opening,"A janela do conector foi fechada durante o login do SAP.");}if(job){try{write(job.cancel,"cancel");fail(job.id,"A janela do conector foi fechada durante a consulta.",job.post);}catch(ignore){}}token="";};
 window.Connector={connect:connect,openPortal:openPortal,openExports:openExports,setFiles:setFiles,copyOps:copyOps,answer:answer,skipFile:skipFile,testSap:function(){testSap("");},copyTest:copyTest,setOpen:setOpen,keepHost:keepHost};
}());
