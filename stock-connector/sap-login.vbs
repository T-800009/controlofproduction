' WBYD · Login automático do SAP para o conector "Atualizar saldos".
' Se já existe uma sessão SAP logada, não faz nada. Senão abre o SAP Logon,
' abre a conexão configurada e entra com o usuário salvo em
' Configurar-Automatico.cmd. A senha fica criptografada pelo Windows (DPAPI)
' só para este usuário neste computador; ela nunca é gravada neste pacote.
' Saída: 0 = sessão pronta · 2 = login automático não configurado · 1 = erro.
' O conector acompanha a etapa em sap-login.status e o resultado em sap-login.result.
' Login que o SAP recusou não é tentado de novo sozinho, para não bloquear o usuário:
' espera um login salvo novo ou o teste manual (sap-login.vbs /testar).
' Nunca deixa telas de login acumuladas: usa a que estiver aberta e, se falhar, fecha a que abriu.
' /conferir: só olha se já existe uma sessão logada, sem abrir nada.
' /esperar: não abre nem digita nada; espera até 3 minutos o usuário entrar no SAP. É o modo normal do robô.
Option Explicit
Dim sh, fs, dataDir, cfg, logPath, refusedPath, stage, manual, onlyLook, waitOnly, ownConn, waiting
Set sh = CreateObject("WScript.Shell")
Set fs = CreateObject("Scripting.FileSystemObject")
dataDir = sh.ExpandEnvironmentStrings("%LOCALAPPDATA%") & "\WBYD-Atualizar-Saldos"
If Not fs.FolderExists(dataDir) Then fs.CreateFolder dataDir
cfg = dataDir & "\sap-login.xml"
logPath = dataDir & "\sap-login.log"
refusedPath = dataDir & "\sap-login.recusado"
manual = False: onlyLook = False: waitOnly = False
Set ownConn = Nothing
If WScript.Arguments.Count > 0 Then
    manual = (LCase(WScript.Arguments(0)) = "/testar")
    onlyLook = (LCase(WScript.Arguments(0)) = "/conferir")
    waitOnly = (LCase(WScript.Arguments(0)) = "/esperar")
End If

Sub SaveText(path, text)
    Dim f
    On Error Resume Next
    Set f = fs.CreateTextFile(path, True, True)
    f.Write text
    f.Close
End Sub

Sub ShowStage(text)
    stage = text
    SaveText dataDir & "\sap-login.status", text
End Sub

Sub Finish(code, message)
    Dim f
    On Error Resume Next
    Set f = fs.OpenTextFile(logPath, 8, True, -1)
    If Not onlyLook Then f.WriteLine Now & " | " & code & " | " & message
    f.Close
    SaveText dataDir & "\sap-login.result", code & "|" & message
    If code = 0 Then
        If fs.FileExists(refusedPath) Then fs.DeleteFile refusedPath, True
    End If
    ' Falhou: fecha só a janela que este robô abriu, para não juntar telas de login.
    If code = 1 Then
        If Not ownConn Is Nothing Then ownConn.CloseConnection
    End If
    WScript.StdOut.WriteLine message
    WScript.Quit code
End Sub

