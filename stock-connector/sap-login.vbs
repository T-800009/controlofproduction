' WBYD · Login automático do SAP para o conector "Atualizar saldos".
' Se já existe uma sessão SAP logada, não faz nada. Senão abre o SAP Logon,
' abre a conexão configurada e entra com o usuário salvo em
' Configurar-Automatico.cmd. A senha fica criptografada pelo Windows (DPAPI)
' só para este usuário neste computador; ela nunca é gravada neste pacote.
' Saída: 0 = sessão pronta · 2 = login automático não configurado · 1 = erro.
Option Explicit
Dim sh, fs, dataDir, cfg, logPath
Set sh = CreateObject("WScript.Shell")
Set fs = CreateObject("Scripting.FileSystemObject")
dataDir = sh.ExpandEnvironmentStrings("%LOCALAPPDATA%") & "\WBYD-Atualizar-Saldos"
If Not fs.FolderExists(dataDir) Then fs.CreateFolder dataDir
cfg = dataDir & "\sap-login.xml"
logPath = dataDir & "\sap-login.log"

Sub Finish(code, message)
    Dim f
    On Error Resume Next
    Set f = fs.OpenTextFile(logPath, 8, True, -1)
    f.WriteLine Now & " | " & code & " | " & message
    f.Close
    WScript.StdOut.WriteLine message
    WScript.Quit code
End Sub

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
    Dim i
    For i = 1 To 300
        If Not sess.Busy Then Exit Sub
        WScript.Sleep 200
    Next
    Finish 1, "O SAP ficou ocupado por mais de 60 segundos durante o login."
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
If Not fs.FileExists(cfg) Then Finish 2, "Login automático do SAP não configurado (rode Configurar-Automatico.cmd)."
Dim engine
Set engine = GetSap()
If LoggedSession(engine) Then Finish 0, "Sessão SAP já aberta."

Dim conf, entry, client, user, lang, password, logon, i, why, bar
conf = ReadConfig()
entry = conf(0): client = conf(1): user = conf(2): lang = conf(3): logon = conf(4): password = conf(5)

If engine Is Nothing Then
    logon = FindSapLogon(logon)
    If logon = "" Then Finish 1, "Não encontrei o saplogon.exe. Informe o caminho em Configurar-Automatico.cmd."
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
On Error Resume Next
Set conn = engine.OpenConnection(entry, True)
If Err.Number <> 0 Then
    why = Err.Description: Err.Clear
    Finish 1, "Não consegui abrir a conexão """ & entry & """ do SAP Logon. Confira o nome exato da conexão. " & why
End If
On Error GoTo 0
Set sess = conn.Children.ElementAt(CLng(0))
WaitReady sess
If Not Exists(sess, "wnd[0]/usr/txtRSYST-BNAME") Then
    password = ""
    If Len(CStr(sess.Info.User)) > 0 Then Finish 0, "Sessão SAP aberta."
    Finish 1, "A tela de login do SAP não apareceu."
End If
If Len(client) > 0 And Exists(sess, "wnd[0]/usr/txtRSYST-MANDT") Then sess.findById("wnd[0]/usr/txtRSYST-MANDT").Text = client
sess.findById("wnd[0]/usr/txtRSYST-BNAME").Text = user
sess.findById("wnd[0]/usr/pwdRSYST-BCODE").Text = password
password = ""
If Len(lang) > 0 And Exists(sess, "wnd[0]/usr/txtRSYST-LANGU") Then sess.findById("wnd[0]/usr/txtRSYST-LANGU").Text = lang
sess.findById("wnd[0]").sendVKey 0
WScript.Sleep 800
WaitReady sess

' Senha vencida: o SAP pede uma nova. O robô não troca senha sozinho.
If Exists(sess, "wnd[1]/usr/pwdRSYST-NCODE") Then
    sess.findById("wnd[1]").Close
    Finish 1, "O SAP pediu troca de senha. Troque a senha manualmente e rode Configurar-Automatico.cmd de novo."
End If
' Usuário já logado em outro lugar: continuar sem encerrar as outras sessões.
If Exists(sess, "wnd[1]/usr/radMULTI_LOGON_OPT2") Then
    sess.findById("wnd[1]/usr/radMULTI_LOGON_OPT2").Select
    sess.findById("wnd[1]/tbar[0]/btn[0]").press
    WScript.Sleep 800
    WaitReady sess
End If
' Avisos de sistema (copyright, mensagens) após o login.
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
    bar = ""
    On Error Resume Next
    bar = sess.findById("wnd[0]/sbar").Text
    On Error GoTo 0
    Finish 1, "O SAP recusou o login. " & bar
End If
Finish 0, "Login no SAP feito."