' Erro inesperado: para dizendo em que etapa foi, em vez de sumir sem aviso.
Sub CheckError(number, why)
    If number = 0 Then Exit Sub
    Finish 1, "O login no SAP parou na etapa """ & stage & """. " & why
End Sub

' Marca de quando o login foi salvo: muda quando o usuário salva um login novo.
Function ConfigMark()
    ConfigMark = ""
    On Error Resume Next
    ConfigMark = CStr(fs.GetFile(cfg).DateLastModified)
End Function

Sub Refused(message)
    SaveText refusedPath, ConfigMark()
    Finish 1, message
End Sub

Function WasRefused()
    Dim f, mark
    WasRefused = False
    If manual Then Exit Function
    If Not fs.FileExists(refusedPath) Then Exit Function
    On Error Resume Next
    mark = ""
    Set f = fs.OpenTextFile(refusedPath, 1, False, -1)
    mark = f.ReadAll
    f.Close
    If Len(mark) > 0 Then WasRefused = (mark = ConfigMark())
End Function

Function GetSap()
    Set GetSap = Nothing
    On Error Resume Next
    Dim sap, engine
    Set sap = GetObject("SAPGUI")
    If Err.Number <> 0 Then Err.Clear: Exit Function
    Set engine = sap.GetScriptingEngine
    If Err.Number <> 0 Then Err.Clear: Exit Function
    Set GetSap = engine
End Function

' Uma sessão já logada (com usuário) basta: o conector usa a que estiver livre.
Function LoggedSession(engine)
    Dim c, s, conn, sess, busy, user
    LoggedSession = False
    If engine Is Nothing Then Exit Function
    On Error Resume Next
    For c = 0 To engine.Children.Count - 1
        Set conn = engine.Children.ElementAt(CLng(c))
        For s = 0 To conn.Children.Count - 1
            Set sess = conn.Children.ElementAt(CLng(s))
            ' Sessão que perdeu a conexão dá erro aqui: não conta como logada.
            busy = True: user = ""
            Err.Clear
            busy = sess.Busy
            If Err.Number = 0 Then user = CStr(sess.Info.User)
            If Err.Number <> 0 Then user = ""
            If Len(user) > 0 Then
                If Not busy Then LoggedSession = True: Exit Function
            End If
        Next
    Next
    Err.Clear
End Function

Sub WaitReady(sess)
    Dim i, busy, broken
    On Error Resume Next
    For i = 1 To 300
        Err.Clear
        busy = True
        busy = sess.Busy
        broken = (Err.Number <> 0)
        If broken Then Finish 1, "A tela do SAP fechou durante o login. Etapa: " & stage & "."
        If Not busy Then Exit Sub
        WScript.Sleep 200
    Next
    Finish 1, "O SAP ficou ocupado por mais de 60 segundos. Etapa: " & stage & "."
End Sub

Function Exists(sess, id)
    Dim item
    Exists = False
    Set item = Nothing
    On Error Resume Next
    Set item = sess.findById(id, False)
    If Err.Number = 0 Then
        If Not item Is Nothing Then Exists = True
    End If
    Err.Clear
End Function

Function UserOf(sess)
    UserOf = ""
    On Error Resume Next
    UserOf = CStr(sess.Info.User)
End Function

Function TextOf(sess, id)
    TextOf = ""
    On Error Resume Next
    TextOf = Trim(CStr(sess.findById(id).Text))
End Function

' Primeira sessão da conexão; Nothing enquanto ela não aparece.
Function FirstSession(conn)
    Dim found
    Set FirstSession = Nothing
    On Error Resume Next
    If conn.Children.Count > 0 Then
        Set found = conn.Children.ElementAt(CLng(0))
        If Err.Number = 0 Then Set FirstSession = found
    End If
End Function

' O servidor SAP pode proibir script (sapgui/user_scripting = FALSE). Aí a janela abre,
' mas nenhuma sessão aparece para o robô, nem a que o usuário abriu à mão.
Function ServerBlocks(conn)
    ServerBlocks = False
    On Error Resume Next
    ServerBlocks = CBool(conn.DisabledByServer)
    If Err.Number <> 0 Then ServerBlocks = False
End Function

Function blockedText()
    blockedText = "O SAP respondeu que o script está desligado neste servidor (parâmetro sapgui/user_scripting). O robô não consegue usar nenhuma tela dele, nem a que você abrir à mão. Clique em Testar SAP na janela do robô e mande o resultado para a TI do SAP."
End Function

' O que o SAP respondeu, para a mensagem não esconder o motivo.
Function ConnDetail(conn)
    Dim total, blocked
    On Error Resume Next
    total = "?": blocked = "não informou"
    total = CStr(conn.Children.Count)
    If Err.Number <> 0 Then total = "erro " & Err.Number & " " & Err.Description
    Err.Clear
    blocked = CStr(CBool(conn.DisabledByServer))
    If Err.Number <> 0 Then blocked = "erro " & Err.Number
    Err.Clear
    ConnDetail = " Resposta do SAP: telas=" & total & ", script desligado no servidor=" & blocked & "."
End Function

' O que está aberto agora, quando não há sessão pronta para o robô:
' closed, none (só o SAP Logon), busy, login, lost, blocked ou empty (conexão sem tela).
Function WhatIsOpen(engine)
    Dim c, s, conn, sess, busy, user, total, seen
    WhatIsOpen = "closed"
    If engine Is Nothing Then Exit Function
    On Error Resume Next
    seen = ""
    For c = 0 To engine.Children.Count - 1
        Err.Clear
        Set conn = Nothing
        Set conn = engine.Children.ElementAt(CLng(c))
        total = 0
        total = conn.Children.Count
        If Err.Number <> 0 Then total = 0: Err.Clear
        If total = 0 Then
            If ServerBlocks(conn) Then seen = seen & " blocked" Else seen = seen & " empty"
        End If
        For s = 0 To total - 1
            Err.Clear
            Set sess = conn.Children.ElementAt(CLng(s))
            busy = True: user = ""
            busy = sess.Busy
            If Err.Number = 0 Then user = CStr(sess.Info.User)
            If Err.Number <> 0 Then
                seen = seen & " lost"
            ElseIf Len(user) = 0 Then
                seen = seen & " login"
            ElseIf busy Then
                seen = seen & " busy"
            End If
        Next
    Next
    Err.Clear
    WhatIsOpen = "none"
    If InStr(seen, "empty") > 0 Then WhatIsOpen = "empty"
    If InStr(seen, "blocked") > 0 Then WhatIsOpen = "blocked"
    If InStr(seen, "lost") > 0 Then WhatIsOpen = "lost"
    If InStr(seen, "login") > 0 Then WhatIsOpen = "login"
    If InStr(seen, "busy") > 0 Then WhatIsOpen = "busy"
End Function

' Modo normal: quem abre o SAP é o usuário. O robô só espera e diz o que está faltando.
Sub WaitForUser
    Dim engine, i, now_, last, blockedFor, text
    last = "": blockedFor = 0
    For i = 1 To 180
        Set engine = GetSap()
        If LoggedSession(engine) Then Finish 0, "Sessão SAP já aberta."
        now_ = WhatIsOpen(engine)
        If now_ = "blocked" Then blockedFor = blockedFor + 1 Else blockedFor = 0
        If blockedFor >= 5 Then Finish 1, blockedText
        If now_ <> last Then
            Select Case now_
                Case "login": text = "O SAP está na tela de login. Entre com o seu usuário, estou esperando"
                Case "busy": text = "Esperando o SAP terminar o que está fazendo"
                Case "lost": text = "A conexão com o SAP caiu. Feche o aviso e entre de novo, estou esperando"
                Case "empty": text = "O SAP abriu, mas ainda não mostrou a tela ao robô"
                Case "blocked": text = "Conferindo se o servidor do SAP aceita o robô"
                Case Else: text = "Abra o SAP e entre com o seu usuário, estou esperando"
            End Select
            ShowStage text
            last = now_
        End If
        WScript.Sleep 1000
    Next
    Select Case last
        Case "login": text = "O SAP ficou na tela de login. Entre com o seu usuário e atualize de novo."
        Case "busy": text = "O SAP ficou ocupado por 3 minutos. Feche a janela que ele abriu, se houver, e atualize de novo."
        Case "lost": text = "A conexão com o SAP caiu. Feche o aviso, entre de novo e atualize outra vez."
        Case "empty": text = "O SAP está aberto, mas não entregou a tela ao robô. Clique em Testar SAP na janela do robô."
        Case Else: text = "Não achei o SAP aberto. Abra, entre com o seu usuário e atualize de novo. Se ele já está aberto, clique em Testar SAP na janela do robô."
    End Select
    Finish 1, text
End Sub

Function OpenBlocked(engine, entry)
    Dim c, conn, name
    OpenBlocked = False
    If engine Is Nothing Then Exit Function
    On Error Resume Next
    For c = 0 To engine.Children.Count - 1
        name = ""
        Set conn = engine.Children.ElementAt(CLng(c))
        name = CStr(conn.Description)
        If StrComp(name, entry, 1) = 0 Then
            If ServerBlocks(conn) Then OpenBlocked = True: Exit Function
        End If
    Next
End Function

' Tela de login desta conexão que já está aberta: usa ela em vez de abrir mais uma.
' waiting conta as que existem e ainda não aceitam nada (ocupadas ou com uma janela na frente).
Function OpenLogin(engine, entry)
    Dim c, conn, sess, busy, name, broken
    Set OpenLogin = Nothing
    waiting = 0
    On Error Resume Next
    For c = 0 To engine.Children.Count - 1
        Err.Clear
        name = ""
        Set conn = engine.Children.ElementAt(CLng(c))
        name = CStr(conn.Description)
        If StrComp(name, entry, 1) = 0 Then
            Set sess = FirstSession(conn)
            If Not sess Is Nothing Then
                Err.Clear
                busy = True
                busy = sess.Busy
                broken = (Err.Number <> 0)
                Err.Clear
                If Not broken And Len(UserOf(sess)) = 0 Then
                    waiting = waiting + 1
                    If Not busy Then
                        If Exists(sess, "wnd[0]/usr/txtRSYST-BNAME") Then
                            If Not Exists(sess, "wnd[1]") Then Set OpenLogin = sess: Exit Function
                        End If
                    End If
                End If
            End If
        End If
    Next
    Err.Clear
End Function

' Preenche o login. Devolve o texto do erro, ou vazio.
Function FillLogin(sess, client, user, lang)
    FillLogin = ""
    On Error Resume Next
    If Len(client) > 0 Then
        If Exists(sess, "wnd[0]/usr/txtRSYST-MANDT") Then sess.findById("wnd[0]/usr/txtRSYST-MANDT").Text = client
    End If
    sess.findById("wnd[0]/usr/txtRSYST-BNAME").Text = user
    sess.findById("wnd[0]/usr/pwdRSYST-BCODE").Text = password
    password = ""
    If Len(lang) > 0 Then
        If Exists(sess, "wnd[0]/usr/txtRSYST-LANGU") Then sess.findById("wnd[0]/usr/txtRSYST-LANGU").Text = lang
    End If
    If Err.Number <> 0 Then FillLogin = "Não consegui preencher a tela. " & Err.Description
    Err.Clear
End Function

' Lê a configuração salva (o PowerShell decifra a senha com a DPAPI do usuário).
Function ReadConfig()
    Dim ps, exec, out, lines
    ps = "powershell.exe -NoProfile -NonInteractive -Command ""$c=Import-Clixml -LiteralPath '" & Replace(cfg, "'", "''") & "';" & _
         "$p=[Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($c.Password));" & _
         "@($c.Entry,$c.Client,$c.User,$c.Language,$c.SapLogon,$p) -join [char]10"""
    Set exec = sh.Exec(ps)
    out = exec.StdOut.ReadAll
    Do While exec.Status = 0: WScript.Sleep 50: Loop
    out = Replace(out, vbCr, "")
    lines = Split(out, vbLf)
    If UBound(lines) < 5 Then Finish 1, "Não foi possível ler o login salvo. Rode Configurar-Automatico.cmd de novo neste usuário do Windows."
    ReadConfig = lines
End Function

Function FindSapLogon(saved)
    Dim candidates, i, pf86, pf
    pf86 = sh.ExpandEnvironmentStrings("%ProgramFiles(x86)%")
    pf = sh.ExpandEnvironmentStrings("%ProgramFiles%")
    candidates = Array(saved, pf86 & "\SAP\FrontEnd\SAPgui\saplogon.exe", pf & "\SAP\FrontEnd\SAPgui\saplogon.exe", pf86 & "\SAP\FrontEnd\SapGui\saplogon.exe")
    FindSapLogon = ""
    For i = 0 To UBound(candidates)
        If Len(candidates(i)) > 0 Then
            If fs.FileExists(candidates(i)) Then FindSapLogon = candidates(i): Exit Function
        End If
    Next
End Function

' ---- início ----
If waitOnly Then WaitForUser
If Not fs.FileExists(cfg) Then Finish 2, "Login automático do SAP não configurado (rode Configurar-Automatico.cmd)."
Dim engine
ShowStage "Procurando uma sessão do SAP aberta"
Set engine = GetSap()
If LoggedSession(engine) Then Finish 0, "Sessão SAP já aberta."
If onlyLook Then Finish 1, "Nenhuma sessão do SAP logada."
If WasRefused() Then Finish 1, "O SAP recusou o login salvo na última vez. Não tentei de novo para não bloquear o seu usuário. Entre no SAP à mão, ou salve o login de novo em Configurar-Automatico.cmd (opção 1)."

Dim conf, entry, client, user, lang, password, logon, i, why, failed, bar
ShowStage "Lendo o login salvo"
conf = ReadConfig()
entry = conf(0): client = conf(1): user = conf(2): lang = conf(3): logon = conf(4): password = conf(5)

If engine Is Nothing Then
    logon = FindSapLogon(logon)
    If logon = "" Then Finish 1, "Não encontrei o saplogon.exe. Informe o caminho em Configurar-Automatico.cmd."
    ShowStage "Abrindo o SAP Logon"
    sh.Run """" & logon & """", 7, False
    For i = 1 To 90
        WScript.Sleep 1000
        Set engine = GetSap()
        If Not engine Is Nothing Then Exit For
    Next
    If engine Is Nothing Then Finish 1, "O SAP Logon abriu, mas o SAP GUI Scripting não respondeu. Confira se o scripting está liberado."
    If LoggedSession(engine) Then Finish 0, "Sessão SAP já aberta."
End If

Dim conn, sess
' Você já entrou e o SAP está só ocupado: espera, em vez de abrir outra tela de login.
For i = 1 To 60
    If WhatIsOpen(engine) <> "busy" Then Exit For
    ShowStage "Esperando o SAP terminar o que está fazendo"
    WScript.Sleep 1000
    If LoggedSession(engine) Then password = "": Finish 0, "Sessão SAP já aberta."
Next
If WhatIsOpen(engine) = "busy" Then password = "": Finish 1, "O SAP está ocupado. Espere a tela terminar, ou feche a janela que ele abriu, e tente de novo."
If OpenBlocked(engine, entry) Then Finish 1, blockedText
Set sess = OpenLogin(engine, entry)
For i = 1 To 20
    If Not sess Is Nothing Or waiting = 0 Then Exit For
    WScript.Sleep 500
    Set sess = OpenLogin(engine, entry)
Next
If sess Is Nothing And waiting > 0 Then Finish 1, "Já existe uma tela de login do SAP aberta e ela não responde. Feche as telas de login e tente de novo."
If sess Is Nothing Then
    ShowStage "Abrindo a conexão " & entry
    Set conn = Nothing
    On Error Resume Next
    Set conn = engine.OpenConnection(entry, True)
    failed = Err.Number: why = Err.Description
    Err.Clear
    On Error GoTo 0
    If failed <> 0 Then
        ' O SAP às vezes devolve erro com a tela de login já aberta: usa essa tela.
        Set sess = OpenLogin(engine, entry)
        If sess Is Nothing Then Finish 1, "Não consegui abrir a conexão """ & entry & """ do SAP Logon. Confira o nome exato da conexão. " & why
    Else
        Set ownConn = conn
        ' A janela às vezes aparece antes de a sessão ficar pronta.
        For i = 1 To 60
            Set sess = FirstSession(conn)
            If Not sess Is Nothing Then Exit For
            If ServerBlocks(conn) Then Finish 1, blockedText
            WScript.Sleep 500
        Next
        If sess Is Nothing Then Finish 1, "O SAP abriu a conexão, mas a tela de login não ficou pronta em 30 segundos." & ConnDetail(conn)
    End If
End If
WaitReady sess
For i = 1 To 20
    If Exists(sess, "wnd[0]/usr/txtRSYST-BNAME") Then Exit For
    If Len(UserOf(sess)) > 0 Then password = "": Finish 0, "Sessão SAP aberta."
    WScript.Sleep 500
Next
If Not Exists(sess, "wnd[0]/usr/txtRSYST-BNAME") Then password = "": Finish 1, "A tela de login do SAP não apareceu. Janela aberta: " & TextOf(sess, "wnd[0]") & ". " & TextOf(sess, "wnd[1]")

ShowStage "Preenchendo o usuário e a senha"
why = FillLogin(sess, client, user, lang)
password = ""
If Len(why) > 0 Then Finish 1, why
ShowStage "Esperando o SAP entrar"
On Error Resume Next
sess.findById("wnd[0]").sendVKey 0
failed = Err.Number: why = Err.Description
Err.Clear
On Error GoTo 0
CheckError failed, why
WScript.Sleep 800
WaitReady sess

' Senha vencida: o SAP pede uma nova. O robô não troca senha sozinho.
If Exists(sess, "wnd[1]/usr/pwdRSYST-NCODE") Then
    On Error Resume Next
    sess.findById("wnd[1]").Close
    Err.Clear
    On Error GoTo 0
    Refused "O SAP pediu troca de senha. Troque a senha manualmente e rode Configurar-Automatico.cmd de novo."
End If
' Usuário já logado em outro lugar: continuar sem encerrar as outras sessões.
If Exists(sess, "wnd[1]/usr/radMULTI_LOGON_OPT2") Then
    ShowStage "Entrando sem derrubar a outra sessão deste usuário"
    On Error Resume Next
    sess.findById("wnd[1]/usr/radMULTI_LOGON_OPT2").Select
    sess.findById("wnd[1]/tbar[0]/btn[0]").press
    failed = Err.Number: why = Err.Description
    Err.Clear
    On Error GoTo 0
    CheckError failed, why
    WScript.Sleep 800
    WaitReady sess
End If
' Avisos de sistema (copyright, mensagens) após o login.
ShowStage "Fechando os avisos do SAP"
For i = 1 To 3
    If Exists(sess, "wnd[1]") Then
        On Error Resume Next
        sess.findById("wnd[1]").sendVKey 0
        Err.Clear
        On Error GoTo 0
        WScript.Sleep 500
        WaitReady sess
    End If
Next

If Exists(sess, "wnd[0]/usr/txtRSYST-BNAME") Then
    bar = TextOf(sess, "wnd[0]/sbar")
    If Len(bar) > 0 Then Refused "O SAP recusou o login: " & bar
    Finish 1, "O SAP não saiu da tela de login e não disse o motivo."
End If
If Exists(sess, "wnd[1]") Then Finish 1, "O SAP abriu uma janela que espera você: " & TextOf(sess, "wnd[1]") & ". Feche essa janela e tente de novo."
Finish 0, "Login no SAP feito."
