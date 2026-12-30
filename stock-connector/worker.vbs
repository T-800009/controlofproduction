Option Explicit
Dim fs, req, outputPath, statusPath, cancelPath, errorCode, workerStage, book, excel, stream, exportTrace, selfCheckPath, readCopyPath
Const M_MAT = 0, M_TEXT = 1, M_QTY = 2, M_UNIT = 3, M_STATE = 4, M_MSG = 5, M_TICK = 6, M_NUM = 7, M_POST = 8, M_LIGHT = 9, M_DEPOT = 10, M_PUT = 11, M_LINE = 12, M_POS = 13, M_SHOWN = 14, M_GOT = 15, M_SEEN = 16, M_OPEN = 17, MIGO_ROWS = 5000
Dim migoL(5000, 17), migoSeen, migoCols, migoNames, migoDepots, migoCount, migoDecimal, migoNote, migoStage, migoMode, migoFails, migoSkip, migoAt, migoKeys, migoTwins, migoPath, migoEnd, migoSorts, migoUp, migoMoved, migoChecked, migoSnap, migoFast, migoLit, migoDoubt, migoParser, sapStep, sapTrips
Set fs = CreateObject("Scripting.FileSystemObject")
Set req = CreateObject("Scripting.Dictionary")
Set book = Nothing
Set excel = Nothing
Set stream = Nothing
errorCode = "WORKER_ERROR"
workerStage = ""
exportTrace = ""
selfCheckPath = ""
readCopyPath = ""
On Error Resume Next
Call LoadRequest(WScript.Arguments(0))
outputPath = Param("output", "")
statusPath = Param("status", "")
cancelPath = Param("cancel", "")
Call RunJob
If Err.Number <> 0 Then
    Dim finalError, finalNumber
    finalError = Err.Description
    finalNumber = Err.Number
    Err.Clear
    If LostNumber(finalNumber) Then errorCode = "SAP_LOST": finalError = "A conexão com o servidor do SAP caiu durante a consulta. Os dados anteriores continuam no site; abra o SAP e tente de novo."
    Call Cleanup
    Call Fail(errorCode, finalError, finalNumber)
End If
Call Cleanup
WScript.Quit 0

Sub LoadRequest(path)
    Dim f, lines, line, pos, i
    Set f = fs.OpenTextFile(path, 1, False, -1)
    lines = Split(f.ReadAll, vbCrLf)
    f.Close
    For i = 0 To UBound(lines)
        line = lines(i)
        pos = InStr(line, "=")
        If pos > 0 Then req(Left(line, pos - 1)) = Replace(Replace(Replace(Mid(line, pos + 1), "%0D", vbCr), "%0A", vbLf), "%25", "%")
    Next
End Sub
Function Param(name, fallback)
    If req.Exists(name) Then Param = req(name) Else Param = fallback
End Function
' A conexão com o servidor caiu? O SAP GUI fecha a sessão e nada mais responde nela.
Function SapLost(session)
    Dim user, i
    SapLost = False
    On Error Resume Next
    For i = 1 To 3
        user = ""
        Err.Clear
        user = CStr(session.Info.User)
        If Err.Number <> 0 Then user = ""
        If user <> "" Then Exit For
        WScript.Sleep 500
    Next
    Err.Clear
    SapLost = (user = "")
End Function
Function SapLostText()
    SapLostText = "A conexão com o servidor do SAP caiu às " & Right("0" & Hour(Now), 2) & ":" & Right("0" & Minute(Now), 2) & ", no passo """ & sapStep & """ (" & sapTrips & " idas ao SAP nesta rodada)."
End Function
' Erros do Windows para "o SAP GUI fechou esta sessão".
Function LostNumber(number)
    LostNumber = (number = -2147417848 Or number = -2147023174 Or number = -2147023170 Or number = -2147417851 Or number = 462)
End Function
Sub Cleanup
    On Error Resume Next
    If Not (stream Is Nothing) Then stream.Close
    If Not (book Is Nothing) Then book.Close False
    If Not (excel Is Nothing) Then excel.Quit
    Set stream = Nothing
    Set book = Nothing
    Set excel = Nothing
    If selfCheckPath <> "" Then
        If fs.FileExists(selfCheckPath) Then fs.DeleteFile selfCheckPath, False
    End If
    If readCopyPath <> "" Then
        If fs.FileExists(readCopyPath) Then fs.DeleteFile readCopyPath, True
    End If
End Sub
Sub SaveText(path, value)
    Dim f
    Set f = fs.CreateTextFile(path, True, True)
    f.Write value
    f.Close
End Sub
Function Q(value)
    Dim s, control
    If IsNull(value) Or IsEmpty(value) Then s = "" Else s = CStr(value)
    s = Replace(s, "\", "\\")
    s = Replace(s, Chr(34), "\" & Chr(34))
    s = Replace(s, vbCr, "\r")
    s = Replace(s, vbLf, "\n")
    s = Replace(s, vbTab, "\t")
    s = Replace(s, Chr(8), "\b")
    s = Replace(s, Chr(12), "\f")
    For control = 0 To 31
        s = Replace(s, Chr(control), "\u00" & Right("0" & Hex(control), 2))
    Next
    Q = Chr(34) & s & Chr(34)
End Function
Function J(value)
    If IsNull(value) Or IsEmpty(value) Then
        J = Q("")
    ElseIf VarType(value) = 11 Then
        If value Then J = "true" Else J = "false"
    ElseIf VarType(value) <> 8 And IsNumeric(value) Then
        J = Replace(CStr(value), ",", ".")
    Else
        J = Q(value)
    End If
End Function
Sub Status(message, current, total)
    If statusPath <> "" Then SaveText statusPath, "{""message"":" & Q(message) & ",""current"":" & current & ",""total"":" & total & "}"
End Sub
Sub Fail(code, message, nativeNumber)
    On Error Resume Next
    If outputPath <> "" Then SaveText outputPath, "{""ok"":false,""code"":" & Q(code) & ",""error"":" & Q(message) & ",""stage"":" & Q(workerStage) & ",""nativeNumber"":" & J(nativeNumber) & "}"
    WScript.Quit 1
End Sub
Sub CheckCancel
    If cancelPath <> "" Then
        If fs.FileExists(cancelPath) Then
            errorCode = "CANCELLED"
            Err.Raise vbObjectError + 111, "T800", "Ação cancelada. A planilha anterior foi preservada."
        End If
    End If
End Sub
Sub RunJob
    Dim action, session, shell, voice, voices, i, info
    action = Param("action", "")
    If action = "diagnostics" Then
        CheckTextReader
        SaveText outputPath, "{""ok"":true,""message"":""Leitura local verificada: Windows-1252, UTF-8 e UTF-16.""}"
    ElseIf action = "voice" Then
        On Error Resume Next
        Set voice = CreateObject("SAPI.SpVoice")
        voice.Rate = -2
        voice.Volume = 80
        Set voices = voice.GetVoices("Language=409")
        For i = 0 To voices.Count - 1
            If InStr(LCase(voices.Item(i).GetDescription), "david") > 0 Then
                Set voice.Voice = voices.Item(i)
                Exit For
            End If
        Next
        voice.Speak "I'll be back"
        SaveText outputPath, "{""ok"":true}"
    ElseIf action = "check" Then
        Set session = ConnectSAP()
        info = "SAP conectado"
        On Error Resume Next
        info = "SAP conectado: " & CStr(session.Info.User)
        On Error GoTo 0
        SaveText outputPath, "{""ok"":true,""message"":" & Q(info) & "}"
    ElseIf action = "mb51" Or action = "mb52" Then
        CheckCancel
        Set session = ConnectSAP()
        If action = "mb51" Then QueryMB51 session Else QueryMB52 session
    ElseIf action = "migo-sim" Or action = "migo-post" Then
        CheckCancel
        Set session = ConnectSAP()
        RunMigo session, action
    ElseIf action = "co11n-sim" Or action = "co11n-post" Then
        CheckCancel
        Set session = ConnectSAP()
        RunCo11n session, action = "co11n-post"
    ElseIf action = "email" Then
        CheckCancel
        SendOutlook
    ElseIf action = "inbox" Then
        CheckCancel
        ScanInbox
    ElseIf action = "estorno-sim" Or action = "estorno-post" Then
        CheckCancel
        Set session = ConnectSAP()
        RunReversal session, action
    ElseIf action = "excel" Then
        ImportExcel
    ElseIf action = "saved-report" Then
        ReadSavedReport
    ElseIf action = "file-kind" Then
        FileKinds
    ElseIf action = "file-read" Then
        ReadUserFile
    Else
        errorCode = "UNKNOWN_ACTION"
        Err.Raise vbObjectError + 112, "T800", "Ação local não reconhecida."
    End If
End Sub
Sub ReadSavedReport
    Dim path, source, folder, prefix, extension, fileName, copyPath, value
    source = Param("source", "") : path = Param("file", "")
    errorCode = "SAP_EXPORT_FILE"
    workerStage = "Conferir arquivo salvo de " & source
    If source <> "MB51" And Not IsStockSource(source) Then Err.Raise vbObjectError + 170, "T800", "Relatório salvo não autorizado."
    folder = Param("exportDir", "")
    If folder = "" Or path = "" Then Err.Raise vbObjectError + 171, "T800", "Selecione um arquivo da pasta exportacoes do T-800."
    path = fs.GetAbsolutePathName(path)
    If LCase(fs.GetParentFolderName(path)) <> LCase(fs.GetAbsolutePathName(folder)) Then Err.Raise vbObjectError + 172, "T800", "O arquivo deve estar na pasta exportacoes do T-800."
    If source = "MB51" Then prefix = "mb51_" Else prefix = "mb52_" & source & "_"
    fileName = LCase(fs.GetFileName(path))
    If Left(fileName, Len(prefix)) <> prefix Then Err.Raise vbObjectError + 173, "T800", "O nome do arquivo não corresponde ao relatório selecionado."
    extension = LCase(fs.GetExtensionName(path))
    If extension = "xlsx" Or extension = "xls" Then
        ReadSAPWorkbook path, source
    ElseIf extension = "csv" Or extension = "txt" Then
        copyPath = SnapshotReportFile(path, source)
        workerStage = "Ler arquivo salvo de " & source
        value = ReadSAPText(copyPath)
        If extension = "csv" Then
            If Left(value, 5) <> "sep=;" Then Err.Raise vbObjectError + 174, "T800", "Selecione o CSV gerado pelo T-800 ou o Excel exportado do SAP."
            SaveText outputPath, "{""ok"":true,""source"":" & Q(source) & ",""format"":""saved-csv"",""exportFile"":" & Q(path) & ",""text"":" & Q(value) & "}"
        Else
            SaveText outputPath, "{""ok"":true,""source"":" & Q(source) & ",""format"":""sap-text"",""exportFile"":" & Q(path) & ",""text"":" & Q(value) & "}"
        End If
    Else
        Err.Raise vbObjectError + 175, "T800", "Use XLSX, XLS, CSV ou TXT exportado pelo T-800."
    End If
End Sub
Function SnapshotReportFile(path, source)
    Dim attempt, size, stamp, original, copied, copyNumber, lastNumber
    workerStage = "Preparar leitura do arquivo salvo de " & source
    errorCode = "SAP_EXPORT_READ"
    If Not fs.FileExists(path) Then Err.Raise vbObjectError + 176, "T800", "Não encontrei o arquivo salvo. Abra Arquivos exportados > Abrir pasta para conferir."
    readCopyPath = outputPath & ".read." & LCase(fs.GetExtensionName(path))
    If fs.FileExists(readCopyPath) Then
        readCopyPath = ""
        Err.Raise vbObjectError + 177, "T800", "O arquivo temporário desta tarefa já existe. Inicie outra tentativa."
    End If
    lastNumber = 0
    For attempt = 1 To 30
        CheckCancel
        Status "Preparando leitura de " & source & " (" & attempt & "/30)...", 0, 0
        Set original = fs.GetFile(path)
        size = original.Size : stamp = original.DateLastModified
        If size > 41943040 Then Err.Raise vbObjectError + 178, "T800", "O arquivo ultrapassa 40 MB. Nenhum dado foi enviado."
        If size >= 8 Then
            ' Copy only this known export to a private task file. Do not close
            ' user workbooks, change permissions or force access to a busy file.
            On Error Resume Next
            fs.CopyFile path, readCopyPath, False
            copyNumber = Err.Number
            Err.Clear
            On Error GoTo 0
            If copyNumber = 0 Then
                Set original = fs.GetFile(path) : Set copied = fs.GetFile(readCopyPath)
                If copied.Size = size And original.Size = size And original.DateLastModified = stamp Then
                    TraceExport "Cópia de leitura estável: " & source & " | " & size & " bytes"
                    SnapshotReportFile = readCopyPath
                    Exit Function
                End If
            Else
                lastNumber = copyNumber
            End If
            If fs.FileExists(readCopyPath) Then fs.DeleteFile readCopyPath, True
        End If
        If attempt < 30 Then WScript.Sleep 1000
    Next
    Err.Raise vbObjectError + 179, "T800", "O arquivo salvo ainda está ocupado, indisponível ou em gravação. Feche somente a planilha exportada se ela estiver aberta no Excel e use Arquivos exportados > Enviar arquivo salvo. O original foi mantido. Nenhum dado foi enviado. Código de leitura: " & lastNumber & "."
End Function
' O que há numa janela do SAP: free (pronta), login (ninguém entrou), busy, other (em outra transação) ou dead (caiu).
Function SapWindow(candidate)
    Dim busy, user, transaction
    SapWindow = "dead"
    On Error Resume Next
    ' Reading Info before Busy can block while SAP is waiting for the server.
    busy = True
    busy = candidate.Busy
    If Err.Number <> 0 Then Err.Clear: Exit Function
    If busy Then SapWindow = "busy": Exit Function
    user = "": transaction = ""
    user = Trim(CStr(candidate.Info.User))
    transaction = UCase(CStr(candidate.Info.Transaction))
    If Err.Number <> 0 Then Err.Clear: Exit Function
    ' Sem usuário é a tela de login: ela também responde S000 e já foi confundida com a tela inicial.
    If user = "" Then SapWindow = "login": Exit Function
    SapWindow = "other"
    If transaction = "" Or transaction = "SESSION_MANAGER" Or transaction = "SMEN" Or transaction = "S000" Or transaction = "MB51" Or transaction = "MB52" Then SapWindow = "free"
End Function
' O SAP diz que o servidor desta conexão não aceita script.
Function SapBlocks(connection)
    SapBlocks = False
    On Error Resume Next
    SapBlocks = CBool(connection.DisabledByServer)
    If Err.Number <> 0 Then SapBlocks = False
    Err.Clear
End Function
Function SapCount(list)
    SapCount = 0
    On Error Resume Next
    SapCount = list.Children.Count
    If Err.Number <> 0 Then SapCount = 0
    Err.Clear
End Function
Function SapItem(list, index)
    Set SapItem = Nothing
    On Error Resume Next
    ' SAP requires a Long passed by value, not a loop Variant by reference.
    Set SapItem = list.Children.ElementAt(CLng(index))
    Err.Clear
End Function
Function ConnectSAP()
    Dim sap, application, connection, candidate, chosen, c, s, total, attempt, state, seen
    Set chosen = Nothing
    On Error Resume Next
    Set sap = GetObject("SAPGUI")
    If Err.Number <> 0 Then
        Err.Clear
        On Error GoTo 0
        errorCode = "SAP_NOT_FOUND"
        Err.Raise vbObjectError + 101, "T800", "Abra o SAP GUI, entre normalmente e deixe uma sessão na tela inicial."
    End If
    Set application = sap.GetScriptingEngine
    If Err.Number <> 0 Then
        Err.Clear
        On Error GoTo 0
        errorCode = "SCRIPTING_DISABLED"
        Err.Raise vbObjectError + 102, "T800", "O SAP GUI Scripting não está disponível nesta sessão. Verifique a permissão com o suporte SAP."
    End If
    On Error GoTo 0
    ' Olha todas as janelas: tela de login e conexão caída não valem, mesmo que venham primeiro.
    For attempt = 1 To 20
        seen = ""
        For c = 0 To SapCount(application) - 1
            CheckCancel
            Set connection = SapItem(application, c)
            If Not (connection Is Nothing) Then
                total = SapCount(connection)
                If total = 0 Then
                    If SapBlocks(connection) Then seen = seen & " blocked" Else seen = seen & " empty"
                End If
                For s = 0 To total - 1
                    Set candidate = SapItem(connection, s)
                    state = "dead"
                    If Not (candidate Is Nothing) Then state = SapWindow(candidate)
                    seen = seen & " " & state
                    If state = "free" Then Set chosen = candidate: Exit For
                Next
            End If
            If Not (chosen Is Nothing) Then Exit For
        Next
        If Not (chosen Is Nothing) Then Exit For
        ' Só espera se a sua sessão estiver ocupada.
        If InStr(seen, "busy") = 0 Then Exit For
        WScript.Sleep 500
    Next
    If chosen Is Nothing Then
        errorCode = "SAP_SESSION_BUSY"
        If InStr(seen, "other") > 0 Then Err.Raise vbObjectError + 103, "T800", "Deixe uma sessão SAP na tela inicial, MB51 ou MB52. O T-800 preserva sessões em outras transações."
        If InStr(seen, "busy") > 0 Then Err.Raise vbObjectError + 103, "T800", "O SAP está ocupado. Espere a tela terminar, ou feche a janela que ele abriu, e tente de novo."
        If InStr(seen, "login") > 0 Then errorCode = "SAP_LOGIN": Err.Raise vbObjectError + 103, "T800", "O SAP está na tela de login. Entre com o seu usuário e tente de novo: o robô usa a sessão que você abrir."
        If InStr(seen, "dead") > 0 Then errorCode = "SAP_LOST": Err.Raise vbObjectError + 103, "T800", "A conexão com o SAP caiu. Feche o aviso, entre de novo no SAP e tente outra vez."
        If InStr(seen, "blocked") > 0 Then errorCode = "SAP_BLOCKED": Err.Raise vbObjectError + 103, "T800", "O SAP respondeu que o script está desligado neste servidor (sapgui/user_scripting). Clique em Testar SAP na janela do robô e mande o resultado para a TI."
        If InStr(seen, "empty") > 0 Then errorCode = "SAP_NO_WINDOW": Err.Raise vbObjectError + 103, "T800", "O SAP está aberto, mas não entregou a tela ao robô. Clique em Testar SAP na janela do robô."
        errorCode = "SAP_NOT_FOUND"
        Err.Raise vbObjectError + 101, "T800", "Abra o SAP, entre com o seu usuário e deixe uma sessão na tela inicial."
    End If
    Set ConnectSAP = chosen
End Function
Sub WaitReady(session)
    Dim count
    For count = 1 To 300
        CheckCancel
        If Not session.Busy Then
            sapTrips = sapTrips + 1
            ' Depois de uma ida ao SAP, a foto da lista da MIGO não vale mais.
            If IsObject(migoSnap) Then migoSnap.RemoveAll
            Exit Sub
        End If
        WScript.Sleep 200
    Next
    errorCode = "SAP_TIMEOUT"
    Err.Raise vbObjectError + 104, "T800", "O SAP está ocupado há mais de 60 segundos. Aguarde a tela terminar e tente novamente."
End Sub
Sub Transaction(session, name)
    WaitReady session
    session.findById("wnd[0]/tbar[0]/okcd").Text = "/n" & name
    session.findById("wnd[0]").sendVKey 0
    WScript.Sleep 400
    WaitReady session
End Sub
Sub Put(session, id, value, required)
    On Error Resume Next
    session.findById(id).Text = value
    If Err.Number <> 0 Then
        Err.Clear
        If required Then
            On Error GoTo 0
            errorCode = "SAP_LAYOUT"
            Err.Raise vbObjectError + 105, "T800", "O campo " & id & " não apareceu. Confira a transação e a variante selecionada."
        End If
    End If
    On Error GoTo 0
End Sub
Function SafeControl(session, path)
    Dim control
    Set control = Nothing
    On Error Resume Next
    Err.Clear
    Set control = session.findById(path)
    If Err.Number <> 0 Then Set control = Nothing
    Err.Clear
    On Error GoTo 0
    Set SafeControl = control
End Function
Function IsReadableGrid(control)
    Dim kind, subtype, rows, columns
    IsReadableGrid = False
    If control Is Nothing Then Exit Function
    kind = "" : subtype = ""
    On Error Resume Next
    Err.Clear
    kind = LCase(CStr(control.Type))
    subtype = LCase(CStr(control.SubType))
    Err.Clear
    ' SAP GUI exposes ALV controls as GuiShell / GridView as well as GuiGridView.
    ' GuiTableControl, trees and picture shells must never be read as a grid.
    If kind = "guigridview" Or (kind = "guishell" And subtype = "gridview") Then
        rows = CLng(control.RowCount)
        columns = CLng(control.ColumnCount)
        If Err.Number = 0 Then IsReadableGrid = (rows >= 0 And columns > 0)
    End If
    Err.Clear
    On Error GoTo 0
End Function
Function ProbeGrid(session, path)
    Dim grid
    Set grid = SafeControl(session, path)
    If Not IsReadableGrid(grid) Then Set grid = Nothing
    Set ProbeGrid = grid
End Function
Function FindChildGrid(control, depth, ByRef visited)
    Dim child, found, i, count
    Set FindChildGrid = Nothing
    If control Is Nothing Then Exit Function
    If depth > 20 Or visited >= 1200 Then Exit Function
    CheckCancel
    visited = visited + 1
    If IsReadableGrid(control) Then
        Set FindChildGrid = control
        Exit Function
    End If
    On Error Resume Next
    Err.Clear
    count = control.Children.Count
    If Err.Number <> 0 Then Err.Clear : Exit Function
    On Error GoTo 0
    For i = 0 To count - 1
        Set child = Nothing
        Set found = Nothing
        On Error Resume Next
        Err.Clear
        Set child = control.Children.ElementAt(CLng(i))
        If Err.Number <> 0 Then Set child = Nothing
        Err.Clear
        On Error GoTo 0
        If Not (child Is Nothing) Then
            Set found = FindChildGrid(child, depth + 1, visited)
            If Not (found Is Nothing) Then
                Set FindChildGrid = found
                Exit Function
            End If
        End If
    Next
End Function
Function ReportProblem(session)
    Dim active, bar, kind, message
    ReportProblem = ""
    Set active = Nothing
    Set bar = SafeControl(session, "wnd[0]/sbar")
    On Error Resume Next
    Err.Clear
    Set active = session.ActiveWindow
    If Not (active Is Nothing) Then
        If active.Type = "GuiModalWindow" Then
            ReportProblem = "Há uma janela de confirmação ou seleção aberta no SAP. Confira essa janela antes de executar novamente."
        End If
    End If
    If Not (bar Is Nothing) Then
        kind = bar.MessageType
        message = bar.Text
        If kind = "E" Or kind = "A" Then ReportProblem = "O SAP interrompeu o relatório: " & message
    End If
    Err.Clear
    On Error GoTo 0
End Function
Sub DescribeControl(control, depth, ByRef visited, ByRef description)
    On Error Resume Next
    Dim id, kind, subtype, count, i, child, label
    If control Is Nothing Then Exit Sub
    If depth > 20 Or visited >= 500 Then Exit Sub
    visited = visited + 1
    id = "" : kind = "" : subtype = "" : count = 0
    Err.Clear
    id = CStr(control.Id)
    kind = CStr(control.Type)
    subtype = CStr(control.SubType)
    Err.Clear
    label = ""
    If kind = "GuiMenu" Or kind = "GuiRadioButton" Or kind = "GuiButton" Then label = ControlLabel(control)
    description = description & id & " | " & kind & " | " & subtype & " | " & label & vbCrLf
    count = control.Children.Count
    If Err.Number <> 0 Then Err.Clear : Exit Sub
    For i = 0 To count - 1
        Set child = Nothing
        Set child = control.Children.ElementAt(CLng(i))
        If Err.Number = 0 Then DescribeControl child, depth + 1, visited, description
        Err.Clear
    Next
End Sub
Sub WriteSAPDiagnostic(session)
    On Error Resume Next
    Dim description, visited, control, path, bar
    path = Param("diagnostic", "")
    If path = "" Then Exit Sub
    description = "T-800 1.2.12 - diagnóstico da estrutura SAP" & vbCrLf & _
        "Data local: " & CStr(Now) & vbCrLf & _
        "Consulta: " & Param("action", "") & " / " & Param("depot", "") & vbCrLf & _
        "Etapa: " & workerStage & vbCrLf & _
        "Identificadores, tipos e rótulos de menus/botões. Sem valores das células ou token." & vbCrLf & vbCrLf
    description = description & "EXPORTAÇÃO" & vbCrLf & exportTrace & vbCrLf
    Set bar = SafeControl(session, "wnd[0]/sbar")
    If Not (bar Is Nothing) Then
        description = description & "Mensagem SAP: " & CStr(bar.MessageType) & " / " & CStr(bar.MessageId) & " / " & CStr(bar.MessageNumber) & vbCrLf
        description = description & CStr(bar.Text) & vbCrLf & vbCrLf
    End If
    Err.Clear
    visited = 0
    description = description & "MENU DO RELATÓRIO" & vbCrLf
    Set control = SafeControl(session, "wnd[0]/mbar")
    DescribeControl control, 0, visited, description
    description = description & vbCrLf & "CONTROLES" & vbCrLf
    visited = 0
    Set control = SafeControl(session, "wnd[0]")
    DescribeControl control, 0, visited, description
    ' Large reports must not exhaust the traversal budget before the dialog.
    visited = 0
    Set control = SafeControl(session, "wnd[1]")
    DescribeControl control, 0, visited, description
    SaveText path, description
    Err.Clear
End Sub
Sub TraceExport(message)
    exportTrace = exportTrace & CStr(Now) & " | " & message & vbCrLf
    If Len(exportTrace) > 16000 Then exportTrace = Right(exportTrace, 16000)
End Sub
Sub SelectFlatMB52(session)
    ' Select a display mode only when its actual visible label is recognized.
    ' Never alter SAP customizing or any posting/stock control.
    Dim control, visited
    visited = 0
    Set control = FindFlatOption(SafeControl(session, "wnd[0]/usr"), 0, visited)
    If control Is Nothing Then Exit Sub
    On Error Resume Next
    control.Select
    Err.Clear
    On Error GoTo 0
End Sub
Function FindFlatOption(control, depth, ByRef visited)
    Dim kind, label, count, i, child, found
    Set FindFlatOption = Nothing
    If control Is Nothing Then Exit Function
    If depth > 12 Or visited >= 500 Then Exit Function
    visited = visited + 1
    kind = "" : label = ""
    On Error Resume Next
    kind = CStr(control.Type)
    If kind = "GuiRadioButton" Then label = Normal(control.Text)
    Err.Clear
    On Error GoTo 0
    If kind = "GuiRadioButton" Then
        If label = "nonhierarchicalrepresentation" Or label = "nonhierarchicaldisplay" Or label = "representacaonaohierarquica" Or label = "exibicaonaohierarquica" Then
            Set FindFlatOption = control
            Exit Function
        End If
    End If
    On Error Resume Next
    count = control.Children.Count
    If Err.Number <> 0 Then Err.Clear : Exit Function
    On Error GoTo 0
    For i = 0 To count - 1
        Set child = Nothing
        On Error Resume Next
        Set child = control.Children.ElementAt(CLng(i))
        If Err.Number <> 0 Then Set child = Nothing
        Err.Clear
        On Error GoTo 0
        Set found = FindFlatOption(child, depth + 1, visited)
        If Not (found Is Nothing) Then Set FindFlatOption = found : Exit Function
    Next
End Function
Function WaitGrid(session)
    Dim count, paths, path, grid, visited, msg, problem
    paths = Array("wnd[0]/usr/cntlGRID1/shellcont/shell", "wnd[0]/usr/cntlCONTAINER/shellcont/shell", "wnd[0]/usr/cntlRESULT_LIST/shellcont/shell", "wnd[0]/usr/cntlGRID1/shellcont/shell/shellcont[1]/shell")
    Status "Aguardando a tabela do relatório SAP...", 0, 0
    For count = 1 To 150
        CheckCancel
        WaitReady session
        problem = ReportProblem(session)
        If problem <> "" Then
            WriteSAPDiagnostic session
            errorCode = "SAP_REPORT_BLOCKED"
            Err.Raise vbObjectError + 106, "T800", problem & " Abra Diagnóstico do relatório em Conexões para ver os detalhes técnicos."
        End If
        For Each path In paths
            Set grid = ProbeGrid(session, path)
            If Not (grid Is Nothing) Then Set WaitGrid = grid : Exit Function
        Next
        If count = 1 Or count Mod 15 = 0 Then
            visited = 0
            Set grid = FindChildGrid(SafeControl(session, "wnd[0]/usr"), 0, visited)
            If Not (grid Is Nothing) Then Set WaitGrid = grid : Exit Function
        End If
        WScript.Sleep 300
    Next
    msg = ""
    On Error Resume Next
    msg = session.findById("wnd[0]/sbar").Text
    On Error GoTo 0
    WriteSAPDiagnostic session
    errorCode = "SAP_NO_GRID"
    Err.Raise vbObjectError + 106, "T800", "A conexão SAP está ativa, mas o relatório não apresentou uma tabela ALV legível. Se a MB52 estiver em lista hierárquica/clássica, esse formato precisa ser identificado antes da leitura. Em Conexões, abra Diagnóstico do relatório e envie o arquivo junto com uma captura do relatório aberto no SAP. Os dados desta consulta não foram enviados. " & msg
End Function
Sub QueryMB52(session)
    Dim depot
    depot = Param("depot", "")
    If depot <> "7000" And depot <> "7001" And depot <> "2000" And depot <> "1500" Then Err.Raise vbObjectError + 107, "T800", "Depósito não autorizado."
    Status "Abrindo a MB52 do depósito " & depot & "...", 0, 0
    workerStage = "Preparar filtros da MB52 " & depot
    Transaction session, "MB52"
    ClearSelectionField session, "MATNR", "Material"
    ClearSelectionField session, "WERKS", "Centro"
    ClearSelectionField session, "LGORT", "Depósito"
    SetSelectionRange session, "WERKS", Param("plant", "BR02"), ""
    SetSelectionRange session, "LGORT", depot, ""
    Put session, "wnd[0]/usr/ctxtP_VARI", Param("variant", "/LUIS"), True
    VerifySelectionRange session, "MATNR", "", ""
    VerifySelectionRange session, "LGORT", depot, ""
    session.findById("wnd[0]/tbar[1]/btn[8]").press
    ExportSAPWorkbook session, depot
End Sub
Function OpenSelection(session, field)
    Dim button, modal, tabs
    Set button = SafeControl(session, "wnd[0]/usr/btn%_" & field & "_%_APP_%-VALU_PUSH")
    If button Is Nothing Then ExportIssue session, "SAP_SELECTION", "Não encontrei a seleção múltipla de " & field & ". A consulta não foi executada."
    button.press
    WaitReady session
    Set modal = session.ActiveWindow
    If modal.Type <> "GuiModalWindow" Then ExportIssue session, "SAP_SELECTION", "A seleção múltipla de " & field & " não abriu."
    Set tabs = SafeControl(session, CStr(modal.Id) & "/usr/tabsTAB_STRIP")
    If tabs Is Nothing Then ExportIssue session, "SAP_SELECTION", "O SAP abriu uma janela diferente da seleção múltipla de " & field & ". Confira essa janela."
    Set OpenSelection = modal
End Function
Sub ClearSelectionValues(session, modal)
    Dim button, visited
    visited = 0
    Set button = FindExportControl(modal, "clear-selection", 0, visited)
    If button Is Nothing Then ExportIssue session, "SAP_SELECTION", "Não identifiquei Eliminar toda a seleção. A consulta parou para não reutilizar filtros antigos."
    button.press
    WaitReady session
    If CStr(session.ActiveWindow.Id) <> CStr(modal.Id) Then ExportIssue session, "SAP_SELECTION", "O SAP pediu uma confirmação ao limpar os filtros. Confira essa janela diretamente no SAP."
End Sub
Sub ApplySelection(session, modal)
    Dim button
    Set button = SafeControl(session, CStr(modal.Id) & "/tbar[0]/btn[8]")
    If button Is Nothing Then ExportIssue session, "SAP_SELECTION", "Não encontrei o botão para transferir a seleção."
    button.press
    WaitReady session
    If session.ActiveWindow.Type <> "GuiMainWindow" Then ExportIssue session, "SAP_SELECTION", "A seleção múltipla não foi confirmada pelo SAP."
End Sub
Sub ClearSelectionField(session, field, label)
    Dim modal
    ' Delete the entire selection: single values, ranges and exclusions.
    ' Clearing LOW/HIGH alone leaves hidden restrictions from previous queries.
    Status "Limpando " & label & ", incluindo seleções múltiplas...", 0, 0
    Set modal = OpenSelection(session, field)
    ClearSelectionValues session, modal
    ApplySelection session, modal
    SetSelectionRange session, field, "", ""
End Sub
' Campos que o SAP preenche sozinho pela memória de parâmetros (ex.: a MIGO grava
' o último documento de material em MBLNR/MJAHR). Limpa se o campo existir na tela.
Sub ClearOptionalField(session, field, label)
    Dim button, modal, kind, low, high
    Set button = SafeControl(session, "wnd[0]/usr/btn%_" & field & "_%_APP_%-VALU_PUSH")
    If button Is Nothing Then
        Set low = SafeControl(session, "wnd[0]/usr/txt" & field & "-LOW")
        If low Is Nothing Then Set low = SafeControl(session, "wnd[0]/usr/ctxt" & field & "-LOW")
        If low Is Nothing Then Exit Sub
    Else
        Status "Limpando " & label & " (valor deixado pela MIGO/SAP)...", 0, 0
        Set modal = OpenSelection(session, field)
        ClearSelectionValues session, modal
        ApplySelection session, modal
    End If
    For Each kind In Array("txt", "ctxt")
        Put session, "wnd[0]/usr/" & kind & field & "-LOW", "", False
        Put session, "wnd[0]/usr/" & kind & field & "-HIGH", "", False
    Next
    For Each kind In Array("txt", "ctxt")
        Set low = SafeControl(session, "wnd[0]/usr/" & kind & field & "-LOW")
        Set high = SafeControl(session, "wnd[0]/usr/" & kind & field & "-HIGH")
        If Not low Is Nothing Then
            If Trim(CStr(low.Text)) <> "" Then ExportIssue session, "SAP_SELECTION", "O SAP manteve um valor em " & label & ". A consulta não foi executada."
        End If
        If Not high Is Nothing Then
            If Trim(CStr(high.Text)) <> "" Then ExportIssue session, "SAP_SELECTION", "O SAP manteve um valor em " & label & ". A consulta não foi executada."
        End If
    Next
End Sub
Sub SetSelectionRange(session, field, lower, upper)
    Put session, "wnd[0]/usr/ctxt" & field & "-LOW", lower, True
    Put session, "wnd[0]/usr/ctxt" & field & "-HIGH", upper, True
    VerifySelectionRange session, field, lower, upper
End Sub
Sub VerifySelectionRange(session, field, lower, upper)
    Dim low, high
    Set low = SafeControl(session, "wnd[0]/usr/ctxt" & field & "-LOW")
    Set high = SafeControl(session, "wnd[0]/usr/ctxt" & field & "-HIGH")
    If low Is Nothing Or high Is Nothing Then ExportIssue session, "SAP_SELECTION", "Não consegui conferir os campos de " & field & ". A consulta não foi executada."
    If Trim(CStr(low.Text)) <> lower Or Trim(CStr(high.Text)) <> upper Then ExportIssue session, "SAP_SELECTION", "O SAP não confirmou os filtros de " & field & ". A consulta não foi executada."
End Sub
' Outro programa (Excel, Teams, histórico do Windows) pode segurar a área de transferência por
' um instante. Tenta algumas vezes e, se o apoio não conseguir, usa o clip.exe do próprio Windows.
Function CopyOrders(shell)
    Dim i, code, f, text, plain
    CopyOrders = False
    For i = 1 To 6
        code = -1
        On Error Resume Next
        code = shell.Run(Chr(34) & Param("exe", "") & Chr(34) & " --clipboard " & Chr(34) & Param("ordersFile", "") & Chr(34), 0, True)
        Err.Clear
        On Error GoTo 0
        If code = 0 Then CopyOrders = True: Exit Function
        CheckCancel
        WScript.Sleep 700
    Next
    plain = Param("ordersFile", "") & ".txt"
    Set f = fs.OpenTextFile(Param("ordersFile", ""), 1, False, -1)
    text = f.ReadAll
    f.Close
    Set f = fs.CreateTextFile(plain, True, False)
    f.Write text
    f.Close
    For i = 1 To 4
        code = -1
        On Error Resume Next
        code = shell.Run("%ComSpec% /c clip < " & Chr(34) & plain & Chr(34), 0, True)
        Err.Clear
        On Error GoTo 0
        If code = 0 Then CopyOrders = True: Exit For
        WScript.Sleep 700
    Next
    On Error Resume Next
    fs.DeleteFile plain, True
    Err.Clear
End Function
' Coloca as OPs do BOM × OP na seleção múltipla do campo Ordem e confere no SAP que
' elas entraram. Se outro programa mexeu na área de transferência, tenta mais uma vez;
' sem as OPs certas a consulta não roda.
Sub PasteOrders(session)
    Dim shell, modal, attempt, shown
    Set shell = CreateObject("WScript.Shell")
    For attempt = 1 To 2
        Set modal = OpenSelection(session, "AUFNR")
        ClearSelectionValues session, modal
        If Not CopyOrders(shell) Then Err.Raise vbObjectError + 109, "T800", "Não consegui copiar as OPs para a área de transferência, mesmo tentando várias vezes. Feche o Excel e outros programas que copiam e tente novamente."
        session.findById(CStr(modal.Id) & "/tbar[0]/btn[24]").press
        WaitReady session
        ApplySelection session, modal
        If OrdersEntered(session, shown) Then Exit Sub
    Next
    ExportIssue session, "SAP_SELECTION", "As OPs do BOM × OP não entraram no campo Ordem da MB51 (ficou """ & shown & """). A consulta não foi executada."
End Sub
' Depois da seleção múltipla, o campo Ordem mostra a primeira OP da lista.
Function OrdersEntered(session, ByRef shown)
    Dim low, f, text
    OrdersEntered = True: shown = ""
    Set low = SafeControl(session, "wnd[0]/usr/ctxtAUFNR-LOW")
    If low Is Nothing Then Exit Function
    shown = Trim(CStr(low.Text))
    Do While Left(shown, 1) = "0"
        shown = Mid(shown, 2)
    Loop
    Set f = fs.OpenTextFile(Param("ordersFile", ""), 1, False, -1)
    text = vbLf & Replace(f.ReadAll, vbCr, "") & vbLf
    f.Close
    OrdersEntered = (shown <> "" And InStr(text, vbLf & shown & vbLf) > 0)
End Function
Sub QueryMB51(session)
    If Not fs.FileExists(Param("ordersFile", "")) Then Err.Raise vbObjectError + 108, "T800", "O site não enviou as OPs do BOM × OP para a MB51."
    Status "Preparando a MB51 com as OPs do BOM × OP...", 0, 0
    workerStage = "Preparar filtros da MB51"
    Transaction session, "MB51"
    ClearSelectionField session, "MATNR", "Material"
    ClearSelectionField session, "BUDAT", "Data de lançamento"
    ClearSelectionField session, "WERKS", "Centro"
    ClearSelectionField session, "LGORT", "Depósito"
    ClearSelectionField session, "BWART", "Tipo de movimento"
    ' A MIGO deixa o último documento de material no MBLNR (e o ano no MJAHR):
    ' sem limpar, a MB51 traria só aquele documento.
    ClearOptionalField session, "MBLNR", "Documento de material (MBLNR)"
    ClearOptionalField session, "MJAHR", "Ano do documento (MJAHR)"
    SetSelectionRange session, "WERKS", Param("plant", "BR02"), ""
    ' MB51 must include consumption/reversals from every storage location.
    ' ClearSelectionField above already removed LGORT values/ranges/exclusions.
    Put session, "wnd[0]/usr/ctxtAUFNR-LOW", "", False
    Put session, "wnd[0]/usr/ctxtAUFNR-HIGH", "", False
    SetSelectionRange session, "BWART", "261", "262"
    Put session, "wnd[0]/usr/ctxtALV_DEF", Param("variant", "//CYC"), True
    PasteOrders session
    VerifySelectionRange session, "MATNR", "", ""
    VerifySelectionRange session, "BUDAT", "", ""
    VerifySelectionRange session, "WERKS", Param("plant", "BR02"), ""
    VerifySelectionRange session, "LGORT", "", ""
    workerStage = "Consultar MB51 de todos os depósitos, sem material nem data"
    Status "Consultando a MB51: só as OPs do BOM × OP, todos os depósitos...", 0, 0
    session.findById("wnd[0]/tbar[1]/btn[8]").press
    ExportSAPWorkbook session, "MB51"
End Sub
Sub ExportGrid(session, headers, fields, required, source)
    Dim grid, count, visible, i, c, value, line, title, first
    Set grid = WaitGrid(session)
    count = CLng(grid.RowCount)
    If count < 1 Then
        errorCode = "SAP_EMPTY"
        Err.Raise vbObjectError + 110, "T800", "O SAP não retornou linhas para esses filtros. A planilha anterior foi preservada."
    End If
    If count > 200000 Or (count + 1) * (UBound(fields) + 1) > 2000000 Then Err.Raise vbObjectError + 113, "T800", "O relatório é muito grande. Refine o período ou a lista de OPs."
    visible = 50
    On Error Resume Next
    visible = CLng(grid.VisibleRowCount)
    If Err.Number <> 0 Or visible < 1 Then visible = 50
    Err.Clear
    On Error GoTo 0
    Set stream = fs.CreateTextFile(outputPath & ".partial", True, True)
    stream.Write "{""ok"":true,""source"":" & Q(source) & ",""sheet"":" & Q(source) & ",""rows"":["
    line = "["
    For c = 0 To UBound(headers)
        If c > 0 Then line = line & ","
        line = line & Q(headers(c))
    Next
    stream.Write line & "]"
    For i = 0 To count - 1
        If i Mod visible = 0 Then
            CheckCancel
            On Error Resume Next
            first = i
            If first > count - visible Then first = count - visible
            If first < 0 Then first = 0
            grid.FirstVisibleRow = CLng(first)
            Err.Clear
            On Error GoTo 0
            WScript.Sleep 15
        End If
        line = ",["
        For c = 0 To UBound(fields)
            value = ""
            On Error Resume Next
            value = grid.GetCellValue(CLng(i), CStr(fields(c)))
            If Err.Number <> 0 Then
                Err.Clear
                If required(c) Then
                    On Error GoTo 0
                    errorCode = "SAP_COLUMNS"
                    Err.Raise vbObjectError + 114, "T800", "A variante não trouxe a coluna " & fields(c) & " (" & headers(c) & "). Confira o layout do relatório."
                End If
            End If
            On Error GoTo 0
            If fields(c) = "MATNR" Or fields(c) = "AUFNR" Or fields(c) = "MENGE" Or fields(c) = "BWART" Or fields(c) = "MEINS" Or fields(c) = "WERKS" Or fields(c) = "LABST" Or fields(c) = "SALK3" Then
                If Len(Trim(CStr(value))) = 0 Then
                    errorCode = "SAP_BLANK_FIELD"
                    Err.Raise vbObjectError + 115, "T800", "A linha " & (i + 1) & " está sem " & headers(c) & ". Confira a variante e atualize novamente."
                End If
            End If
            If c > 0 Then line = line & ","
            line = line & Q(value)
        Next
        stream.Write line & "]"
        If i Mod 500 = 0 Then Status "Lendo " & source & ": " & (i + 1) & " de " & count & " linhas...", i + 1, count
    Next
    stream.Write "]}"
    stream.Close
    Set stream = Nothing
    If fs.FileExists(outputPath) Then fs.DeleteFile outputPath, True
    fs.MoveFile outputPath & ".partial", outputPath
    Status "Consulta concluída.", count, count
End Sub
' Export flow recorded by the user in Script1(4).vbs.
' No SendKeys, process termination, security setting changes or blind confirmations.
Function IsStockSource(source)
    IsStockSource = (source = "7000" Or source = "7001" Or source = "2000" Or source = "1500")
End Function
Function StockHeaderRow(sheet)
    Dim rows, cols, values, r, c, s, mat, plant, depot, unit, qty
    StockHeaderRow = 0
    rows = sheet.UsedRange.Rows.Count : cols = sheet.UsedRange.Columns.Count
    If rows > 60 Then rows = 60
    If cols > 100 Then cols = 100
    If rows < 2 Or cols < 5 Then Exit Function
    values = sheet.Range(sheet.Cells(sheet.UsedRange.Row, sheet.UsedRange.Column), sheet.Cells(sheet.UsedRange.Row + rows - 1, sheet.UsedRange.Column + cols - 1)).Value2
    If Not IsArray(values) Then Exit Function
    For r = 1 To rows
        mat = False : plant = False : depot = False : unit = False : qty = False
        For c = 1 To cols
            If VarType(values(r,c)) <> vbError Then
                s = Normal(values(r,c))
                If s = "material" Or s = "matnr" Or s = "codigomaterial" Or s = "codigosap" Then mat = True
                If s = "centro" Or s = "cen" Or s = "plant" Or s = "werks" Then plant = True
                If s = "deposito" Or s = "dep" Or s = "storagelocation" Or s = "lgort" Then depot = True
                If s = "umbasica" Or s = "umb" Or s = "unidadebasica" Or s = "unidmedidabasica" Or s = "unidadedemedidabasica" Or s = "baseunitofmeasure" Or s = "baseunit" Or s = "meins" Then unit = True
                If s = "utilizacaolivre" Or s = "livreutilizacao" Or s = "unrestricted" Or s = "unrestricteduse" Or s = "unrestrictedusestock" Or s = "labst" Then qty = True
            End If
        Next
        If mat And plant And depot And unit And qty Then StockHeaderRow = r : Exit Function
    Next
End Function
Function FindStockSheet(workbook)
    Dim sheet, chosen, count
    Set chosen = Nothing : count = 0
    For Each sheet In workbook.Worksheets
        If StockHeaderRow(sheet) > 0 Then
            count = count + 1
            Set chosen = sheet
        End If
    Next
    If count <> 1 Then Set chosen = Nothing
    Set FindStockSheet = chosen
End Function
Sub ExportIssue(session, code, message)
    WriteSAPDiagnostic session
    errorCode = code
    Err.Raise vbObjectError + 142, "T800", message & " Nenhum dado desta consulta foi enviado ao Sheets."
End Sub
Sub WriteWorkbookResult(workbook, sheet, source, exportFile)
    Dim values, rows, cols, r, c, line
    rows = sheet.UsedRange.Rows.Count : cols = sheet.UsedRange.Columns.Count
    If rows < 2 Or cols < 5 Or rows * CDbl(cols) > 2000000 Then
        errorCode = "SAP_EXPORT_SIZE"
        Err.Raise vbObjectError + 143, "T800", "A exportação está vazia ou ultrapassa 2 milhões de células. Confira os filtros e a área usada do relatório."
    End If
    values = sheet.UsedRange.Value2
    If Not IsArray(values) Then Err.Raise vbObjectError + 144, "T800", "A exportação não contém uma tabela."
    Set stream = fs.CreateTextFile(outputPath & ".partial", True, True)
    stream.Write "{""ok"":true,""source"":" & Q(source) & ",""sheet"":" & Q(sheet.Name) & ",""exportFile"":" & Q(exportFile)
    stream.Write ",""format"":""sap-workbook"""
    stream.Write ",""rows"":["
    For r = 1 To rows
        If r Mod 250 = 0 Then CheckCancel : Status "Lendo a planilha " & source & ": " & r & " de " & rows & " linhas...", r, rows
        line = "["
        For c = 1 To cols
            If VarType(values(r,c)) = vbError Then
                errorCode = "SAP_EXPORT_CELL_ERROR"
                Err.Raise vbObjectError + 145, "T800", "A planilha exportada contém uma célula de erro. Confira o relatório antes de enviar."
            End If
            If c > 1 Then line = line & ","
            line = line & J(values(r,c))
        Next
        If r > 1 Then stream.Write ","
        stream.Write line & "]"
    Next
    CheckCancel
    stream.Write "]}"
    stream.Close : Set stream = Nothing
    If fs.FileExists(outputPath) Then fs.DeleteFile outputPath, True
    fs.MoveFile outputPath & ".partial", outputPath
    Status "Planilha " & source & " exportada. Conferindo os dados...", rows, rows
End Sub
Function SAPFailure(session)
    Dim bar, kind, message
    SAPFailure = ""
    Set bar = SafeControl(session, "wnd[0]/sbar")
    If bar Is Nothing Then Exit Function
    On Error Resume Next
    kind = CStr(bar.MessageType) : message = CStr(bar.Text)
    If Err.Number = 0 Then
        If kind = "E" Or kind = "A" Then SAPFailure = message
    End If
    Err.Clear
    On Error GoTo 0
End Function
Sub CheckExportFailure(session)
    Dim message, menuPath
    message = SAPFailure(session)
    If message <> "" Then
        menuPath = "Lista > Exportar > Planilha eletrônica"
        ExportIssue session, "SAP_EXPORT_FRONTEND", "O SAP interrompeu a exportação: " & message & ". Abra Conexões > Diagnóstico do relatório para ver o caminho, a ação de salvamento e o código SAP. Se também falhar ao salvar manualmente por " & menuPath & ", encaminhe esse diagnóstico ao suporte SAP."
    End If
End Sub
Function ControlLabel(control)
    Dim label
    label = ""
    On Error Resume Next
    label = CStr(control.Text)
    If Len(label) = 0 Then label = CStr(control.Tooltip)
    If Len(label) = 0 Then label = CStr(control.Name)
    Err.Clear
    On Error GoTo 0
    ControlLabel = Normal(Replace(Replace(Replace(label, "&", ""), "(", ""), ")", ""))
End Function
' Only used inside a recognized file-save dialog with DY_PATH/DY_FILENAME.
' Labels come from the actual SAP controls, never from fixed toolbar indexes.
Function FileSaveActionRank(control)
    Dim kind, label, tooltip, allowed
    FileSaveActionRank = 0
    kind = "" : label = "" : tooltip = "" : allowed = False
    On Error Resume Next
    kind = LCase(CStr(control.Type))
    allowed = CBool(control.Changeable)
    Err.Clear
    On Error GoTo 0
    If kind <> "guibutton" Or Not allowed Then Exit Function
    label = ControlLabel(control)
    On Error Resume Next
    tooltip = Normal(CStr(control.Tooltip))
    Err.Clear
    On Error GoTo 0
    If InStr(label & tooltip, "substit") > 0 Or InStr(label & tooltip, "sobrescrev") > 0 Or InStr(label & tooltip, "ampliar") > 0 Or InStr(label & tooltip, "append") > 0 Or InStr(label & tooltip, "replace") > 0 Or InStr(label & tooltip, "overwrite") > 0 Or InStr(label & tooltip, "cancel") > 0 Then Exit Function
    If label = "gerar" Or InStr(label, "gerarnovo") = 1 Or label = "criar" Or InStr(label, "criarnovo") = 1 Or label = "create" Or InStr(label, "createnew") = 1 Or InStr(tooltip, "gerarnovo") = 1 Or InStr(tooltip, "createnew") = 1 Then
        FileSaveActionRank = 2
    ElseIf label = "salvar" Or label = "salvarctrls" Or label = "salvarenter" Or InStr(label, "salvararquivo") = 1 Or label = "gravar" Or label = "gravarctrls" Or label = "gravarenter" Or InStr(label, "gravarfile") = 1 Or InStr(label, "gravararquivo") = 1 Or label = "save" Or label = "savectrls" Or label = "saveenter" Or label = "savefile" Or label = "transferir" Then
        FileSaveActionRank = 1
    End If
End Function
Sub ScanFileSaveActions(control, depth, ByRef visited, ByRef chosen, ByRef best, ByRef matches)
    Dim rank, count, i, child
    If control Is Nothing Then Exit Sub
    If depth > 20 Or visited >= 1200 Then Exit Sub
    CheckCancel
    visited = visited + 1
    rank = FileSaveActionRank(control)
    If rank > best Then
        best = rank : matches = 1 : Set chosen = control
    ElseIf rank > 0 And rank = best Then
        matches = matches + 1
    End If
    count = 0
    On Error Resume Next
    count = control.Children.Count
    If Err.Number <> 0 Then Err.Clear : Exit Sub
    On Error GoTo 0
    For i = 0 To count - 1
        Set child = Nothing
        On Error Resume Next
        Set child = control.Children(CLng(i))
        If Err.Number <> 0 Then
            Err.Clear
            Set child = control.Children.ElementAt(CLng(i))
        End If
        Err.Clear
        On Error GoTo 0
        ScanFileSaveActions child, depth + 1, visited, chosen, best, matches
    Next
End Sub
Sub SaveExportFile(session, modal, pathBox, nameBox, path)
    Dim folder, filename, button, visited, best, matches, failure
    folder = fs.GetParentFolderName(path) : filename = fs.GetFileName(path)
    TraceExport "Destino solicitado: " & path
    If fs.FileExists(path) Then ExportIssue session, "SAP_EXPORT_EXISTS", "O nome do arquivo desta consulta já existe."
    If Not fs.FolderExists(folder) Then ExportIssue session, "SAP_EXPORT_PATH", "A pasta de destino não existe. Abra Arquivos exportados > Abrir pasta e tente novamente."
    On Error Resume Next
    If CStr(pathBox.Text) <> folder Then pathBox.Text = folder
    failure = Err.Description : Err.Clear
    If failure = "" Then
        If CStr(nameBox.Text) <> filename Then nameBox.Text = filename
        failure = Err.Description : Err.Clear
    End If
    On Error GoTo 0
    If failure <> "" Then ExportIssue session, "SAP_EXPORT_PATH", "Não foi possível preencher o destino da exportação: " & failure
    TraceExport "Diretório lido no SAP: " & CStr(pathBox.Text)
    TraceExport "Nome lido no SAP: " & CStr(nameBox.Text)
    If StrComp(CStr(pathBox.Text), folder, vbTextCompare) <> 0 Or CStr(nameBox.Text) <> filename Then ExportIssue session, "SAP_EXPORT_PATH", "O SAP alterou ou cortou o caminho/nome do arquivo. O salvamento foi interrompido; abra Diagnóstico do relatório."
    Set button = Nothing : visited = 0 : best = 0 : matches = 0
    ScanFileSaveActions modal, 0, visited, button, best, matches
    If button Is Nothing Or matches <> 1 Or visited >= 1200 Then ExportIssue session, "SAP_EXPORT_DIALOG", "Não identifiquei uma única ação Gerar/Salvar habilitada. Abra Conexões > Diagnóstico do relatório e envie esse arquivo."
    CheckCancel
    TraceExport "Botão escolhido: " & CStr(button.Id) & " | " & ControlLabel(button)
    WriteSAPDiagnostic session
    On Error Resume Next
    button.press
    failure = Err.Description : Err.Clear
    On Error GoTo 0
    If failure <> "" Then ExportIssue session, "SAP_EXPORT_SAVE", "O SAP não concluiu Gerar/Salvar: " & failure
End Sub
Function FindExportControl(control, mode, depth, ByRef visited)
    Dim kind, label, count, i, child, found, matches
    Set FindExportControl = Nothing
    If control Is Nothing Then Exit Function
    If depth > 20 Or visited >= 1200 Then Exit Function
    CheckCancel
    visited = visited + 1
    kind = "" : label = "" : matches = False : count = 0
    On Error Resume Next
    kind = LCase(CStr(control.Type))
    Err.Clear
    On Error GoTo 0
    label = ControlLabel(control)
    If mode = "menu" And kind = "guimenu" Then
        matches = (InStr(label, "arquivolocal") > 0 Or InStr(label, "ficheirolocal") > 0 Or InStr(label, "localfile") > 0)
    ElseIf mode = "spreadsheet-menu" And kind = "guimenu" Then
        matches = (InStr(label, "planilhaeletronica") = 1 Or InStr(label, "spreadsheet") = 1 Or InStr(label, "folhadecalculo") = 1)
    ElseIf mode = "workbook-combo" And kind = "guicombobox" Then
        matches = (WorkbookComboKey(control) <> "")
    ElseIf mode = "workbook-xlsx" And kind = "guiradiobutton" Then
        matches = (WorkbookFormat(label) = "xlsx")
    ElseIf mode = "workbook-xls" And kind = "guiradiobutton" Then
        matches = (WorkbookFormat(label) = "xls")
    ElseIf mode = "workbook-confirm" And kind = "guibutton" Then
        ' Modern SAP Export As uses Export to / Exportar para (often btn[20]).
        ' Match the visible action; btn[0] is not universal across SAP versions.
        matches = (InStr(label, "exportarpara") = 1 Or InStr(label, "exportto") = 1 Or InStr(label, "continuar") = 1 Or InStr(label, "continue") = 1)
    ElseIf mode = "workbook-local" And kind = "guicombobox" Then
        matches = (LocalDestinationKey(control) <> "")
    ElseIf mode = "format" And kind = "guiradiobutton" Then
        matches = (InStr(label, "planilhaeletronica") = 1 Or InStr(label, "spreadsheet") = 1 Or InStr(label, "textwithtabs") = 1 Or InStr(label, "textocomtab") = 1 Or InStr(label, "textoseparadoportab") = 1)
    ElseIf mode = "clear-selection" And kind = "guibutton" Then
        On Error Resume Next
        label = label & Normal(CStr(control.Tooltip))
        Err.Clear
        On Error GoTo 0
        matches = ((InStr(label, "elimin") > 0 Or InStr(label, "exclu") > 0 Or InStr(label, "delete") > 0 Or InStr(label, "apag") > 0) And (InStr(label, "toda") > 0 Or InStr(label, "todo") > 0 Or InStr(label, "inteira") > 0 Or InStr(label, "completa") > 0 Or InStr(label, "entire") > 0 Or InStr(label, "all") > 0) And (InStr(label, "sele") > 0))
    End If
    If matches Then Set FindExportControl = control : Exit Function
    On Error Resume Next
    count = control.Children.Count
    If Err.Number <> 0 Then Err.Clear : Exit Function
    On Error GoTo 0
    For i = 0 To count - 1
        Set child = Nothing
        On Error Resume Next
        Set child = control.Children(CLng(i))
        If Err.Number <> 0 Then
            Err.Clear
            Set child = control.Children.ElementAt(CLng(i))
        End If
        Err.Clear
        On Error GoTo 0
        Set found = FindExportControl(child, mode, depth + 1, visited)
        If Not (found Is Nothing) Then Set FindExportControl = found : Exit Function
    Next
End Function
' MB51 export recorded on 21/10/2026 in Script1(5).vbs.
' Use the exact grid and its context menu before the older menu/toolbar routes.
' Row 5 was only the user's current selection; never carry it into automation.
Function OpenRecordedMB51Export(session)
    Dim grid, failure, rows
    OpenRecordedMB51Export = False
    Set grid = ProbeGrid(session, "wnd[0]/usr/cntlGRID1/shellcont/shell")
    If grid Is Nothing Then Exit Function
    rows = CLng(grid.RowCount)
    If rows = 0 Then ExportIssue session, "SAP_EXPORT_EMPTY", "A MB51 não apresentou movimentos para exportar. Confira as OPs e os filtros; a base anterior foi mantida."
    workerStage = "Abrir Planilha eletrônica pelo menu da tabela MB51"
    Status "Exportando a MB51 pelo menu da tabela...", 0, 0
    TraceExport "Rota gravada: " & CStr(grid.Id) & " > ContextMenu > &XXL | linhas ALV: " & CStr(rows)
    On Error Resume Next
    Err.Clear
    grid.SetCurrentCell 0, "MATNR"
    If Err.Number = 0 Then grid.ClearSelection
    failure = Err.Description : Err.Clear
    On Error GoTo 0
    If failure <> "" Then ExportIssue session, "SAP_EXPORT_SELECTION", "Não foi possível preparar a tabela completa da MB51 para exportação: " & failure
    If CStr(grid.SelectedRows) <> "" Or grid.SelectedColumns.Count <> 0 Or grid.SelectedCells.Count <> 0 Then ExportIssue session, "SAP_EXPORT_SELECTION", "A tabela ainda contém uma seleção parcial. A exportação foi interrompida para preservar a base anterior."
    CheckCancel
    TraceExport "Seleções de linhas, colunas e células limpas; nenhum filtro do relatório foi alterado."
    On Error Resume Next
    grid.ContextMenu
    If Err.Number = 0 Then grid.SelectContextMenuItem "&XXL"
    failure = Err.Description : Err.Clear
    On Error GoTo 0
    ' Do not try another route after a menu action: a dialog may already be open.
    If failure <> "" Then ExportIssue session, "SAP_EXPORT_OPEN", "O menu da tabela não concluiu Planilha eletrônica: " & failure
    OpenRecordedMB51Export = True
End Function
' SAP reports use the actual Spreadsheet command, without a TXT fallback.
Sub OpenSpreadsheetExport(session, source)
    Dim menu, grid, visited, count, i, buttonId, label, kind, enabled, chosen, direct, failure
    WaitReady session
    CheckExportFailure session
    If session.ActiveWindow.Type <> "GuiMainWindow" Then ExportIssue session, "SAP_EXPORT_DIALOG", "Há uma janela aberta no SAP antes da exportação de " & source & ". Confira essa janela."
    If source = "MB51" Then
        If OpenRecordedMB51Export(session) Then Exit Sub
    End If
    visited = 0
    Set menu = FindExportControl(SafeControl(session, "wnd[0]/mbar"), "spreadsheet-menu", 0, visited)
    Status "Abrindo Planilha eletrônica: " & source & "...", 0, 0
    If Not (menu Is Nothing) Then
        On Error Resume Next
        menu.Select
        failure = Err.Description : Err.Clear
        On Error GoTo 0
        If failure <> "" Then ExportIssue session, "SAP_EXPORT_OPEN", "O comando Planilha eletrônica não abriu: " & failure
        Exit Sub
    End If
    ' Embedded ALV reports expose Export in the grid toolbar instead of List.
    ' Enumerate real toolbar IDs; do not use menu indexes or keyboard shortcuts.
    visited = 0
    Set grid = FindChildGrid(SafeControl(session, "wnd[0]/usr"), 0, visited)
    chosen = "" : direct = False : count = 0
    If Not (grid Is Nothing) Then
        On Error Resume Next
        count = CLng(grid.ToolbarButtonCount)
        Err.Clear
        On Error GoTo 0
        For i = 0 To count - 1
            buttonId = "" : label = "" : kind = "" : enabled = False
            On Error Resume Next
            buttonId = CStr(grid.GetToolbarButtonId(CLng(i)))
            label = Normal(CStr(grid.GetToolbarButtonText(CLng(i))) & CStr(grid.GetToolbarButtonTooltip(CLng(i))))
            kind = LCase(CStr(grid.GetToolbarButtonType(CLng(i))))
            enabled = CBool(grid.GetToolbarButtonEnabled(CLng(i)))
            If Err.Number <> 0 Then enabled = False
            Err.Clear
            On Error GoTo 0
            If enabled And buttonId <> "" Then
                If buttonId = "&XXL" Or InStr(label, "planilhaeletronica") > 0 Or InStr(label, "spreadsheet") > 0 Then
                    If kind = "button" Then chosen = buttonId : direct = True : Exit For
                End If
                If buttonId = "&MB_EXPORT" And (kind = "buttonandmenu" Or kind = "menu") Then chosen = buttonId
            End If
        Next
    End If
    If chosen = "" Then ExportIssue session, "SAP_EXPORT_UNAVAILABLE", "Não encontrei Planilha eletrônica no menu nem na barra ALV de " & source & ". Abra Diagnóstico do relatório em Conexões e envie o arquivo com uma gravação SAP de Lista > Exportar > Planilha eletrônica."
    On Error Resume Next
    If direct Then
        grid.PressToolbarButton chosen
    Else
        grid.PressToolbarContextButton chosen
        If Err.Number = 0 Then grid.SelectContextMenuItem "&XXL"
    End If
    failure = Err.Description : Err.Clear
    On Error GoTo 0
    If failure <> "" Then ExportIssue session, "SAP_EXPORT_OPEN", "O comando Planilha eletrônica da barra ALV não abriu: " & failure
End Sub
Function WorkbookConfirmButton(session, modal)
    Dim button, visited, label, enabled
    ' The recording uses btn[20] in Export As, then btn[0] in the next dialog.
    ' Only prefer btn[20] when its actual enabled action is Export to.
    ' The caller has already recognized an Excel format in this dialog.
    Set button = SafeControl(session, CStr(modal.Id) & "/tbar[0]/btn[20]")
    Set WorkbookConfirmButton = Nothing
    If Not (button Is Nothing) Then
        label = ControlLabel(button) : enabled = False
        On Error Resume Next
        enabled = (LCase(CStr(button.Type)) = "guibutton" And CBool(button.Changeable))
        Err.Clear
        On Error GoTo 0
        If enabled And (InStr(label, "exportarpara") = 1 Or InStr(label, "exportto") = 1) Then
            Set WorkbookConfirmButton = button
            Exit Function
        End If
    End If
    visited = 0
    Set WorkbookConfirmButton = FindExportControl(modal, "workbook-confirm", 0, visited)
End Function
Function WorkbookFormat(label)
    Dim value
    value = Normal(label) : WorkbookFormat = ""
    If InStr(value, "xlsx") > 0 Or InStr(value, "officeopenxml") > 0 Then
        WorkbookFormat = "xlsx"
    ElseIf InStr(value, "xls") > 0 And InStr(value, "xml") = 0 And InStr(value, "mhtml") = 0 And InStr(value, "xxl") = 0 Then
        WorkbookFormat = "xls"
    End If
End Function
Function WorkbookComboKey(control)
    Dim entry, preferred, fallback, format, wanted
    preferred = "" : fallback = ""
    wanted = "xlsx"
    If Param("action", "") = "mb52" Then wanted = "xls"
    On Error Resume Next
    For Each entry In control.Entries
        format = WorkbookFormat(CStr(entry.Value))
        If format = wanted Then preferred = CStr(entry.Key) : Exit For
        If format = "xls" Or format = "xlsx" Then fallback = CStr(entry.Key)
    Next
    Err.Clear
    On Error GoTo 0
    If preferred <> "" Then WorkbookComboKey = preferred Else WorkbookComboKey = fallback
End Function
Function WorkbookComboFormat(control, key)
    Dim entry
    WorkbookComboFormat = ""
    For Each entry In control.Entries
        If CStr(entry.Key) = key Then WorkbookComboFormat = WorkbookFormat(CStr(entry.Value)) : Exit Function
    Next
End Function
Function LocalDestinationKey(control)
    Dim entry, label
    LocalDestinationKey = ""
    On Error Resume Next
    For Each entry In control.Entries
        label = Normal(CStr(entry.Value))
        If label = "local" Then LocalDestinationKey = CStr(entry.Key) : Exit For
    Next
    Err.Clear
    On Error GoTo 0
End Function
Sub SelectExportKey(session, control, key, label)
    Dim current, changeable, failure
    current = CStr(control.Key)
    ' SAP may show the right option in a disabled/read-only combobox.
    ' Do not assign its Key again: that raises SAP 609 even if unchanged.
    If current = key Then Exit Sub
    changeable = CBool(control.Changeable)
    If Not changeable Then ExportIssue session, "SAP_EXPORT_FORMAT", label & " está bloqueado no SAP e não contém a opção necessária. Confira essa seleção no SAP."
    On Error Resume Next
    control.Key = key
    failure = Err.Description : Err.Clear
    On Error GoTo 0
    If failure <> "" Then ExportIssue session, "SAP_EXPORT_FORMAT", "O SAP não permitiu alterar " & label & ": " & failure
    If CStr(control.Key) <> key Then ExportIssue session, "SAP_EXPORT_FORMAT", "O SAP não confirmou a seleção de " & label & "."
End Sub
Sub ExportSAPWorkbook(session, source)
    Dim folder, prefix, path, modal, id, title, pathBox, nameBox, combo, radio, button, destination
    Dim visited, started, changedAt, phase, stable, size, previousSize, extension, selectedFormat, key
    folder = Param("exportDir", "")
    If folder = "" Or Not fs.FolderExists(folder) Then Err.Raise vbObjectError + 146, "T800", "A pasta de exportação não está disponível. Feche e abra o T-800."
    If source = "MB51" Then
        prefix = "MB51_" & fs.GetBaseName(outputPath)
    ElseIf IsStockSource(source) Then
        prefix = "MB52_" & source & "_" & fs.GetBaseName(outputPath)
    Else
        Err.Raise vbObjectError + 158, "T800", "Relatório Excel não autorizado."
    End If
    path = "" : selectedFormat = ""
    workerStage = "Abrir Planilha eletrônica de " & source
    errorCode = "SAP_EXPORT_OPEN"
    OpenSpreadsheetExport session, source
    errorCode = "SAP_EXPORT_DIALOG"
    started = Now : changedAt = Now : phase = 0 : stable = 0 : previousSize = -1
    Do While DateDiff("s", started, Now) < 90
        CheckCancel
        WaitReady session
        CheckExportFailure session
        Set modal = session.ActiveWindow
        If modal.Type = "GuiModalWindow" Then
            id = CStr(modal.Id) : title = ControlLabel(modal)
            If InStr(title, "secur") > 0 Or InStr(title, "segur") > 0 Or InStr(title, "permiss") > 0 Or InStr(title, "acesso") > 0 Or InStr(title, "access") > 0 Then
                ExportIssue session, "SAP_EXPORT_PERMISSION", "O SAP abriu uma confirmação de segurança. Confira-a diretamente no SAP."
            End If
            Set pathBox = SafeControl(session, id & "/usr/ctxtDY_PATH")
            Set nameBox = SafeControl(session, id & "/usr/ctxtDY_FILENAME")
            If phase < 2 And Not (pathBox Is Nothing) And Not (nameBox Is Nothing) Then
                ' SAP can remember a format and skip the format selector.
                extension = LCase(fs.GetExtensionName(CStr(nameBox.Text)))
                If extension = "" Then extension = selectedFormat
                If extension <> "xlsx" And extension <> "xls" Then ExportIssue session, "SAP_EXPORT_FORMAT", "O SAP ofereceu um formato diferente de XLSX/XLS. Selecione Excel XLSX em Planilha eletrônica e tente novamente."
                If selectedFormat <> "" And extension <> selectedFormat Then ExportIssue session, "SAP_EXPORT_FORMAT", "O formato selecionado e a extensão sugerida pelo SAP não correspondem. Confira a janela Salvar."
                path = fs.BuildPath(folder, prefix & "." & extension)
                If fs.FileExists(path) Then ExportIssue session, "SAP_EXPORT_EXISTS", "O nome do arquivo desta consulta já existe."
                workerStage = "Salvar Excel de " & source
                errorCode = "SAP_EXPORT_SAVE"
                Status "Salvando " & source & " como " & UCase(extension) & "...", 0, 0
                SaveExportFile session, modal, pathBox, nameBox, path
                phase = 2 : changedAt = Now
            ElseIf phase = 0 Then
                workerStage = "Selecionar formato Excel de " & source
                errorCode = "SAP_EXPORT_FORMAT"
                visited = 0
                Set combo = FindExportControl(modal, "workbook-combo", 0, visited)
                visited = 0
                If IsStockSource(source) Then
                    Set radio = FindExportControl(modal, "workbook-xls", 0, visited)
                Else
                    Set radio = FindExportControl(modal, "workbook-xlsx", 0, visited)
                End If
                If radio Is Nothing Then
                    visited = 0
                    If IsStockSource(source) Then
                        Set radio = FindExportControl(modal, "workbook-xlsx", 0, visited)
                    Else
                        Set radio = FindExportControl(modal, "workbook-xls", 0, visited)
                    End If
                End If
                If Not (combo Is Nothing) Then
                    key = WorkbookComboKey(combo)
                    selectedFormat = WorkbookComboFormat(combo, key)
                    SelectExportKey session, combo, key, "Formato Excel"
                ElseIf Not (radio Is Nothing) Then
                    selectedFormat = WorkbookFormat(ControlLabel(radio))
                    If Not radio.Selected Then radio.Select
                End If
                If selectedFormat <> "" Then
                    visited = 0
                    Set destination = FindExportControl(modal, "workbook-local", 0, visited)
                    If Not (destination Is Nothing) Then
                        workerStage = "Conferir Destino Local de " & source
                        SelectExportKey session, destination, LocalDestinationKey(destination), "Destino Local"
                    End If
                    Set button = WorkbookConfirmButton(session, modal)
                    If button Is Nothing Then ExportIssue session, "SAP_EXPORT_DIALOG", "Não identifiquei Exportar para/Continuar na janela de formato. Envie o Diagnóstico do relatório."
                    If Not CBool(button.Changeable) Then ExportIssue session, "SAP_EXPORT_DIALOG", "A ação Exportar para/Continuar está desabilitada no SAP. Confira essa janela."
                    workerStage = "Confirmar exportação do Excel de " & source
                    Status "Confirmando Exportar para no SAP...", 0, 0
                    TraceExport "Confirmar formato: " & CStr(button.Id) & " | " & ControlLabel(button) & " | " & selectedFormat
                    button.press
                    phase = 1 : changedAt = Now
                ElseIf DateDiff("s", changedAt, Now) >= 3 Then
                    ExportIssue session, "SAP_EXPORT_FORMAT", "A janela Planilha eletrônica não oferece um formato Excel XLSX/XLS reconhecido. Envie o Diagnóstico do relatório e uma gravação SAP desta exportação."
                End If
            ElseIf DateDiff("s", changedAt, Now) >= 3 Then
                ExportIssue session, "SAP_EXPORT_DIALOG", "A exportação de " & source & " parou nesta janela: " & CStr(modal.Text) & ". Envie o Diagnóstico do relatório e uma gravação SAP desta exportação."
            End If
        ElseIf phase = 2 And path <> "" Then
            If fs.FileExists(path) Then
                size = fs.GetFile(path).Size
                If size > 0 And size = previousSize Then stable = stable + 1 Else stable = 0
                previousSize = size
                If stable >= 5 Then
                    CheckCancel
                    ReadSAPWorkbook path, source
                    Exit Sub
                End If
            End If
        End If
        WScript.Sleep 400
    Loop
    If phase = 2 Then
        ExportIssue session, "SAP_EXPORT_TIMEOUT", "O SAP recebeu Gerar/Salvar, mas o arquivo Excel não ficou disponível em 90 segundos. Abra Conexões > Diagnóstico do relatório para conferir o destino e a mensagem SAP."
    Else
        ExportIssue session, "SAP_EXPORT_TIMEOUT", "A exportação não chegou ao salvamento em 90 segundos. Confira a janela aberta no SAP e envie Conexões > Diagnóstico do relatório."
    End If
End Sub
Sub CheckWorkbookSignature(path)
    Dim data, signature, extension, attempt, readNumber
    errorCode = "SAP_EXPORT_FILE"
    If Not fs.FileExists(path) Then Err.Raise vbObjectError + 153, "T800", "O Excel exportado não foi encontrado."
    If fs.GetFile(path).Size < 8 Or fs.GetFile(path).Size > 41943040 Then Err.Raise vbObjectError + 154, "T800", "O arquivo Excel está vazio/incompleto ou ultrapassa 40 MB."
    ' Check that XLSX/XLS is really a workbook, not renamed TXT/HTML.
    For attempt = 1 To 5
        CheckCancel
        On Error Resume Next
        Set stream = CreateObject("ADODB.Stream")
        stream.Type = 1 : stream.Open : stream.LoadFromFile path
        readNumber = Err.Number
        If readNumber = 0 Then
            data = stream.Read(8)
            readNumber = Err.Number
        End If
        Err.Clear
        If Not (stream Is Nothing) Then stream.Close
        Set stream = Nothing
        Err.Clear
        On Error GoTo 0
        If readNumber = 0 Then Exit For
        If readNumber <> 3002 Or attempt = 5 Then
            Err.Raise vbObjectError + 180, "T800", "O Windows não permitiu ler o arquivo Excel. Código de leitura: " & readNumber & ". O arquivo original foi preservado; nenhum envio foi iniciado. Confira a leitura em Arquivos exportados > Enviar arquivo salvo."
        End If
        Status "Aguardando a leitura do Excel salvo...", 0, 0
        WScript.Sleep 1000
    Next
    extension = LCase(fs.GetExtensionName(path))
    signature = False
    If extension = "xlsx" Then signature = (BinaryByte(data, 0) = 80 And BinaryByte(data, 1) = 75 And BinaryByte(data, 2) = 3 And BinaryByte(data, 3) = 4)
    If extension = "xls" Then signature = (BinaryByte(data, 0) = 208 And BinaryByte(data, 1) = 207 And BinaryByte(data, 2) = 17 And BinaryByte(data, 3) = 224 And BinaryByte(data, 4) = 161 And BinaryByte(data, 5) = 177 And BinaryByte(data, 6) = 26 And BinaryByte(data, 7) = 225)
    If Not signature Then Err.Raise vbObjectError + 155, "T800", "O conteúdo exportado não corresponde a Excel XLSX/XLS. Selecione Excel XLSX/XLS na exportação do SAP."
End Sub
Sub EnsureStockXls(ByRef path, source, ByRef chosen)
    Dim sheet, before, after, rows, cols, target, row, col
    If LCase(fs.GetExtensionName(path)) = "xls" Then Exit Sub
    workerStage = "Salvar Excel XLS do depósito " & source
    errorCode = "SAP_EXPORT_XLS"
    ' XLS has strict size limits. Never let SaveAs truncate the SAP report.
    For Each sheet In book.Worksheets
        If sheet.UsedRange.Row + sheet.UsedRange.Rows.Count - 1 > 65536 Or sheet.UsedRange.Column + sheet.UsedRange.Columns.Count - 1 > 256 Then
            Err.Raise vbObjectError + 159, "T800", "O relatório ultrapassa o limite do XLS. O XLSX original foi preservado; nenhum dado foi enviado."
        End If
    Next
    rows = chosen.UsedRange.Rows.Count : cols = chosen.UsedRange.Columns.Count
    If rows < 2 Or cols < 5 Or rows * CDbl(cols) > 2000000 Then Err.Raise vbObjectError + 160, "T800", "O relatório está vazio ou excede 2 milhões de células."
    before = chosen.UsedRange.Value2
    target = fs.BuildPath(fs.GetParentFolderName(path), fs.GetBaseName(path) & ".xls")
    If fs.FileExists(target) And Param("action", "") = "saved-report" Then target = fs.BuildPath(fs.GetParentFolderName(path), fs.GetBaseName(path) & "_envio-" & fs.GetBaseName(outputPath) & ".xls")
    If fs.FileExists(target) Then Err.Raise vbObjectError + 161, "T800", "O arquivo XLS desta consulta já existe. Nenhum arquivo foi substituído."
    CheckCancel
    Status "Preparando Excel XLS do depósito " & source & "...", 0, 0
    ' This is an actual Excel 97-2003 conversion, never an extension rename.
    ' Only the SAP-generated book in our own Excel instance is saved.
    book.CheckCompatibility = False
    book.SaveAs target, 56
    book.Close False
    Set book = Nothing : Set chosen = Nothing
    CheckWorkbookSignature target
    errorCode = "SAP_EXPORT_XLS"
    Set book = excel.Workbooks.Open(target, 0, True)
    If CLng(book.FileFormat) <> 56 Then Err.Raise vbObjectError + 162, "T800", "O Excel não confirmou o formato XLS da cópia."
    Set chosen = FindStockSheet(book)
    If chosen Is Nothing Then Err.Raise vbObjectError + 163, "T800", "Não encontrei a tabela do estoque na cópia XLS. O XLSX original foi preservado."
    If chosen.UsedRange.Rows.Count <> rows Or chosen.UsedRange.Columns.Count <> cols Then Err.Raise vbObjectError + 164, "T800", "O tamanho da tabela mudou ao salvar em XLS. Nenhum dado foi enviado."
    after = chosen.UsedRange.Value2
    For row = 1 To rows
        If row Mod 250 = 0 Then CheckCancel
        For col = 1 To cols
            If VarType(before(row,col)) = vbError Or VarType(after(row,col)) = vbError Then Err.Raise vbObjectError + 165, "T800", "O estoque contém uma célula de erro. Nenhum dado foi enviado."
            If VarType(before(row,col)) <> VarType(after(row,col)) Then Err.Raise vbObjectError + 166, "T800", "O tipo de uma célula mudou na cópia XLS. O XLSX original foi preservado."
            If VarType(before(row,col)) = vbDouble Then
                If before(row,col) <> after(row,col) Then Err.Raise vbObjectError + 167, "T800", "Um valor numérico mudou na cópia XLS. O XLSX original foi preservado."
            Else
                If CStr(before(row,col)) <> CStr(after(row,col)) Then Err.Raise vbObjectError + 167, "T800", "Um valor mudou na cópia XLS. O XLSX original foi preservado."
            End If
        Next
    Next
    TraceExport "XLS conferido: " & target & " | " & rows & " linhas | " & cols & " colunas"
    path = target
End Sub
Sub ReadSAPWorkbook(path, source)
    Dim sheet, chosen, matches, copyPath
    copyPath = SnapshotReportFile(path, source)
    workerStage = "Ler Excel exportado de " & source
    errorCode = "SAP_EXPORT_FILE"
    CheckWorkbookSignature copyPath
    CheckCancel
    On Error Resume Next
    Set excel = CreateObject("Excel.Application")
    If Err.Number <> 0 Then
        Err.Clear
        On Error GoTo 0
        errorCode = "SAP_EXPORT_EXCEL"
        Err.Raise vbObjectError + 156, "T800", "O Excel exportado foi salvo, mas o Microsoft Excel deste computador não pôde ser iniciado para a leitura."
    End If
    On Error GoTo 0
    errorCode = "SAP_EXPORT_EXCEL"
    excel.Visible = False : excel.DisplayAlerts = False
    excel.EnableEvents = False : excel.AskToUpdateLinks = False
    excel.AutomationSecurity = 3
    ' Only our own Excel instance is closed. User workbooks are never touched.
    Set book = excel.Workbooks.Open(copyPath, 0, True)
    CheckCancel
    Set chosen = Nothing : matches = 0
    For Each sheet In book.Worksheets
        CheckCancel
        If HeaderScore(sheet, source) = 3 Then Set chosen = sheet : matches = matches + 1
    Next
    If matches <> 1 Then
        errorCode = "SAP_EXPORT_HEADERS"
        Err.Raise vbObjectError + 157, "T800", "O Excel não contém uma única tabela reconhecida de " & source & ". Confira o layout exportado: MB51 requer Ordem, Material e Quantidade; MB52 requer Material, Centro, Depósito, Unidade e Utilização livre."
    End If
    If IsStockSource(source) Then EnsureStockXls path, source, chosen
    Status "Lendo " & source & " salvo para enviar ao Sheets...", 0, 0
    WriteWorkbookResult book, chosen, source, path
End Sub
Sub OpenLocalExport(session)
    Dim menu, mainWindow, active, visited, allowed
    WaitReady session
    CheckExportFailure session
    Set active = session.ActiveWindow
    If active.Type <> "GuiMainWindow" Then ExportIssue session, "SAP_EXPORT_DIALOG", "Há uma janela aberta no SAP antes da exportação. Confira essa janela."
    visited = 0
    Set menu = FindExportControl(SafeControl(session, "wnd[0]/mbar"), "menu", 0, visited)
    If Not (menu Is Nothing) Then
        Status "Abrindo Arquivo local pelo menu do SAP...", 0, 0
        menu.Select
        Exit Sub
    End If
    ' Standard local-list export shortcut. Use only when SAP says it is available.
    ' No menu indexes, simulated keyboard input or security-setting changes.
    Set mainWindow = SafeControl(session, "wnd[0]")
    allowed = False
    On Error Resume Next
    allowed = CBool(mainWindow.IsVKeyAllowed(45))
    If Err.Number <> 0 Then allowed = False
    Err.Clear
    On Error GoTo 0
    If Not allowed Then ExportIssue session, "SAP_EXPORT_UNAVAILABLE", "O SAP não disponibilizou Arquivo local nem o atalho Ctrl+Shift+F9 neste relatório. Em Conexões, abra Diagnóstico do relatório e envie o arquivo junto com uma captura do menu Lista > Exportar."
    Status "Abrindo Arquivo local pelo atalho padrão do SAP...", 0, 0
    mainWindow.SendVKey 45
End Sub
Function BinaryByte(ByRef data, index)
    ' ADODB returns a COM Byte() SAFEARRAY. VBScript data(index) raises error 13.
    ' MidB/AscB read its binary representation without numeric-array indexing.
    BinaryByte = AscB(MidB(data, CLng(index) + 1, 1))
End Function
Function ValidUTF8(ByRef data)
    Dim i, n, first, count, j, b
    i = 0 : n = UBound(data) : ValidUTF8 = False
    Do While i <= n
        first = BinaryByte(data, i) : count = 0
        If first < 128 Then
            i = i + 1
        Else
            If first >= 194 And first <= 223 Then count = 1
            If first >= 224 And first <= 239 Then count = 2
            If first >= 240 And first <= 244 Then count = 3
            If count = 0 Or i + count > n Then Exit Function
            For j = 1 To count
                b = BinaryByte(data, i+j)
                If b < 128 Or b > 191 Then Exit Function
            Next
            b = BinaryByte(data, i+1)
            If first = 224 And b < 160 Then Exit Function
            If first = 237 And b > 159 Then Exit Function
            If first = 240 And b < 144 Then Exit Function
            If first = 244 And b > 143 Then Exit Function
            i = i + count + 1
        End If
        If i Mod 32768 = 0 Then CheckCancel
    Loop
    ValidUTF8 = True
End Function
Function ReadSAPText(path)
    Dim data, charset, n, i, zeroCount, value
    If fs.GetFile(path).Size > 20971520 Then
        errorCode = "SAP_EXPORT_SIZE"
        Err.Raise vbObjectError + 150, "T800", "A exportação excede 20 MB. Refine o relatório no SAP."
    End If
    Set stream = CreateObject("ADODB.Stream")
    stream.Type = 1 : stream.Open : stream.LoadFromFile path
    data = stream.Read
    n = UBound(data) : charset = "windows-1252"
    If n < 2 Then Err.Raise vbObjectError + 151, "T800", "O arquivo exportado está vazio ou incompleto."
    If BinaryByte(data, 0) = 255 And BinaryByte(data, 1) = 254 Then
        charset = "unicode"
    ElseIf BinaryByte(data, 0) = 254 And BinaryByte(data, 1) = 255 Then
        charset = "unicodeFFFE"
    ElseIf BinaryByte(data, 0) = 239 And BinaryByte(data, 1) = 187 And BinaryByte(data, 2) = 191 Then
        charset = "utf-8"
    Else
        zeroCount = 0
        For i = 1 To 99 Step 2
            If i > n Then Exit For
            If BinaryByte(data, i) = 0 Then zeroCount = zeroCount + 1
        Next
        If zeroCount >= 20 Then
            charset = "unicode"
        ElseIf ValidUTF8(data) Then
            charset = "utf-8"
        End If
    End If
    stream.Position = 0 : stream.Type = 2 : stream.Charset = charset
    value = stream.ReadText(-1)
    stream.Close : Set stream = Nothing
    If Left(value, 1) = ChrW(-257) Then value = Mid(value, 2)
    ReadSAPText = value
End Function
Sub CheckTextReader
    Dim sample, charsets, charset, actual, testPath
    workerStage = "Verificar leitura local do Windows"
    errorCode = "LOCAL_READER_CHECK"
    testPath = outputPath & ".reader-check.txt"
    If fs.FileExists(testPath) Then Err.Raise vbObjectError + 158, "T800", "O arquivo temporário de verificação já existe. Feche e abra o T-800."
    selfCheckPath = testPath
    sample = "Material" & vbTab & "Utilização livre" & vbTab & "Descrição" & vbCrLf & "M-1" & vbTab & "1.252,50" & vbTab & "Peça de aço" & vbCrLf
    charsets = Array("windows-1252", "utf-8", "unicode")
    For Each charset In charsets
        CheckCancel
        Set stream = CreateObject("ADODB.Stream")
        stream.Type = 2 : stream.Charset = charset : stream.Open
        stream.WriteText sample
        stream.SaveToFile testPath, 1
        stream.Close : Set stream = Nothing
        actual = ReadSAPText(testPath)
        If actual <> sample Then Err.Raise vbObjectError + 159, "T800", "A leitura local não preservou o texto em " & charset & ". Nenhuma consulta SAP foi iniciada."
        fs.DeleteFile testPath, False
    Next
    selfCheckPath = ""
End Sub
Sub ExportMB52Local(session, depot)
    ExportSAPLocal session, depot
End Sub
Sub ExportSAPLocal(session, source)
    Dim folder, path, prefix, radio, button, modal, id, pathBox, nameBox
    Dim visited, started, phase, stable, previousSize, size, title, value, changedAt, readError, readNumber
    folder = Param("exportDir", "")
    If folder = "" Or Not fs.FolderExists(folder) Then Err.Raise vbObjectError + 146, "T800", "A pasta de exportação não está disponível. Feche e abra o T-800."
    If source = "MB51" Then prefix = "MB51_" Else prefix = "MB52_" & source & "_"
    prefix = prefix & fs.GetBaseName(outputPath)
    path = fs.BuildPath(folder, prefix & ".txt")
    If fs.FileExists(path) Then ExportIssue session, "SAP_EXPORT_EXISTS", "O nome do arquivo desta consulta já existe."
    workerStage = "Exportar " & source & " como planilha eletrônica local"
    OpenLocalExport session
    started = Now : phase = 0 : stable = 0 : previousSize = -1
    changedAt = Now
    Do While DateDiff("s", started, Now) < 60
        CheckCancel
        WaitReady session
        CheckExportFailure session
        Set modal = session.ActiveWindow
        If modal.Type = "GuiModalWindow" Then
            id = CStr(modal.Id) : title = ControlLabel(modal)
            If InStr(title, "secur") > 0 Or InStr(title, "segur") > 0 Or InStr(title, "permiss") > 0 Or InStr(title, "acesso") > 0 Or InStr(title, "access") > 0 Then
                ExportIssue session, "SAP_EXPORT_PERMISSION", "O SAP abriu uma confirmação de segurança. Confira-a diretamente no SAP."
            End If
            Set pathBox = SafeControl(session, id & "/usr/ctxtDY_PATH")
            Set nameBox = SafeControl(session, id & "/usr/ctxtDY_FILENAME")
            visited = 0
            Set radio = FindExportControl(modal, "format", 0, visited)
            If phase < 2 And Not (pathBox Is Nothing) And Not (nameBox Is Nothing) Then
                workerStage = "Salvar planilha da MB52 " & source
                errorCode = "SAP_EXPORT_SAVE"
                Status "Salvando a planilha " & source & "...", 0, 0
                SaveExportFile session, modal, pathBox, nameBox, path
                phase = 2 : changedAt = Now
            ElseIf phase = 0 And Not (radio Is Nothing) Then
                radio.Select
                Set button = SafeControl(session, id & "/tbar[0]/btn[0]")
                If button Is Nothing Then ExportIssue session, "SAP_EXPORT_DIALOG", "O botão Continuar da exportação local não foi identificado."
                button.press
                phase = 1 : changedAt = Now
            ElseIf DateDiff("s", changedAt, Now) >= 3 Then
                ExportIssue session, "SAP_EXPORT_DIALOG", "A exportação parou em uma janela que precisa ser conferida: " & CStr(modal.Text) & ". Envie uma captura dessa janela e o Diagnóstico do relatório."
            End If
        ElseIf phase = 2 And fs.FileExists(path) Then
            size = fs.GetFile(path).Size
            If size > 0 And size = previousSize Then stable = stable + 1 Else stable = 0
            previousSize = size
            If stable >= 3 Then
                workerStage = "Ler arquivo salvo da MB52 " & source
                errorCode = "SAP_EXPORT_READ"
                TraceExport "Arquivo salvo; iniciando leitura: " & path & " | bytes: " & CStr(size)
                Status "Lendo a planilha " & source & "...", 0, 0
                On Error Resume Next
                value = ReadSAPText(path)
                readNumber = Err.Number : readError = Err.Description : Err.Clear
                On Error GoTo 0
                If readNumber <> 0 Then
                    TraceExport "Falha na leitura local: " & CStr(readNumber) & " | " & readError
                    WriteSAPDiagnostic session
                    Err.Raise readNumber, "T800", "O SAP salvou o arquivo, mas a leitura local falhou: " & readError & ". Nenhum dado desta consulta foi enviado ao Sheets."
                End If
                CheckCancel
                CheckExportFailure session
                workerStage = "Preparar dados da MB52 " & source & " para envio"
                errorCode = "SAP_EXPORT_RESULT"
                SaveText outputPath & ".partial", "{""ok"":true,""source"":" & Q(source) & ",""sheet"":" & Q(source) & ",""format"":""sap-text"",""exportFile"":" & Q(path) & ",""text"":" & Q(value) & "}"
                fs.MoveFile outputPath & ".partial", outputPath
                Exit Sub
            End If
        End If
        WScript.Sleep 400
    Loop
    ExportIssue session, "SAP_EXPORT_TIMEOUT", "A exportação local não terminou em 60 segundos. Confira a janela do SAP e as permissões de gravação no computador."
End Sub


Function Normal(value)
    Dim s, a, b, i
    s = LCase(Trim(CStr(value & "")))
    a = Array("á","à","â","ã","ä","é","è","ê","ë","í","ì","î","ï","ó","ò","ô","õ","ö","ú","ù","û","ü","ç","ñ"," ",".","/","-","_")
    b = Array("a","a","a","a","a","e","e","e","e","i","i","i","i","o","o","o","o","o","u","u","u","u","c","n","","","","","")
    For i = 0 To UBound(a): s = Replace(s, a(i), b(i)): Next
    Normal = s
End Function
Function HeaderScore(sheet, source)
    Dim rows, cols, values, r, c, s, hasOrder, hasMaterial, hasQuantity, score
    rows = sheet.UsedRange.Rows.Count
    cols = sheet.UsedRange.Columns.Count
    If rows > 60 Then rows = 60
    If cols > 100 Then cols = 100
    HeaderScore = 0
    If IsStockSource(source) Then
        If StockHeaderRow(sheet) > 0 Then HeaderScore = 3
        Exit Function
    End If
    If rows < 1 Or cols < 1 Then Exit Function
    values = sheet.Range(sheet.Cells(sheet.UsedRange.Row, sheet.UsedRange.Column), sheet.Cells(sheet.UsedRange.Row + rows - 1, sheet.UsedRange.Column + cols - 1)).Value2
    If Not IsArray(values) Then Exit Function
    For r = 1 To rows
        hasOrder = False: hasMaterial = False: hasQuantity = False
        For c = 1 To cols
            If VarType(values(r,c)) <> vbError Then
                s = Normal(values(r,c))
                If s = "ordem" Or s = "ordemdeproducao" Or s = "op" Or s = "order" Or s = "productionorder" Or s = "prono" Or s = "aufnr" Then hasOrder = True
                If s = "material" Or s = "materialsapno" Or s = "sapno" Or s = "sap" Or s = "codigosap" Or s = "partnumber" Or s = "matnr" Then hasMaterial = True
                If source = "MB51" Then
                    If s = "quantidade" Or s = "quantity" Or s = "menge" Or s = "qtd" Or s = "qtdumb" Or s = "qtdumbasica" Or s = "quantidadeumb" Or s = "quantidadeemumbasica" Or s = "quantidadeumbasica" Then hasQuantity = True
                ElseIf source = "KOB1" Then
                    If s = "qtdtotalentrada" Or s = "qtdtotal" Or s = "qty" Or s = "quantity" Or s = "quantidade" Or s = "actualquantity" Or s = "menge" Then hasQuantity = True
                Else
                    If s = "bomqty" Or s = "qtdbom" Or s = "quantidadebom" Or s = "qtybom" Or s = "quantidadeprevista" Or s = "requiredquantity" Then hasQuantity = True
                End If
            End If
        Next
        score = 0
        If hasOrder Then score = score + 1
        If hasMaterial Then score = score + 1
        If hasQuantity Then score = score + 1
        If source = "COOIS" And hasOrder Then HeaderScore = 3: Exit Function
        If score > HeaderScore Then HeaderScore = score
    Next
End Function
Sub ImportExcel
    Dim path, source, sheet, chosen, score, best, values, rows, cols, r, c, line
    path = Param("file", "")
    source = Param("source", "")
    errorCode = "EXCEL_OPEN"
    workerStage = "Abrir " & source
    CheckCancel
    If Not fs.FileExists(path) Then Err.Raise vbObjectError + 120, "T800", "O arquivo selecionado não foi encontrado."
    If fs.GetFile(path).Size > 41943040 Then Err.Raise vbObjectError + 121, "T800", "O arquivo ultrapassa 40 MB. Filtre a exportação antes de importar."
    Status "Abrindo o arquivo em modo somente leitura...", 0, 0
    On Error Resume Next
    Set excel = CreateObject("Excel.Application")
    If Err.Number <> 0 Then
        Err.Clear
        On Error GoTo 0
        errorCode = "EXCEL_NOT_FOUND"
        Err.Raise vbObjectError + 122, "T800", "Para importar XLS/XLSX é necessário Microsoft Excel neste computador. Como alternativa, exporte o arquivo para CSV ou TSV."
    End If
    excel.Visible = False
    excel.DisplayAlerts = False
    excel.EnableEvents = False
    excel.AskToUpdateLinks = False
    Err.Clear
    On Error GoTo 0
    excel.AutomationSecurity = 3
    On Error Resume Next
    excel.Calculation = -4135
    Err.Clear
    On Error GoTo 0
    Set book = excel.Workbooks.Open(path, 0, True)
    CheckCancel
    errorCode = "EXCEL_READ"
    Set chosen = Nothing
    best = 0
    For Each sheet In book.Worksheets
        CheckCancel
        workerStage = "Identificar cabeçalhos de " & source & " na aba " & CStr(sheet.Name)
        Status workerStage & "...", 0, 0
        score = HeaderScore(sheet, source)
        If score > best Then best = score: Set chosen = sheet
        If score = 3 Then Exit For
    Next
    If chosen Is Nothing Or best < 3 Then
        errorCode = "EXCEL_HEADERS"
        Err.Raise vbObjectError + 123, "T800", "Não encontrei os cabeçalhos esperados para " & source & ". Verifique se selecionou o relatório correto."
    End If
    workerStage = "Ler dados de " & source & " na aba " & CStr(chosen.Name)
    Status workerStage & "...", 0, 0
    If IsStockSource(source) Then
        Set chosen = FindStockSheet(book)
        If chosen Is Nothing Then Err.Raise vbObjectError + 147, "T800", "O arquivo exportado não possui uma única tabela identificável da MB52."
        WriteWorkbookResult book, chosen, source, Param("exportFile", path)
        Exit Sub
    End If
    rows = chosen.UsedRange.Rows.Count
    cols = chosen.UsedRange.Columns.Count
    If rows * CDbl(cols) > 2000000 Then Err.Raise vbObjectError + 124, "T800", "A área usada do Excel ultrapassa 2 milhões de células. Remova linhas/colunas vazias excedentes ou exporte como CSV."
    values = chosen.UsedRange.Value2
    If Not IsArray(values) Then Err.Raise vbObjectError + 125, "T800", "A planilha selecionada não contém uma tabela."
    Set stream = fs.CreateTextFile(outputPath & ".partial", True, True)
    stream.Write "{""ok"":true,""source"":" & Q(source) & ",""sheet"":" & Q(chosen.Name) & ",""rows"":["
    For r = 1 To rows
        If r Mod 500 = 0 Then CheckCancel: Status "Lendo " & source & ": " & r & " de " & rows & " linhas...", r, rows
        line = "["
        For c = 1 To cols
            If c > 1 Then line = line & ","
            If VarType(values(r,c)) = vbError Then
                errorCode = "EXCEL_CELL_ERROR"
                Err.Raise vbObjectError + 152, "T800", "A aba " & CStr(chosen.Name) & " contém uma célula de erro na linha " & (chosen.UsedRange.Row + r - 1) & ", coluna " & (chosen.UsedRange.Column + c - 1) & ". Corrija essa célula e selecione o arquivo novamente. A lista anterior foi mantida."
            End If
            line = line & J(values(r,c))
        Next
        If r > 1 Then stream.Write ","
        stream.Write line & "]"
    Next
    CheckCancel
    stream.Write "]}"
    stream.Close
    Set stream = Nothing
    book.Close False
    excel.Quit
    Set book = Nothing
    Set excel = Nothing
    workerStage = "Finalizar leitura de " & source
    If fs.FileExists(outputPath) Then fs.DeleteFile outputPath, True
    fs.MoveFile outputPath & ".partial", outputPath
End Sub

' ============================================================================
' MODO ARQUIVOS: lê o Excel que o usuário exportou do SAP. Só lê, numa cópia.
' Não abre, não clica e não fala com o SAP. Só aceita pasta de trabalho com uma
' aba, como a exportação do SAP: as planilhas de BOM e de controle têm várias.
' ============================================================================
Sub OpenReader
    On Error Resume Next
    Set excel = CreateObject("Excel.Application")
    If Err.Number <> 0 Then
        Err.Clear
        On Error GoTo 0
        errorCode = "EXCEL_NOT_FOUND"
        Err.Raise vbObjectError + 156, "T800", "O Microsoft Excel deste computador não pôde ser iniciado para ler o arquivo."
    End If
    On Error GoTo 0
    excel.Visible = False : excel.DisplayAlerts = False
    excel.EnableEvents = False : excel.AskToUpdateLinks = False
    excel.AutomationSecurity = 3
End Sub
Sub OpenCopy(path)
    Dim copyPath
    copyPath = SnapshotReportFile(path, "arquivo")
    CheckWorkbookSignature copyPath
    Set book = excel.Workbooks.Open(copyPath, 0, True)
End Sub
Sub CloseCopy
    On Error Resume Next
    If Not (book Is Nothing) Then book.Close False
    Set book = Nothing
    If readCopyPath <> "" Then
        If fs.FileExists(readCopyPath) Then fs.DeleteFile readCopyPath, True
    End If
    readCopyPath = ""
End Sub
' Que relatório é este? Devolve "MB51|1|", "MB52|1|7000,7001" ou "". O 1 diz que tem UM básica.
Function TableKind(values, rows, cols)
    Dim r, c, s, head, last, mat, plant, depot, unit, free, ord, qty, move, list, value
    TableKind = "" : last = rows
    If last > 60 Then last = 60
    For r = 1 To last
        mat = 0 : plant = 0 : depot = 0 : unit = 0 : free = 0 : ord = 0 : qty = 0 : move = 0
        For c = 1 To cols
            If VarType(values(r,c)) = vbString Then
                s = Normal(values(r,c))
                Select Case s
                    Case "material", "matnr", "codigomaterial", "codigosap" : mat = c
                    Case "centro", "cen", "plant", "werks" : plant = c
                    Case "deposito", "dep", "storagelocation", "lgort" : depot = c
                    Case "umbasica", "umbas", "umb", "unidadebasica", "unidmedidabasica", "unidadedemedidabasica", "baseunitofmeasure", "baseunit", "meins" : unit = c
                    Case "utilizacaolivre", "livreutilizacao", "unrestricted", "unrestricteduse", "unrestrictedusestock", "labst" : free = c
                    Case "ordem", "ordemdeproducao", "op", "order", "productionorder", "aufnr" : ord = c
                    Case "quantidade", "quantity", "menge", "qtd", "qtdumb", "qtdumbasica", "quantidadeumb", "quantidadeemumbasica", "quantidadeumbasica" : qty = c
                    Case "tipodemovimento", "tipodemov", "tipomovimento", "tipomov", "movementtype", "bwart", "tmv", "tm" : move = c
                End Select
            End If
        Next
        If mat > 0 And plant > 0 And depot > 0 And ord > 0 And qty > 0 And move > 0 Then
            TableKind = "MB51|" & Abs(unit > 0) & "|"
            Exit Function
        End If
        If mat > 0 And plant > 0 And depot > 0 And free > 0 Then
            list = ","
            For head = r + 1 To rows
                If VarType(values(head,depot)) <> vbError Then
                    value = Trim(CStr(values(head,depot)))
                    If IsStockSource(value) Then
                        If InStr(list, "," & value & ",") = 0 Then list = list & value & ","
                    End If
                End If
            Next
            If Len(list) > 1 Then list = Mid(list, 2, Len(list) - 2) Else list = ""
            TableKind = "MB52|" & Abs(unit > 0) & "|" & list
            Exit Function
        End If
    Next
End Function
Function BookKind()
    Dim sheet, rows, cols, values
    BookKind = ""
    If book.Worksheets.Count <> 1 Then Exit Function
    Set sheet = book.Worksheets(1)
    rows = sheet.UsedRange.Rows.Count : cols = sheet.UsedRange.Columns.Count
    If rows < 2 Or cols < 5 Or rows * CDbl(cols) > 2000000 Then Exit Function
    values = sheet.UsedRange.Value2
    If IsArray(values) Then BookKind = TableKind(values, rows, cols)
End Function
Function OneKind(path)
    Dim kind, parts, why
    On Error Resume Next
    kind = "" : why = ""
    OpenCopy path
    If Err.Number = 0 Then kind = BookKind()
    If Err.Number <> 0 Then why = Err.Description : kind = ""
    Err.Clear
    CloseCopy
    If kind = "" Then kind = "|0|"
    parts = Split(kind, "|")
    OneKind = "{""kind"":" & Q(parts(0)) & ",""unit"":" & LCase(CStr(CBool(parts(1) = "1"))) & ",""depots"":["
    If parts(2) <> "" Then OneKind = OneKind & """" & Replace(parts(2), ",", """,""") & """"
    OneKind = OneKind & "],""error"":" & Q(why) & "}"
End Function
Sub FileKinds
    Dim f, list, i, out
    workerStage = "Ver que relatório é cada arquivo"
    errorCode = "SAP_EXPORT_FILE"
    Set f = fs.OpenTextFile(Param("ordersFile", ""), 1, False, -1)
    list = Split(f.ReadAll, vbCrLf)
    f.Close
    OpenReader
    out = ""
    For i = 0 To UBound(list)
        CheckCancel
        If out <> "" Then out = out & ","
        out = out & OneKind(list(i))
    Next
    SaveText outputPath, "{""ok"":true,""files"":[" & out & "]}"
End Sub
Sub ReadUserFile
    Dim source, path
    source = Param("source", "") : path = Param("file", "")
    workerStage = "Ler o arquivo exportado"
    errorCode = "SAP_EXPORT_FILE"
    If source <> "MB51" And Not IsStockSource(source) Then Err.Raise vbObjectError + 170, "T800", "Relatório não autorizado."
    OpenReader
    OpenCopy path
    If Left(BookKind(), 4) <> Left(IIfText(source = "MB51", "MB51", "MB52"), 4) Then Err.Raise vbObjectError + 157, "T800", "O arquivo mudou depois que eu o reconheci. Exporte de novo."
    WriteWorkbookResult book, book.Worksheets(1), source, path
End Sub
Function IIfText(condition, yes, no)
    If condition Then IIfText = yes Else IIfText = no
End Function

' ============================================================================
' E-MAIL DE FALTAS: sai pelo Outlook clássico deste usuário, com a conta dele.
' Destinatários, assunto e corpo vêm prontos do site. self=1 manda só para o
' próprio usuário (teste). Precisa do Outlook clássico; o "novo Outlook" não
' aceita automação.
' ============================================================================
Sub SendOutlook
    Dim app, names, mail, f, html, address, missing, i, subject
    errorCode = "OUTLOOK"
    workerStage = "Abrir o Outlook"
    Set f = fs.OpenTextFile(Param("bodyFile", ""), 1, False, -1)
    html = f.ReadAll
    f.Close
    subject = Param("subject", "")
    Set app = OpenOutlook(names)
    workerStage = "Montar o e-mail"
    Set mail = app.CreateItem(0)
    mail.Subject = subject
    OutlookFiles mail
    mail.HTMLBody = html
    If Param("self", "0") = "1" Then
        OutlookRecipient mail, CStr(names.CurrentUser.Address), 1
    Else
        For Each address In Split(Param("to", ""), ";")
            If Trim(address) <> "" Then OutlookRecipient mail, Trim(address), 1
        Next
        For Each address In Split(Param("cc", ""), ";")
            If Trim(address) <> "" Then OutlookRecipient mail, Trim(address), 2
        Next
    End If
    If mail.Recipients.Count = 0 Then Err.Raise vbObjectError + 151, "T800", "O e-mail está sem destinatário."
    If Not mail.Recipients.ResolveAll Then
        missing = ""
        For i = 1 To mail.Recipients.Count
            If Not mail.Recipients.Item(i).Resolved Then missing = missing & " " & mail.Recipients.Item(i).Name
        Next
        Err.Raise vbObjectError + 152, "T800", "O Outlook não reconheceu:" & missing
    End If
    CheckCancel
    workerStage = "Enviar o e-mail"
    Status "Enviando o e-mail do BOM × OP pelo Outlook", 0, 0
    missing = ""
    On Error Resume Next
    mail.Send
    If Err.Number <> 0 Then missing = Err.Description & " (" & Err.Number & ")"
    Err.Clear
    On Error GoTo 0
    If missing <> "" Then Err.Raise vbObjectError + 153, "T800", "O Outlook não deixou enviar: " & missing & ". Se ele abriu uma janela pedindo permissão, clique em Permitir e tente de novo."
    Set mail = Nothing
    ' Já foi entregue ao Outlook. Daqui em diante nada pode virar erro, para o site não mandar de novo.
    SaveText outputPath, "{""ok"":true,""format"":""email"",""note"":" & Q(OutboxNote(names, subject)) & "}"
End Sub
Function OpenOutlook(ByRef names)
    Dim app, wasOpen
    Set app = Nothing
    wasOpen = True
    On Error Resume Next
    Set app = GetObject(, "Outlook.Application")
    Err.Clear
    If app Is Nothing Then wasOpen = False: Set app = CreateObject("Outlook.Application")
    Err.Clear
    On Error GoTo 0
    If app Is Nothing Then Err.Raise vbObjectError + 150, "T800", "Não consegui abrir o Outlook. É preciso o Outlook clássico instalado e com a sua conta; o novo Outlook não aceita automação."
    Set names = app.GetNamespace("MAPI")
    If Not wasOpen Then names.Logon "", "", False, False
    Set OpenOutlook = app
End Function
' ============================================================================
' CAIXA DE ENTRADA: procura códigos de material nos e-mails dos últimos dias.
' Só leitura: não abre, não marca como lido, não move e não apaga nada. Lê o
' assunto, o corpo e o NOME dos anexos (não o conteúdo deles). Para o site vão
' só assunto, remetente, data e o trecho em volta do código.
' ============================================================================
Sub ScanInbox
    Dim app, names, items, mail, f, code, wanted, texts, hits, days, limit, scanned, unread, partial, started, received, k, token, found, text, lower, digits, failed, entry
    Const MAX_MAILS = 12000
    errorCode = "OUTLOOK"
    workerStage = "Abrir o Outlook"
    Set wanted = CreateObject("Scripting.Dictionary")
    Set texts = CreateObject("Scripting.Dictionary")
    Set hits = CreateObject("Scripting.Dictionary")
    Set f = fs.OpenTextFile(Param("ordersFile", ""), 1, False, -1)
    For Each code In Split(Replace(f.ReadAll, vbCr, ""), vbLf)
        code = Trim(code)
        If code <> "" Then
            digits = InboxDigits(code)
            If digits = "" Then
                texts(LCase(code)) = code
            Else
                ' "12345678-00" também aparece como 12345678 ou 1234567800.
                InboxWant wanted, Replace(digits, "-", ""), code
                If InStr(digits, "-") > 0 Then InboxWant wanted, Left(digits, InStr(digits, "-") - 1), code
            End If
        End If
    Next
    f.Close
    Set app = OpenOutlook(names)
    workerStage = "Ler a caixa de entrada"
    days = CLng(Param("days", "90"))
    limit = DateAdd("d", -days, Now)
    Set items = names.GetDefaultFolder(6).Items
    items.Sort "[ReceivedTime]", True
    Set token = New RegExp
    token.Global = True
    token.Pattern = "\d{5,}"
    scanned = 0: unread = 0: partial = False: started = Now
    Set mail = items.GetFirst
    Do While Not mail Is Nothing
        If scanned Mod 25 = 0 Then
            CheckCancel
            Status "Procurando os materiais nos e-mails (" & scanned & " lidos)", 0, 0
            If DateDiff("n", started, Now) >= 12 Then partial = True: Exit Do
        End If
        If scanned >= MAX_MAILS Then partial = True: Exit Do
        received = Empty: text = "": failed = False
        On Error Resume Next
        received = mail.ReceivedTime
        Err.Clear
        On Error GoTo 0
        If IsDate(received) Then
            If received < limit Then Exit Do
        End If
        text = InboxText(mail, failed)
        scanned = scanned + 1
        If failed Then unread = unread + 1
        If Not InboxOwn(text) Then
            Set found = CreateObject("Scripting.Dictionary")
            For Each k In token.Execute(text)
                If wanted.Exists(CStr(k.Value)) Then
                    For Each code In Split(wanted(CStr(k.Value)), "|")
                        If Not found.Exists(code) Then found(code) = k.FirstIndex + 1
                    Next
                End If
            Next
            lower = LCase(text)
            For Each k In texts.Keys
                If InStr(lower, k) > 0 Then found(texts(k)) = InStr(lower, k)
            Next
            For Each code In found.Keys
                InboxHit hits, code, mail, text, found(code)
            Next
        End If
        Set mail = items.GetNext
    Loop
    text = ""
    For Each code In hits.Keys
        If text <> "" Then text = text & ","
        entry = hits(code)
        text = text & "{""material"":" & Q(code) & ",""count"":" & entry(0) & ",""mails"":[" & entry(1) & "]}"
    Next
    SaveText outputPath, "{""ok"":true,""format"":""inbox"",""scanned"":" & scanned & ",""unread"":" & unread & ",""partial"":" & InboxFlag(partial) & ",""materials"":[" & text & "]}"
End Sub
Function InboxFlag(value)
    If value Then InboxFlag = "true" Else InboxFlag = "false"
End Function
' Só números, com ou sem o sufixo "-00". Outro formato de código é procurado como texto.
Function InboxDigits(code)
    Dim re
    InboxDigits = ""
    Set re = New RegExp
    re.Pattern = "^\d{5,}(-\d{1,3})?$"
    If re.Test(code) Then InboxDigits = code
End Function
Sub InboxWant(wanted, key, code)
    If wanted.Exists(key) Then
        If InStr("|" & wanted(key) & "|", "|" & code & "|") = 0 Then wanted(key) = wanted(key) & "|" & code
    Else
        wanted(key) = code
    End If
End Sub
' Assunto na primeira linha, corpo e nomes dos anexos. failed = o Outlook não deixou ler o corpo.
Function InboxText(mail, ByRef failed)
    Dim subject, body, files, i
    subject = "": body = "": files = "": failed = False
    On Error Resume Next
    subject = CStr(mail.Subject)
    Err.Clear
    body = CStr(mail.Body)
    If Err.Number <> 0 Then failed = True
    Err.Clear
    For i = 1 To mail.Attachments.Count
        files = files & " " & CStr(mail.Attachments.Item(CLng(i)).FileName)
        If i >= 20 Then Exit For
    Next
    Err.Clear
    On Error GoTo 0
    InboxText = Replace(Replace(subject, vbCr, " "), vbLf, " ") & vbLf & body & vbLf & files
End Function
' O e-mail automático do próprio robô não conta. Resposta de alguém a ele conta.
Function InboxOwn(text)
    Dim subject
    subject = LCase(Trim(Left(text, InStr(text, vbLf) - 1)))
    If Left(subject, 7) = "[teste]" Then subject = Trim(Mid(subject, 8))
    InboxOwn = (Left(subject, 22) = "acompanhamento das ops" Or subject = "check boms")
End Function
Sub InboxHit(hits, code, mail, text, position)
    Dim entry, count, list, sender, received, start, piece, re
    count = 0: list = ""
    If hits.Exists(code) Then entry = hits(code): count = entry(0): list = entry(1)
    count = count + 1
    ' Do mais novo para o mais antigo: bastam três exemplos.
    If count <= 3 Then
        sender = "": received = ""
        On Error Resume Next
        sender = CStr(mail.SenderName)
        received = CStr(mail.ReceivedTime)
        Err.Clear
        On Error GoTo 0
        start = position - 70
        If start < 1 Then start = 1
        Set re = New RegExp
        re.Global = True
        re.Pattern = "\s+"
        piece = Trim(re.Replace(Mid(text, start, 180), " "))
        If list <> "" Then list = list & ","
        list = list & "{""subject"":" & Q(Left(text, InStr(text, vbLf) - 1)) & ",""from"":" & Q(sender) & ",""at"":" & Q(received) & ",""text"":" & Q(piece) & "}"
    End If
    hits(code) = Array(count, list)
End Sub
' Gráficos no corpo (com cid) e a planilha em anexo. Cada linha: arquivo em base64|nome|cid.
Sub OutlookFiles(mail)
    Dim f, line, part, target, item, folder
    If Param("filesFile", "") = "" Then Exit Sub
    workerStage = "Anexar os arquivos"
    folder = Param("filesDir", "")
    If Not fs.FolderExists(folder) Then fs.CreateFolder folder
    Set f = fs.OpenTextFile(Param("filesFile", ""), 1, False, -1)
    Do Until f.AtEndOfStream
        line = f.ReadLine
        If Trim(line) <> "" Then
            part = Split(line, "|")
            target = folder & "\" & part(1)
            Base64File part(0), target
            Set item = mail.Attachments.Add(target, 1, 0)
            If part(2) <> "" Then
                ' O corpo aponta para a imagem pelo cid; escondida, ela não aparece também na lista de anexos.
                item.PropertyAccessor.SetProperty "http://schemas.microsoft.com/mapi/proptag/0x3712001F", CStr(part(2))
                item.PropertyAccessor.SetProperty "http://schemas.microsoft.com/mapi/proptag/0x7FFE000B", True
            End If
        End If
    Loop
    f.Close
End Sub
Sub Base64File(source, target)
    Dim f, doc, node, stream
    Set f = fs.OpenTextFile(source, 1, False, -1)
    Set doc = CreateObject("MSXML2.DOMDocument.6.0")
    Set node = doc.createElement("arquivo")
    node.dataType = "bin.base64"
    node.text = f.ReadAll
    f.Close
    Set stream = CreateObject("ADODB.Stream")
    stream.Type = 1
    stream.Open
    stream.Write node.nodeTypedValue
    stream.SaveToFile target, 2
    stream.Close
End Sub
Sub OutlookRecipient(mail, address, kind)
    Dim recipient
    Set recipient = mail.Recipients.Add(address)
    recipient.Type = kind
End Sub
' Vazio quando saiu da Caixa de saída em até 90 segundos.
Function OutboxNote(names, subject)
    Dim i, k, waiting, items
    OutboxNote = ""
    On Error Resume Next
    names.SendAndReceive False
    Err.Clear
    For i = 1 To 45
        waiting = False
        Set items = Nothing
        Set items = names.GetDefaultFolder(4).Items
        For k = 1 To items.Count
            If CStr(items.Item(k).Subject) = subject Then waiting = True
        Next
        If Err.Number <> 0 Then Err.Clear: Exit Function
        If Not waiting Then Exit Function
        WScript.Sleep 2000
    Next
    OutboxNote = "Ele ainda está na Caixa de saída; o Outlook envia quando conectar."
End Function
' ============================================================================
' CO11N: apontamento do ônibus, uma OP por vez.
'   co11n-sim : digita a OP, dá Enter, lê o que o SAP propôs e sai sem gravar.
'   co11n-post: grava só se a OP continua na tela, a quantidade boa é 1 e o SAP
'               não mostrou erro, aviso nem pergunta. Sem a mensagem de gravação,
'               a OP fica "sem confirmação" e o site trava os próximos registros.
' ============================================================================
Sub RunCo11n(session, post)
    Dim op, status, message, fields, number, description, code, sent
    op = Param("op", "")
    status = "error": message = "": fields = "": sent = False
    errorCode = "WORKER_ERROR"
    On Error Resume Next
    ConfirmOrder session, op, post, status, message, fields, sent
    number = Err.Number: description = Err.Description: code = errorCode
    Err.Clear
    On Error GoTo 0
    If number <> 0 Then
        message = description
        If sent Then status = "uncertain": Journal op, "CO11N SEM CONFIRMACAO", description Else status = "error"
        If code = "CANCELLED" And Not sent Then message = "Cancelado antes de gravar."
    End If
    ' Sai sem gravar. Se ficou sem confirmação, deixa a tela para você ver.
    If status <> "uncertain" Then
        On Error Resume Next
        MigoLeave session
        Err.Clear
        On Error GoTo 0
    End If
    SaveText outputPath, "{""ok"":true,""format"":""co11n"",""ops"":[{""op"":" & Q(op) & ",""status"":" & Q(status) & ",""message"":" & Q(Left(message, 1200)) & ",""fields"":[" & fields & "]}]}"
End Sub
Sub ConfirmOrder(session, op, post, ByRef status, ByRef message, ByRef fields, ByRef sent)
    Dim field, quantity, shown, button, bar, kind, i, re, count
    workerStage = "Abrir a CO11N"
    Transaction session, "CO11N"
    Set field = Co11nField(session, "AFRUD-AUFNR")
    count = 0
    If field Is Nothing Then
        Co11nFields SafeControl(session, "wnd[0]/usr"), 0, fields, count
        status = "review": message = "A CO11N não mostrou o campo Ordem. " & MigoBar(session)
        Exit Sub
    End If
    workerStage = "Digitar a OP"
    field.Text = op
    session.findById("wnd[0]").sendVKey 0
    WScript.Sleep 500
    WaitReady session
    status = "review"
    If Not SafeControl(session, "wnd[1]") Is Nothing Then
        message = "O SAP abriu uma janela depois da OP: " & Left(PopupText(session), 500)
        On Error Resume Next
        session.findById("wnd[1]").sendVKey 12
        Err.Clear
        On Error GoTo 0
        Exit Sub
    End If
    bar = MigoBar(session): kind = MigoBarType(session)
    Co11nFields SafeControl(session, "wnd[0]/usr"), 0, fields, count
    If kind <> "" And kind <> "S" And kind <> "I" Then message = "O SAP avisou: " & bar: Exit Sub
    Set field = Co11nField(session, "AFRUD-AUFNR")
    shown = ""
    If Not field Is Nothing Then shown = Trim(CStr(field.Text))
    Do While Left(shown, 1) = "0": shown = Mid(shown, 2): Loop
    If shown <> op Then message = "A tela não ficou com a OP " & op & ". " & bar: Exit Sub
    Set re = New RegExp
    re.IgnoreCase = True
    re.Pattern = "j[aá] (foi )?(confirmad|apontad)|confirma[cç][aã]o final|already confirmed|finally confirmed"
    If re.Test(bar) Then message = "O SAP diz que esta OP já tem apontamento: " & bar: Exit Sub
    Set quantity = Co11nField(session, "AFRUD-LMNGA")
    shown = ""
    If Not quantity Is Nothing Then shown = Trim(CStr(quantity.Text))
    re.Pattern = "^1([.,]0{1,2})?$"
    If Not re.Test(shown) Then
        If shown = "" Then message = "O SAP não propôs a quantidade boa; nada foi gravado. " & bar Else message = "A quantidade boa na tela é " & shown & ", e não 1; nada foi gravado. " & bar
        Exit Sub
    End If
    status = "ready"
    message = "Quantidade boa 1. " & bar
    If Not post Then Exit Sub
    workerStage = "Gravar o apontamento"
    status = "review"
    Set button = MigoButton(session, Array("gravar", "salvar", "registrar", "save", "post"))
    If button Is Nothing Then message = "Não encontrei o botão de gravar da CO11N; nada foi gravado. " & MigoBar(session): Exit Sub
    CheckCancel
    Journal op, "CO11N GRAVANDO", "quantidade 1"
    sent = True
    button.press
    For i = 1 To 600
        WScript.Sleep 200
        If Not session.Busy Then Exit For
    Next
    bar = MigoBar(session): kind = MigoBarType(session)
    If session.Busy Then
        status = "uncertain": message = "O SAP ficou ocupado por mais de 2 minutos depois de gravar."
    ElseIf Not SafeControl(session, "wnd[1]") Is Nothing Then
        status = "uncertain": message = "O SAP abriu uma janela depois de gravar: " & Left(PopupText(session), 500)
    ElseIf kind = "E" Or kind = "A" Then
        ' Erro na barra com a tela aberta: o SAP recusou e não gravou.
        status = "review": message = "O SAP não gravou: " & bar
    Else
        re.Pattern = "confirma|gravad|salv|saved"
        If kind = "S" And re.Test(bar) Then status = "posted": message = bar Else status = "uncertain": message = "Cliquei em gravar, mas o SAP não confirmou. " & bar
    End If
    If status = "posted" Then Journal op, "CO11N GRAVADO", bar Else Journal op, "CO11N " & UCase(status), message
End Sub
Function Co11nField(session, name)
    Set Co11nField = MigoNamed(session, name, Array("GuiCTextField", "GuiTextField"))
End Function
' Tudo o que a tela mostra preenchido, para conferir no site antes de registrar.
Sub Co11nFields(control, depth, ByRef list, ByRef count)
    Dim i, kind, value, name, caption, isContainer
    If control Is Nothing Then Exit Sub
    If depth > 10 Or count >= 80 Then Exit Sub
    On Error Resume Next
    kind = "": name = "": value = "": caption = ""
    kind = CStr(control.Type)
    name = CStr(control.Name)
    If kind = "GuiTextField" Or kind = "GuiCTextField" Or kind = "GuiComboBox" Then
        value = Trim(CStr(control.Text))
    ElseIf kind = "GuiCheckBox" Or kind = "GuiRadioButton" Then
        If control.Selected Then value = "marcado"
    End If
    If value <> "" Then
        caption = Trim(CStr(control.LeftLabel.Text))
        If caption = "" Then caption = Trim(CStr(control.Tooltip))
        If caption = "" And (kind = "GuiCheckBox" Or kind = "GuiRadioButton") Then caption = Trim(CStr(control.Text))
        If count > 0 Then list = list & ","
        list = list & "{""name"":" & Q(name) & ",""label"":" & Q(caption) & ",""value"":" & Q(value) & "}"
        count = count + 1
    End If
    Err.Clear
    isContainer = False
    isContainer = control.ContainerType
    If isContainer Then
        For i = 0 To control.Children.Count - 1
            Co11nFields control.Children.ElementAt(CLng(i)), depth + 1, list, count
        Next
    End If
    Err.Clear
End Sub
' ============================================================================
' MIGO · CONSUMO (saída 261 para ordem)
' Um roteiro só para os dois modos: abre a MIGO uma vez, digita a OP, preenche
' o depósito, marca OK e clica em VERIFICAR. O farol da coluna Status decide:
' linha verde é consumida, linha vermelha é desmarcada e fica em falta.
'   migo-sim : para aí. Nada é lançado.
'   migo-post: só depois de o Verificar responder O.K. chama MigoPost, o único
'              lugar deste arquivo que aperta Registrar.
' Pergunta desconhecida, tela diferente ou registro sem confirmação param tudo.
' ============================================================================
Function MigoNamed(session, name, kinds)
    Dim kind, control
    Set MigoNamed = Nothing
    For Each kind In kinds
        Set control = Nothing
        On Error Resume Next
        Set control = session.findById("wnd[0]").FindByName(CStr(name), CStr(kind))
        Err.Clear
        On Error GoTo 0
        If Not control Is Nothing Then Set MigoNamed = control: Exit Function
    Next
End Function
' A tabela muda de objeto a cada rolagem; o caminho dela é guardado para achar na hora.
Function MigoTable(session)
    Dim table, id
    Set MigoTable = Nothing
    If migoPath <> "" Then
        Set table = SafeControl(session, migoPath)
        If Not table Is Nothing Then Set MigoTable = table: Exit Function
        migoPath = ""
    End If
    Set table = MigoNamed(session, "SAPLMIGOTV_GOITEM", Array("GuiTableControl"))
    If table Is Nothing Then Exit Function
    id = ""
    On Error Resume Next
    id = CStr(table.Id)
    Err.Clear
    On Error GoTo 0
    If InStr(id, "wnd[0]") > 0 Then migoPath = Mid(id, InStr(id, "wnd[0]"))
    Set MigoTable = table
End Function
Sub MigoStop(code, message)
    errorCode = code
    Err.Raise vbObjectError + 140, "T800", message
End Sub
' Coluna pelo nome técnico da célula ou, se a célula não existir, pelo título.
' Guarda a posição achada e só confere que ela ainda é a mesma coluna.
Function MigoColumn(table, field, titles)
    Dim i, title
    MigoColumn = -1
    If migoCols.Exists(field) Then
        i = migoCols(field)
        If i < table.Columns.Count Then
            If MigoIsField(table, i, field) Then MigoColumn = i: Exit Function
            For Each title In titles
                If MigoTitle(table, i) = title Then MigoColumn = i: Exit Function
            Next
        End If
        migoCols.Remove field
    End If
    For i = 0 To table.Columns.Count - 1
        If MigoIsField(table, i, field) Then MigoColumn = i: migoCols(field) = i: Exit Function
    Next
    For i = 0 To table.Columns.Count - 1
        For Each title In titles
            If MigoTitle(table, i) = title Then MigoColumn = i: migoCols(field) = i: Exit Function
        Next
    Next
End Function
Function MigoIsField(table, i, field)
    Dim name
    name = "": MigoIsField = False
    On Error Resume Next
    name = UCase(CStr(table.GetCell(CLng(0), CLng(i)).Name))
    Err.Clear
    On Error GoTo 0
    If name <> "" Then MigoIsField = (Right(name, Len(field) + 1) = "-" & field)
End Function
Function MigoTitle(table, i)
    MigoTitle = ""
    On Error Resume Next
    MigoTitle = LCase(Trim(CStr(table.Columns.ElementAt(CLng(i)).Title)))
    Err.Clear
End Function
Function MigoLayoutText(session)
    Dim i, list, table, bars, name
    list = "Colunas: "
    Set table = MigoTable(session)
    On Error Resume Next
    For i = 0 To table.Columns.Count - 1
        name = ""
        name = CStr(table.GetCell(CLng(0), CLng(i)).Name)
        list = list & MigoTitle(table, i) & "=" & name & "; "
    Next
    Set bars = session.findById("wnd[0]/tbar[1]")
    list = list & " Botões: "
    For i = 0 To bars.Children.Count - 1
        list = list & Trim(CStr(bars.Children.ElementAt(CLng(i)).Text)) & "/" & Trim(CStr(bars.Children.ElementAt(CLng(i)).Tooltip)) & "; "
    Next
    Err.Clear
    MigoLayoutText = list
End Function
Function MigoCol(table, which)
    If migoAt.Exists(which) Then MigoCol = migoAt(which): Exit Function
    Select Case which
        Case "line": MigoCol = MigoColumn(table, "ZEILE", Array("linha", "line"))
        Case "text": MigoCol = MigoColumn(table, "MAKTX", Array("txt.brv.material", "texto breve material", "mat. short text"))
        Case "ok": MigoCol = MigoColumn(table, "TAKE_IT", Array("ok"))
        Case "qty": MigoCol = MigoColumn(table, "ERFMG", Array("qtd.em umr", "qtd. em umr", "qty in une"))
        Case "unit": MigoCol = MigoColumn(table, "ERFME", Array("umr", "eun"))
        Case "mat": MigoCol = MigoColumn(table, "MATNR", Array("material"))
        Case "receiver": MigoCol = MigoColumn(table, "WEMPF", Array("recebedor", "goods recipient"))
        Case "light": MigoCol = MigoColumn(table, "STATUS_ICON", Array("status"))
        Case "depot": MigoCol = MigoColumn(table, "LGOBE", Array("depósito", "sloc", "stor. location"))
        Case "move": MigoCol = MigoColumn(table, "BWART", Array("tp.mov.", "tmv", "tipo de movimento", "tipo movimento", "mvt type", "movement type", "m"))
    End Select
End Function
' Confere as colunas uma vez por passada e guarda a posição de cada uma.
Sub MigoColumns(table)
    Dim which, col
    migoAt.RemoveAll
    For Each which In Array("line", "text", "ok", "qty", "unit", "mat", "receiver", "light", "depot", "move")
        col = MigoCol(table, which)
        If col >= 0 Then migoAt(which) = col
    Next
End Sub
' ---- Foto da página ------------------------------------------------------
' Ler célula por célula custa uma ida e volta ao SAP GUI por valor. O SAP GUI
' 7.70 PL3 em diante devolve a página inteira num texto só (GetObjectTree). A
' primeira foto é comparada com a leitura normal; se faltar algo ou não bater, o
' robô desliga a foto e segue lendo célula por célula.
Sub MigoGrab(session, table)
    Dim text, tokens, token, name, value, props, cell, key, first
    migoSnap.RemoveAll
    If migoFast = "no" Or migoPath = "" Then Exit Sub
    text = ""
    On Error Resume Next
    text = CStr(session.GetObjectTree(CStr(migoPath), Array("Id", "Text", "Selected", "IconName", "Tooltip", "Changeable")))
    If Err.Number <> 0 Then text = ""
    Err.Clear
    On Error GoTo 0
    If text = "" Then migoFast = "no": Exit Sub
    Set props = CreateObject("Scripting.Dictionary")
    Set tokens = migoParser.Execute(text)
    For Each token In tokens
        name = LCase(token.SubMatches(0))
        If name = "properties" Then
            MigoFrame props
            props.RemoveAll
        Else
            props(name) = MigoUnquote(token.SubMatches(1))
        End If
    Next
    MigoFrame props
    If migoFast = "" Then
        migoFast = "yes"
        For Each key In Array("text", "mat", "qty", "depot", "receiver", "line")
            For first = 0 To table.VisibleRowCount - 1
                If migoAt.Exists(key) Then
                    If migoSnap.Exists("t" & first & "," & migoAt(key)) Then
                        If migoSnap("t" & first & "," & migoAt(key)) <> MigoLive(table, first, key) Then migoFast = "no"
                    ElseIf key = "text" Then
                        If MigoLive(table, first, key) <> "" Then migoFast = "no"
                    End If
                End If
            Next
        Next
        If migoFast = "no" Then migoSnap.RemoveAll
    End If
End Sub
' Guarda uma célula da foto. O Id termina em nome[coluna,linha].
Sub MigoFrame(props)
    Dim id, p, q, place, key
    If Not props.Exists("id") Then Exit Sub
    id = props("id"): p = InStrRev(id, "[")
    If p = 0 Or Right(id, 1) <> "]" Or InStr(id, "tblSAPLMIGOTV_GOITEM/") = 0 Then Exit Sub
    place = Split(Mid(id, p + 1, Len(id) - p - 1), ",")
    If UBound(place) <> 1 Then Exit Sub
    If Not IsNumeric(place(0)) Or Not IsNumeric(place(1)) Then Exit Sub
    key = CLng(place(1)) & "," & CLng(place(0))
    q = InStrRev(id, "/")
    migoSnap("n" & key) = UCase(Mid(id, q + 1, p - q - 1))
    migoSnap("t" & key) = Trim(MigoProp(props, "text"))
    migoSnap("s" & key) = MigoYes(MigoProp(props, "selected"))
    migoSnap("i" & key) = Trim(MigoProp(props, "iconname"))
    migoSnap("p" & key) = Trim(MigoProp(props, "tooltip"))
    migoSnap("c" & key) = props.Exists("changeable") And Not MigoYes(MigoProp(props, "changeable"))
End Sub
Function MigoProp(props, name)
    MigoProp = ""
    If props.Exists(name) Then MigoProp = props(name)
End Function
Function MigoYes(value)
    value = LCase(Trim(value))
    MigoYes = (value = "true" Or value = "1" Or value = "-1" Or value = "x")
End Function
Function MigoUnquote(value)
    Dim p
    If Left(value, 1) <> """" Then MigoUnquote = value: Exit Function
    value = Mid(value, 2, Len(value) - 2)
    If InStr(value, "\") = 0 Then MigoUnquote = value: Exit Function
    value = Replace(value, "\\", ChrW(1))
    p = InStr(value, "\u")
    Do While p > 0
        value = Left(value, p - 1) & ChrW(CLng("&H" & Mid(value, p + 2, 4))) & Mid(value, p + 6)
        p = InStr(p + 1, value, "\u")
    Loop
    value = Replace(Replace(Replace(Replace(Replace(value, "\""", """"), "\/", "/"), "\n", " "), "\r", ""), "\t", " ")
    MigoUnquote = Replace(value, ChrW(1), "\")
End Function
Function MigoLive(table, row, which)
    MigoLive = ""
    If Not migoAt.Exists(which) Then Exit Function
    On Error Resume Next
    MigoLive = Trim(CStr(table.GetCell(CLng(row), CLng(migoAt(which))).Text))
    Err.Clear
End Function
' Texto de uma célula: da foto da página quando existe, senão direto do SAP.
Function MigoPlain(table, row, which)
    MigoPlain = ""
    If Not migoAt.Exists(which) Then Exit Function
    If migoSnap.Exists("t" & CLng(row) & "," & migoAt(which)) Then MigoPlain = migoSnap("t" & CLng(row) & "," & migoAt(which)) Else MigoPlain = MigoLive(table, row, which)
End Function
Function MigoMarked(table, row)
    Dim key
    key = "s" & CLng(row) & "," & MigoCol(table, "ok")
    If migoSnap.Exists(key) Then MigoMarked = migoSnap(key) Else MigoMarked = CBool(MigoCell(table, row, "ok").Selected)
End Function
Function MigoCellText(table, row, col)
    MigoCellText = ""
    If col < 0 Then Exit Function
    On Error Resume Next
    MigoCellText = Trim(CStr(table.GetCell(CLng(row), CLng(col)).Text))
    Err.Clear
End Function
Function MigoButton(session, words)
    Dim bars, bar, i, button, caption, tip, word
    Set MigoButton = Nothing
    For Each bar In Array("wnd[0]/tbar[1]", "wnd[0]/tbar[0]")
        Set bars = SafeControl(session, bar)
        If Not bars Is Nothing Then
            For i = 0 To bars.Children.Count - 1
                caption = "": tip = ""
                Set button = bars.Children.ElementAt(CLng(i))
                On Error Resume Next
                caption = LCase(Trim(CStr(button.Text)))
                tip = LCase(Trim(CStr(button.Tooltip)))
                Err.Clear
                On Error GoTo 0
                For Each word In words
                    If caption = word Or tip = word Or Left(tip, Len(word) + 1) = word & " " Then Set MigoButton = button: Exit Function
                Next
            Next
        End If
    Next
End Function
Sub MigoTexts(control, depth, ByRef text)
    Dim i, kind, subKind, r, c, cols, isContainer
    If depth > 8 Then Exit Sub
    On Error Resume Next
    kind = CStr(control.Type)
    If kind = "GuiLabel" Or kind = "GuiTextField" Or kind = "GuiStatusbar" Then
        If Trim(CStr(control.Text)) <> "" Then text = text & Trim(CStr(control.Text)) & " | "
    ElseIf kind = "GuiShell" Then
        subKind = CStr(control.SubType)
        If subKind = "GridView" Then
            Set cols = control.ColumnOrder
            For r = 0 To control.RowCount - 1
                If r >= control.FirstVisibleRow + control.VisibleRowCount Then control.FirstVisibleRow = CLng(r)
                For c = 0 To cols.Count - 1
                    text = text & Trim(CStr(control.GetCellValue(CLng(r), CStr(cols.ElementAt(CLng(c)))))) & " "
                Next
                text = text & " | "
            Next
        End If
    End If
    Err.Clear
    isContainer = False
    isContainer = control.ContainerType
    If isContainer Then
        For i = 0 To control.Children.Count - 1
            MigoTexts control.Children.ElementAt(CLng(i)), depth + 1, text
        Next
    End If
    Err.Clear
End Sub
Function PopupText(session)
    Dim text, popup
    text = ""
    PopupText = ""
    Set popup = SafeControl(session, "wnd[1]")
    If popup Is Nothing Then Exit Function
    On Error Resume Next
    text = CStr(popup.Text) & " | "
    Err.Clear
    On Error GoTo 0
    MigoTexts popup, 0, text
    PopupText = text
End Function
Function MigoBar(session)
    MigoBar = ""
    On Error Resume Next
    MigoBar = Trim(CStr(session.findById("wnd[0]/sbar").Text))
    Err.Clear
End Function
Function MigoBarType(session)
    MigoBarType = ""
    On Error Resume Next
    MigoBarType = UCase(CStr(session.findById("wnd[0]/sbar").MessageType))
    Err.Clear
End Function
' Só é chamada quando o robô mandou descartar a tela (Começar de novo ou sair).
' Pergunta que oferece gravar/registrar/lançar => Não. Outra pergunta de
' Sim/Não => Sim (descarta). Janela sem Sim/Não => para.
Sub MigoDiscardPopups(session)
    Dim text, asksSave, word, i, yes, no
    For i = 1 To 3
        If SafeControl(session, "wnd[1]") Is Nothing Then Exit Sub
        text = LCase(PopupText(session))
        asksSave = text
        For Each word In Array("não gravad", "nao gravad", "não salv", "nao salv", "não regist", "nao regist", "unsaved", "not saved", "not been saved")
            asksSave = Replace(asksSave, word, "")
        Next
        Set yes = SafeControl(session, "wnd[1]/usr/btnSPOP-OPTION1")
        Set no = SafeControl(session, "wnd[1]/usr/btnSPOP-OPTION2")
        If (InStr(asksSave, "grav") > 0 Or InStr(asksSave, "regist") > 0 Or InStr(asksSave, "salv") > 0 Or InStr(asksSave, "save") > 0 Or InStr(asksSave, "post") > 0 Or InStr(asksSave, "lanç") > 0) Then
            If no Is Nothing Then MigoStop "MIGO_POPUP", "A MIGO ofereceu gravar e não mostrou a opção Não; o robô parou. Texto: " & Left(text, 300)
            no.press
        ElseIf Not yes Is Nothing Then
            yes.press
        Else
            MigoStop "MIGO_POPUP", "A MIGO mostrou uma pergunta que o robô não reconhece; ele parou sem responder. Texto: " & Left(text, 300)
        End If
        WScript.Sleep 400
        WaitReady session
    Next
    If Not SafeControl(session, "wnd[1]") Is Nothing Then MigoStop "MIGO_POPUP", "A pergunta da MIGO continuou aberta; o robô parou."
End Sub
Sub MigoLeave(session)
    session.findById("wnd[0]/tbar[0]/okcd").Text = "/n"
    session.findById("wnd[0]").sendVKey 0
    WScript.Sleep 500
    WaitReady session
    MigoDiscardPopups session
End Sub
Function MigoOrderField(session)
    Set MigoOrderField = MigoNamed(session, "GODYNPRO-ORDER_NUMBER", Array("GuiCTextField", "GuiTextField"))
End Function
Sub MigoOpen(session)
    Dim action, refdoc
    sapStep = "abrir a MIGO"
    Transaction session, "MIGO"
    Set action = MigoNamed(session, "GODYNPRO-ACTION", Array("GuiComboBox"))
    If action Is Nothing Then MigoStop "MIGO_LAYOUT", "A MIGO não mostrou o campo Ação. " & MigoBar(session)
    If CStr(action.Key) <> "A07" Then action.Key = "A07": WaitReady session
    Set refdoc = MigoNamed(session, "GODYNPRO-REFDOC", Array("GuiComboBox"))
    If refdoc Is Nothing Then MigoStop "MIGO_LAYOUT", "A MIGO não mostrou o documento de referência."
    If CStr(refdoc.Key) <> "R08" Then refdoc.Key = "R08": WaitReady session
    If MigoOrderField(session) Is Nothing Then MigoStop "MIGO_LAYOUT", "A MIGO não mostrou o campo da ordem."
End Sub
Function MigoHasItems(session)
    Dim table, cText, cQty
    MigoHasItems = False
    Set table = MigoTable(session)
    If table Is Nothing Then Exit Function
    If table.RowCount < 1 Then Exit Function
    On Error Resume Next
    If table.VerticalScrollbar.Position <> 0 Then table.VerticalScrollbar.Position = CLng(0)
    Err.Clear
    On Error GoTo 0
    WaitReady session
    Set table = MigoTable(session)
    MigoColumns table
    cText = MigoCol(table, "text"): cQty = MigoCol(table, "qty")
    If cText < 0 Or cQty < 0 Then MigoStop "MIGO_LAYOUT", "Não reconheci as colunas da MIGO. " & MigoLayoutText(session)
    MigoHasItems = (MigoCellText(table, 0, cText) <> "" Or MigoCellText(table, 0, cQty) <> "")
End Function
' Deixa a tela pronta para a próxima OP SEM sair da MIGO. Só reabre se
' "Começar de novo" não existir ou não limpar os itens da OP anterior.
Sub MigoReady(session)
    Dim button
    If MigoOrderField(session) Is Nothing Then MigoOpen session: Exit Sub
    MigoDiscardPopups session
    If Not MigoHasItems(session) Then Exit Sub
    Set button = MigoButton(session, Array("começar de novo", "reiniciar", "restart"))
    If Not button Is Nothing Then
        sapStep = "Começar de novo"
        button.press
        WScript.Sleep 400
        WaitReady session
        MigoDiscardPopups session
        If Not MigoOrderField(session) Is Nothing Then
            If Not MigoHasItems(session) Then Exit Sub
        End If
    End If
    migoNote = "O robô precisou reabrir a MIGO. " & MigoLayoutText(session)
    MigoLeave session
    MigoOpen session
End Sub
' "1.234,5", "1,234.5", "12", "0,03". Um separador só com 3 casas ("1,250") é
' ambíguo: devolve Null, a não ser que o SAP já tenha mostrado qual é o decimal.
Function MigoNumber(value, dec)
    Dim s, p, c, whole, frac, lastDot, lastComma, sep
    MigoNumber = Null
    s = Replace(Trim(CStr(value)), " ", "")
    If s = "" Then Exit Function
    For p = 1 To Len(s)
        c = Mid(s, p, 1)
        If InStr("0123456789.,", c) = 0 Then Exit Function
    Next
    lastDot = InStrRev(s, "."): lastComma = InStrRev(s, ",")
    sep = dec
    If sep = "" Then
        If lastDot > 0 And lastComma > 0 Then
            If lastDot > lastComma Then sep = "." Else sep = ","
        ElseIf lastDot = 0 And lastComma = 0 Then
            sep = ","
        Else
            If lastDot > 0 Then sep = "." Else sep = ","
            p = InStrRev(s, sep)
            If InStr(s, sep) <> p Then
                If sep = "." Then sep = "," Else sep = "."
            ElseIf Len(s) - p = 3 And Left(s, p - 1) <> "0" Then
                Exit Function
            End If
        End If
    End If
    If sep = "." Then s = Replace(s, ",", "") Else s = Replace(s, ".", "")
    p = InStr(s, sep)
    If p = 0 Then
        whole = s: frac = ""
    Else
        whole = Left(s, p - 1): frac = Mid(s, p + 1)
        If InStr(frac, sep) > 0 Then Exit Function
    End If
    If whole = "" Then whole = "0"
    If Len(whole) > 12 Or Len(frac) > 6 Then Exit Function
    MigoNumber = CDbl(whole)
    If frac <> "" Then MigoNumber = MigoNumber + CDbl(frac) / (10 ^ Len(frac))
End Function
Sub MigoLearnDecimal(value)
    Dim lastDot, lastComma, s, p
    If migoDecimal <> "" Then Exit Sub
    s = Trim(CStr(value)): lastDot = InStrRev(s, "."): lastComma = InStrRev(s, ",")
    If lastDot > 0 And lastComma > 0 Then
        If lastDot > lastComma Then migoDecimal = "." Else migoDecimal = ","
        Exit Sub
    End If
    p = lastDot + lastComma
    If p = 0 Then Exit Sub
    If InStr(s, Mid(s, p, 1)) = p And (Len(s) - p <> 3 Or Left(s, p - 1) = "0") Then migoDecimal = Mid(s, p, 1)
End Sub
' ---- Quem é quem na lista ------------------------------------------------
' A ordenação pelo Status troca as linhas de lugar. Por isso cada linha é
' reconhecida pelo número da coluna Linha + material + texto; se o SAP renumerar,
' por material + texto + quantidade. Linha que não bate com nenhuma para tudo.
Sub MigoRemember(i)
    Dim key
    key = migoL(i, M_LINE) & "|" & migoL(i, M_MAT) & "|" & migoL(i, M_TEXT)
    If migoL(i, M_LINE) = "" Or migoKeys.Exists(key) Then migoKeys(key) = -1 Else migoKeys(key) = i
    key = migoL(i, M_MAT) & "|" & migoL(i, M_TEXT) & "|" & migoL(i, M_QTY)
    If migoTwins.Exists(key) Then migoTwins(key) = migoTwins(key) & "," & i Else migoTwins(key) = CStr(i)
End Sub
Function MigoWho(table, row, used, ticked)
    Dim mat, text, key, hit, pass
    MigoWho = -1
    mat = MigoPlain(table, row, "mat"): text = MigoPlain(table, row, "text")
    key = MigoPlain(table, row, "line") & "|" & mat & "|" & text
    If migoKeys.Exists(key) Then
        If migoKeys(key) >= 0 Then
            If Not used.Exists(CStr(migoKeys(key))) Then MigoWho = migoKeys(key)
        End If
    End If
    If MigoWho < 0 Then
        key = mat & "|" & text & "|" & MigoPlain(table, row, "qty")
        If migoTwins.Exists(key) Then
            For pass = 1 To 2
                For Each hit In Split(migoTwins(key), ",")
                    If MigoWho < 0 And Not used.Exists(hit) Then
                        If pass = 2 Or migoL(CLng(hit), M_TICK) = ticked Then MigoWho = CLng(hit)
                    End If
                Next
            Next
        End If
    End If
    If MigoWho < 0 Then MigoStop "MIGO_LAYOUT", "A linha do material " & mat & " mudou na MIGO durante a conferência."
    used(CStr(MigoWho)) = True
End Function
' Depois de ordenar, anota em que lugar cada linha ficou.
Sub MigoMap(session)
    Dim used, pos, table, first, visible, r
    Set used = CreateObject("Scripting.Dictionary")
    pos = 0
    Do While pos < migoCount
        CheckCancel
        Set table = MigoPage(session, pos, first, visible)
        MigoGrab session, table
        For r = pos - first To visible - 1
            If first + r >= migoCount Then Exit For
            migoL(MigoWho(table, r, used, True), M_POS) = first + r
        Next
        pos = first + visible
    Loop
    migoMoved = False
End Sub
' Mostra a página que contém a posição pedida e devolve a tabela nova.
Function MigoPage(session, pos, ByRef first, ByRef visible)
    If Not MigoScroll(session, pos) Then MigoStop "MIGO_LAYOUT", "A lista da MIGO não rolou até a linha " & (pos + 1) & "."
    Set MigoPage = MigoTable(session)
    first = MigoPage.VerticalScrollbar.Position
    visible = MigoPage.VisibleRowCount
End Function
' Rola até a linha e confere que ela é a mesma que foi lida.
Function MigoSeek(session, index, ByRef row)
    Dim table, first, visible
    If migoMoved Then MigoMap session
    Set table = MigoPage(session, migoL(index, M_POS), first, visible)
    row = migoL(index, M_POS) - first
    If MigoPlain(table, row, "text") <> migoL(index, M_TEXT) Or MigoPlain(table, row, "mat") <> migoL(index, M_MAT) Then MigoStop "MIGO_LAYOUT", "A linha " & (index + 1) & " da MIGO mudou durante a conferência."
    Set MigoSeek = table
End Function
' Muda o OK da linha que está na tela e lê de volta.
Sub MigoTick(session, ByRef table, row, index, wanted)
    Dim cell, shown
    migoChecked = False
    Set cell = MigoCell(table, row, "ok")
    If cell Is Nothing Then MigoStop "MIGO_LAYOUT", "Não achei o OK da linha " & (index + 1) & "."
    If CBool(cell.Selected) = wanted Then Exit Sub
    cell.Selected = wanted
    shown = Not wanted
    On Error Resume Next
    shown = CBool(cell.Selected)
    If Err.Number <> 0 Then
        Err.Clear
        Set table = MigoTable(session)
        shown = CBool(MigoCell(table, row, "ok").Selected)
        Err.Clear
    End If
    On Error GoTo 0
    If shown <> wanted Then MigoStop "MIGO_LAYOUT", "Não consegui mudar o OK da linha " & (index + 1) & "."
End Sub
Sub MigoSetTick(session, index, wanted)
    Dim table, row
    Set table = MigoSeek(session, index, row)
    MigoTick session, table, row, index, wanted
End Sub
Sub MigoOff(session, ByRef table, row, index, state, message)
    MigoTick session, table, row, index, False
    migoL(index, M_TICK) = False
    migoL(index, M_OPEN) = False
    migoL(index, M_POST) = 0
    migoL(index, M_STATE) = state
    migoL(index, M_MSG) = message
End Sub
Sub MigoUntick(session, index, state, message)
    Dim table, row
    Set table = MigoSeek(session, index, row)
    MigoOff session, table, row, index, state, message
End Sub
' Célula de uma linha, só se for mesmo do campo pedido. O nome técnico é aprendido
' na primeira vez; se nesta linha a posição mostrar outro campo, procura o certo.
Function MigoCell(table, row, which)
    Dim col, cell, name, i
    Set MigoCell = Nothing
    col = MigoCol(table, which)
    If col < 0 Then Exit Function
    Set cell = Nothing: name = ""
    On Error Resume Next
    Set cell = table.GetCell(CLng(row), CLng(col))
    name = CStr(cell.Name)
    Err.Clear
    On Error GoTo 0
    If cell Is Nothing Then Exit Function
    If name <> "" And Not migoNames.Exists(which) Then migoNames(which) = name
    If name = "" Or Not migoNames.Exists(which) Then Set MigoCell = cell: Exit Function
    If name = migoNames(which) Then Set MigoCell = cell: Exit Function
    For i = 0 To table.Columns.Count - 1
        Set cell = Nothing: name = ""
        On Error Resume Next
        Set cell = table.GetCell(CLng(row), CLng(i))
        name = CStr(cell.Name)
        Err.Clear
        On Error GoTo 0
        If name = migoNames(which) Then Set MigoCell = cell: Exit Function
    Next
End Function
Function MigoRead(table, row, which)
    Dim cell
    MigoRead = ""
    Set cell = MigoCell(table, row, which)
    If cell Is Nothing Then Exit Function
    On Error Resume Next
    MigoRead = Trim(CStr(cell.Text))
    Err.Clear
End Function
' Escreve e lê de volta. True só se o valor ficou no campo certo.
Function MigoPut(table, row, which, value)
    Dim cell, shown
    MigoPut = False
    Set cell = MigoCell(table, row, which)
    If cell Is Nothing Then Exit Function
    shown = ""
    On Error Resume Next
    shown = Trim(CStr(cell.Text))
    If shown <> value Then
        cell.Text = value
        Err.Clear
        shown = ""
        shown = Trim(CStr(cell.Text))
    End If
    Err.Clear
    On Error GoTo 0
    MigoPut = (shown = value)
End Function
' Preenche a página inteira de uma vez e tira outra foto para conferir. Só vale
' para a linha em que os três campos ficaram certos; as outras passam pelo MigoFill,
' que confere campo por campo.
Sub MigoFillPage(session, table, top, op, depot)
    Dim r, i, last, good, sent
    Set sent = CreateObject("Scripting.Dictionary")
    last = table.VisibleRowCount - 1
    If top + last >= migoCount Then last = migoCount - 1 - top
    If migoFast = "yes" And migoNames.Exists("ok") And migoNames.Exists("depot") And migoNames.Exists("receiver") Then
        For r = 0 To last
            i = top + r
            If migoL(i, M_OPEN) And Not migoSkip.Exists(op & "|" & UCase(migoL(i, M_MAT))) Then
                If MigoOurs(r, "depot") And MigoOurs(r, "receiver") And MigoOurs(r, "ok") Then
                    If Not migoSnap("c" & r & "," & migoAt("ok")) Then
                        On Error Resume Next
                        table.GetCell(CLng(r), CLng(migoAt("depot"))).Text = depot
                        table.GetCell(CLng(r), CLng(migoAt("receiver"))).Text = op
                        table.GetCell(CLng(r), CLng(migoAt("ok"))).Selected = True
                        Err.Clear
                        On Error GoTo 0
                        sent(i) = True
                    End If
                End If
            End If
        Next
        MigoGrab session, table
    End If
    For r = 0 To last
        i = top + r
        If migoL(i, M_OPEN) Then
            good = False
            If sent.Exists(i) Then
                If migoSnap.Exists("s" & r & "," & migoAt("ok")) Then good = MigoPlain(table, r, "depot") = depot And MigoPlain(table, r, "receiver") = op And migoSnap("s" & r & "," & migoAt("ok"))
            End If
            If good Then
                migoL(i, M_TICK) = True: migoL(i, M_PUT) = True: migoL(i, M_OPEN) = False
                migoL(i, M_STATE) = "unknown": migoL(i, M_MSG) = ""
            Else
                MigoFill table, r, i, op, depot
                ' A linha estava certa e a foto disse que não: depois de algumas, para de usar a foto.
                If sent.Exists(i) And migoL(i, M_TICK) Then migoDoubt = migoDoubt + 1
                If migoDoubt > 9 Then migoFast = "no": migoSnap.RemoveAll
            End If
        End If
    Next
End Sub
' O nome técnico na foto é o do campo que o robô vai escrever?
Function MigoOurs(row, which)
    Dim key
    MigoOurs = False
    key = "n" & row & "," & migoAt(which)
    If migoSnap.Exists(key) Then MigoOurs = (Right(migoSnap(key), Len(migoNames(which))) = UCase(migoNames(which)))
End Function
' Uma linha: depósito, Recebedor com o número da OP e, só se os dois ficaram, OK.
Sub MigoFill(table, row, i, op, depot)
    Dim missing, cell, ticked, locked
    missing = "": migoChecked = False
    migoL(i, M_OPEN) = False
    If migoSkip.Exists(op & "|" & UCase(migoL(i, M_MAT))) Then MigoHold table, row, i: Exit Sub
    ' Linha que o SAP mostra mas não deixa marcar: passa direto, sem tentar preencher.
    locked = False
    Set cell = MigoCell(table, row, "ok")
    On Error Resume Next
    locked = Not CBool(cell.Changeable) And Not CBool(cell.Selected)
    If Err.Number <> 0 Then locked = False
    Err.Clear
    On Error GoTo 0
    If locked Then
        migoL(i, M_TICK) = False: migoL(i, M_PUT) = False: migoL(i, M_STATE) = "error"
        migoL(i, M_MSG) = "A MIGO não deixa marcar esta linha."
        Exit Sub
    End If
    migoL(i, M_PUT) = MigoPut(table, row, "depot", depot)
    If Not migoL(i, M_PUT) Then missing = "o depósito " & depot
    If Not MigoPut(table, row, "receiver", op) Then
        If missing <> "" Then missing = missing & " e "
        missing = missing & "o Recebedor"
    End If
    ticked = False
    On Error Resume Next
    If CBool(cell.Selected) <> (missing = "") Then cell.Selected = (missing = "")
    If missing = "" Then ticked = CBool(cell.Selected)
    If Err.Number <> 0 Then ticked = False
    Err.Clear
    On Error GoTo 0
    migoL(i, M_TICK) = ticked
    If ticked Then
        migoL(i, M_STATE) = "unknown": migoL(i, M_MSG) = ""
    Else
        migoL(i, M_STATE) = "error"
        migoL(i, M_OPEN) = True
        If missing = "" Then migoL(i, M_MSG) = "A MIGO não deixou marcar OK." Else migoL(i, M_MSG) = "A MIGO não deixou preencher " & missing & "."
    End If
End Sub
' Material que o robô estornou por consumo extra: a BOM do site já está atendida.
' A linha fica sem OK, para não consumir de novo o que acabou de ser devolvido.
Sub MigoHold(table, row, i)
    Dim cell
    Set cell = MigoCell(table, row, "ok")
    On Error Resume Next
    If CBool(cell.Selected) Then cell.Selected = False
    Err.Clear
    On Error GoTo 0
    migoL(i, M_TICK) = False
    migoL(i, M_POST) = 0
    migoL(i, M_STATE) = "held"
    migoL(i, M_MSG) = "Estornado por consumo extra; não consome de novo."
End Sub
' Enter para o SAP processar o que foi digitado. Janela que abrir é cancelada, nunca confirmada.
Sub MigoEnter(session)
    sapStep = "Enter depois de preencher até a linha " & migoCount
    session.findById("wnd[0]").sendVKey 0
    WaitReady session
    MigoShut session
End Sub
Sub MigoShut(session)
    If SafeControl(session, "wnd[1]") Is Nothing Then Exit Sub
    On Error Resume Next
    session.findById("wnd[1]").sendVKey 12
    Err.Clear
    On Error GoTo 0
    WScript.Sleep 300
    WaitReady session
    If Not SafeControl(session, "wnd[1]") Is Nothing Then MigoStop "MIGO_POPUP", "A MIGO abriu uma janela depois do preenchimento e ela não fechou: " & Left(PopupText(session), 300)
End Sub
' Rola a lista. False quando a linha pedida não existe na tela.
Function MigoScroll(session, index)
    Dim table, top, attempt
    MigoScroll = False
    For attempt = 1 To 4
        Set table = MigoTable(session)
        If table Is Nothing Then MigoStop "MIGO_LAYOUT", "A lista de itens da MIGO sumiu da tela."
        top = table.VerticalScrollbar.Position
        If index >= top And index < top + table.VisibleRowCount Then MigoScroll = True: Exit Function
        If attempt = 4 Then Exit Function
        If attempt > 1 Then
            If index >= table.RowCount Then Exit Function
            ' Um aviso do SAP na linha recém-preenchida segura a rolagem; o Enter passa por ele.
            MigoEnter session
            Set table = MigoTable(session)
        End If
        sapStep = "rolar até a linha " & (index + 1)
        On Error Resume Next
        table.VerticalScrollbar.Position = CLng(index)
        Err.Clear
        On Error GoTo 0
        WaitReady session
    Next
End Function
' Lê e preenche do começo ao fim da lista, seja qual for o tamanho: depósito,
' Recebedor (número da OP) e OK. Para quando não existe mais item: linha em
' branco ou lista que não rola mais.
Sub MigoLoad(session, op, depot)
    Dim table, which, visible, top, r, i, total, ended
    migoCount = 0: migoEnd = False: migoSorts = 0: migoMoved = False
    Set migoKeys = CreateObject("Scripting.Dictionary")
    Set migoTwins = CreateObject("Scripting.Dictionary")
    Set table = MigoTable(session)
    MigoColumns table
    For Each which In Array("ok", "mat", "depot", "receiver")
        If depot = "" And which = "receiver" Then Exit For
        If MigoCol(table, which) < 0 Then MigoStop "MIGO_LAYOUT", "Faltam as colunas OK, Material, Depósito ou Recebedor na MIGO. " & MigoLayoutText(session)
        MigoCell table, 0, which
    Next
    total = table.RowCount: ended = False
    Do
        CheckCancel
        If migoCount > 0 Then
            If Not MigoScroll(session, migoCount) Then
                Set table = MigoTable(session)
                migoEnd = (table.RowCount <= migoCount)
                If Not migoEnd Then migoNote = Trim(migoNote & " A lista parou de rolar na linha " & migoCount & " de " & table.RowCount & "; o resto fica para a próxima rodada.")
                Exit Do
            End If
            Set table = MigoTable(session)
        End If
        top = table.VerticalScrollbar.Position
        visible = table.VisibleRowCount
        If depot <> "" Then Status "MIGO: OP " & op & ", preenchendo a linha " & (migoCount + 1) & " de " & total, 0, 0
        MigoGrab session, table
        For r = migoCount - top To visible - 1
            If migoCount >= MIGO_ROWS Then migoNote = Trim(migoNote & " A OP tem mais de " & MIGO_ROWS & " linhas."): ended = True: Exit For
            i = migoCount
            migoL(i, M_MAT) = MigoPlain(table, r, "mat")
            migoL(i, M_TEXT) = MigoPlain(table, r, "text")
            If migoL(i, M_MAT) = "" And migoL(i, M_TEXT) = "" Then migoEnd = True: ended = True: Exit For
            migoL(i, M_LINE) = MigoPlain(table, r, "line")
            migoL(i, M_QTY) = MigoPlain(table, r, "qty")
            migoL(i, M_UNIT) = MigoPlain(table, r, "unit")
            migoL(i, M_DEPOT) = MigoPlain(table, r, "depot")
            migoL(i, M_POS) = i: migoL(i, M_SEEN) = False
            migoL(i, M_POST) = 0: migoL(i, M_LIGHT) = ""
            migoL(i, M_TICK) = False: migoL(i, M_PUT) = False: migoL(i, M_STATE) = "unknown": migoL(i, M_MSG) = ""
            ' Estorno (sem depósito): só lê. Quem marca a linha certa é quem chamou.
            migoL(i, M_OPEN) = (depot <> "")
            MigoLearnDecimal migoL(i, M_QTY)
            MigoRemember i
            migoCount = migoCount + 1
        Next
        If depot <> "" Then
            MigoFillPage session, table, top, op, depot
            ' O SAP recusou alguma linha desta página: Enter e mais uma tentativa antes de rolar.
            For i = top To migoCount - 1
                If migoL(i, M_OPEN) Then MigoAgain session, top, op, depot: Exit For
            Next
        End If
    Loop Until ended
    If depot <> "" Then MigoEnter session
    MigoAmounts
End Sub
' O SAP recusou alguma linha desta página: Enter e mais uma tentativa antes de rolar.
Sub MigoAgain(session, top, op, depot)
    Dim table, r
    MigoEnter session
    Set table = MigoTable(session)
    If table.VerticalScrollbar.Position <> top Then Exit Sub
    For r = 0 To table.VisibleRowCount - 1
        If top + r < migoCount Then
            If migoL(top + r, M_OPEN) Then MigoFill table, r, top + r, op, depot
        End If
    Next
End Sub
Sub MigoAmounts
    Dim i
    For i = 0 To migoCount - 1
        migoL(i, M_NUM) = MigoNumber(migoL(i, M_QTY), migoDecimal)
        If migoL(i, M_TICK) Then migoL(i, M_POST) = migoL(i, M_NUM) Else migoL(i, M_POST) = 0
    Next
End Sub
' Nome que a MIGO mostra para o código do depósito (7000 = WIP SFG). Vale o de uma
' linha que mudou depois de preenchida; fica guardado para as próximas OPs.
Function MigoDepotName(depot)
    Dim i, name
    MigoDepotName = ""
    If migoDepots.Exists(depot) Then MigoDepotName = migoDepots(depot): Exit Function
    For i = 0 To migoCount - 1
        If migoL(i, M_TICK) And migoL(i, M_PUT) Then
            name = migoL(i, M_SHOWN)
            If name <> "" And name <> migoL(i, M_DEPOT) And name <> depot Then migoDepots(depot) = name: MigoDepotName = name: Exit Function
            If MigoDepotName = "" Then MigoDepotName = name
        End If
    Next
End Function
' Linha que ainda precisa de conserto: marcada sem o Recebedor da OP, sem o depósito
' da rodada ou sem OK na tela; ou que o SAP recusou no preenchimento.
Function MigoWrong(i, op, name)
    MigoWrong = migoL(i, M_OPEN)
    If Not migoL(i, M_TICK) Then Exit Function
    MigoWrong = (migoL(i, M_GOT) <> op Or migoL(i, M_SHOWN) = "" Or (name <> "" And migoL(i, M_SHOWN) <> name) Or Not migoL(i, M_SEEN))
End Function
Sub MigoLook(table, row, i)
    migoL(i, M_SHOWN) = MigoRead(table, row, "depot")
    migoL(i, M_GOT) = MigoRead(table, row, "receiver")
    migoL(i, M_SEEN) = CBool(MigoCell(table, row, "ok").Selected)
End Sub
' Conferência final, numa passada só, da primeira à última linha: o que está
' marcado na tela tem que ser exatamente o que o robô escolheu, com a OP no
' Recebedor e o depósito da rodada. A linha errada é preenchida de novo; se o SAP
' não aceitar em duas tentativas, sai do consumo. Devolve quantas linhas mudaram:
' só com zero (nada mexido depois do Verificar) o registro é liberado.
Function MigoAudit(session, op, depot)
    Dim used, pos, table, first, visible, r, i, ticked, name, bad, attempt, fixed, touched, row, key
    Set used = CreateObject("Scripting.Dictionary")
    Set touched = CreateObject("Scripting.Dictionary")
    MigoAudit = 0: pos = 0
    Do While pos < migoCount
        CheckCancel
        Status "MIGO: OP " & op & ", conferindo Recebedor e OK, linha " & (pos + 1) & " de " & migoCount, 0, 0
        Set table = MigoPage(session, pos, first, visible)
        If pos = 0 Then MigoColumns table
        MigoGrab session, table
        For r = pos - first To visible - 1
            If first + r >= migoCount Then Exit For
            ticked = MigoMarked(table, r)
            i = MigoWho(table, r, used, ticked)
            migoL(i, M_POS) = first + r
            If migoL(i, M_TICK) Then
                If MigoOurs(r, "depot") And MigoOurs(r, "receiver") Then
                    migoL(i, M_SHOWN) = MigoPlain(table, r, "depot")
                    migoL(i, M_GOT) = MigoPlain(table, r, "receiver")
                    migoL(i, M_SEEN) = ticked
                Else
                    MigoLook table, r, i
                End If
            ElseIf ticked Then
                ' Marcada na tela sem o robô ter escolhido: nunca vai para o registro.
                MigoTick session, table, r, i, False
                MigoAudit = MigoAudit + 1
            End If
        Next
        pos = first + visible
    Loop
    migoMoved = False
    name = MigoDepotName(depot): fixed = ""
    For attempt = 1 To 3
        bad = 0
        For i = 0 To migoCount - 1
            If MigoWrong(i, op, name) Then
                bad = bad + 1
                If attempt = 1 Then fixed = fixed & " linha " & (i + 1) & " (" & migoL(i, M_SHOWN) & " / " & migoL(i, M_GOT) & ")"
                If attempt < 3 Then
                    Set table = MigoSeek(session, i, row)
                    MigoFill table, row, i, op, depot
                    touched(CStr(i)) = attempt
                ElseIf migoL(i, M_TICK) Then
                    MigoUntick session, i, "error", "A MIGO não aceitou o depósito " & depot & " com a OP no Recebedor (ficou " & migoL(i, M_SHOWN) & " / " & migoL(i, M_GOT) & ")."
                    MigoAudit = MigoAudit + 1
                Else
                    migoL(i, M_OPEN) = False
                End If
            End If
        Next
        If bad = 0 Then Exit For
        If attempt < 3 Then
            MigoEnter session
            For Each key In touched.Keys
                If touched(key) = attempt And migoL(CLng(key), M_TICK) Then
                    Set table = MigoSeek(session, CLng(key), row)
                    MigoLook table, row, CLng(key)
                End If
            Next
        End If
    Next
    For Each key In touched.Keys
        If migoL(CLng(key), M_TICK) Then MigoAudit = MigoAudit + 1
    Next
    MigoAmounts
    If fixed <> "" Then migoNote = Trim(migoNote & " Conferidas e preenchidas de novo (depósito / Recebedor):" & Left(fixed, 600))
    migoChecked = (MigoAudit = 0)
End Function
' Ordena a lista pela coluna Status, como no menu do botão direito: decrescente é
' Ctrl+Shift+F4 e crescente é Ctrl+F4. True só quando o topo ficou vermelho (ou
' amarelo). Se o SAP não ordenar, o robô lê a lista inteira, como antes.
Function MigoSort(session)
    Dim key, order, table, i, failed, light
    MigoSort = False
    If migoSorts >= 3 Or Not migoAt.Exists("light") Then Exit Function
    migoSorts = migoSorts + 1
    If migoUp Then order = Array(28, 40) Else order = Array(40, 28)
    For Each key In order
        Set table = MigoTable(session)
        On Error Resume Next
        Err.Clear
        For i = 0 To table.Columns.Count - 1
            If table.Columns.ElementAt(CLng(i)).Selected <> (i = migoAt("light")) Then table.Columns.ElementAt(CLng(i)).Selected = (i = migoAt("light"))
        Next
        failed = (Err.Number <> 0)
        Err.Clear
        If Not failed Then
            migoMoved = True
            sapStep = "ordenar pelo Status"
            session.findById("wnd[0]").sendVKey CLng(key)
            failed = (Err.Number <> 0)
            Err.Clear
        End If
        On Error GoTo 0
        If failed Then Exit Function
        WaitReady session
        MigoShut session
        If Not MigoScroll(session, 0) Then Exit Function
        Set table = MigoTable(session)
        MigoColumns table
        light = MigoLight(table, 0 - table.VerticalScrollbar.Position, MigoCol(table, "light"))
        If light = "red" Or light = "yellow" Then migoUp = (key = 28): MigoSort = True: Exit Function
    Next
End Function
' Tira o OK das linhas vermelhas e amarelas. Lista ordenada: elas estão no topo, e
' o robô para na primeira página sem nenhuma. Sem ordenação: vai até o fim.
Function MigoDrop(session, text, sorted, ByRef unknown)
    Dim used, pos, table, first, visible, r, i, light, bad, reason, state, col
    Set used = CreateObject("Scripting.Dictionary")
    MigoDrop = 0: unknown = False: pos = 0
    Do While pos < migoCount
        CheckCancel
        Set table = MigoPage(session, pos, first, visible)
        If pos = 0 Then MigoColumns table
        MigoGrab session, table
        col = MigoCol(table, "light"): bad = 0
        For r = pos - first To visible - 1
            If first + r >= migoCount Then Exit For
            light = MigoLight(table, r, col)
            If light = "red" Or light = "yellow" Then bad = bad + 1
            If Not sorted Or light = "red" Or light = "yellow" Then
                i = MigoWho(table, r, used, True)
                migoL(i, M_LIGHT) = light
                If migoL(i, M_TICK) Then
                    If light = "red" Or light = "yellow" Then
                        reason = MigoReason(text, migoL(i, M_MAT), light)
                        ' Outro motivo (bloqueio, lote, aviso) aparece por escrito no site; o resto é falta de saldo.
                        If reason = "Sem saldo no depósito." Or reason = "Vermelho na MIGO." Then state = "deficit" Else state = "error"
                        MigoOff session, table, r, i, state, reason
                        MigoDrop = MigoDrop + 1
                    ElseIf Left(light, 1) = "?" Then
                        unknown = True
                    End If
                End If
            End If
        Next
        If sorted And bad = 0 Then Exit Do
        pos = first + visible
    Loop
End Function
Function MigoTicked()
    Dim i
    MigoTicked = 0
    For i = 0 To migoCount - 1
        If migoL(i, M_TICK) Then MigoTicked = MigoTicked + 1
    Next
End Function
' Aperta Verificar e fecha a lista de mensagens. True SÓ quando a barra do SAP
' confirma o documento e nenhuma lista ficou aberta.
Function MigoVerify(session, ByRef text)
    Dim button, re
    MigoVerify = False
    Set button = MigoButton(session, Array("verificar", "check"))
    If button Is Nothing Then MigoStop "MIGO_LAYOUT", "Não encontrei o botão Verificar. " & MigoLayoutText(session)
    sapStep = "Verificar"
    button.press
    WScript.Sleep 700
    WaitReady session
    text = MigoBar(session)
    If Not SafeControl(session, "wnd[1]") Is Nothing Then
        text = text & " | " & PopupText(session)
        On Error Resume Next
        session.findById("wnd[1]").Close
        Err.Clear
        On Error GoTo 0
        WScript.Sleep 300
        WaitReady session
        If Not SafeControl(session, "wnd[1]") Is Nothing Then MigoStop "MIGO_POPUP", "A lista de mensagens da MIGO não fechou. Texto: " & Left(text, 300)
        Exit Function
    End If
    Set re = New RegExp
    re.IgnoreCase = True
    re.Pattern = "(^|[^a-z])o\.?\s?k\.?([^a-z]|$)|(^|[^a-z])corret|sem erro"
    MigoVerify = (MigoBarType(session) = "S" And re.Test(text))
End Function
' Farol da coluna Status: "red", "green", "yellow", "" (sem farol) ou "?desenho"
' quando o SAP mostra um ícone que o robô ainda não conhece.
Function MigoLight(table, row, col)
    Dim cell, sig, part, hits, color, words, i, key, seen
    MigoLight = "": sig = "": seen = ""
    If col < 0 Then Exit Function
    key = CLng(row) & "," & CLng(col)
    If migoLit <> "no" And migoSnap.Exists("i" & key) Then seen = UCase(migoSnap("t" & key) & "|" & migoSnap("i" & key) & "|" & migoSnap("p" & key))
    If seen <> "" And migoLit = "yes" Then
        sig = seen
    Else
        On Error Resume Next
        Set cell = table.GetCell(CLng(row), CLng(col))
        sig = sig & Trim(CStr(cell.Text)) & "|"
        sig = sig & Trim(CStr(cell.IconName)) & "|"
        sig = sig & Trim(CStr(cell.Tooltip))
        Err.Clear
        On Error GoTo 0
        sig = UCase(sig)
        ' O farol da foto só vale depois de bater com o lido direto do SAP.
        If seen <> "" And Replace(sig, "|", "") <> "" Then
            If seen = sig Then migoLit = "yes" Else migoLit = "no"
        End If
    End If
    If Replace(sig, "|", "") = "" Then Exit Function
    If migoSeen.Exists(sig) Then MigoLight = migoSeen(sig): Exit Function
    hits = 0
    For Each part In Array("red;@0A;@5C;TL_R;LEDR;LED_RED;RED_LIGHT;VERMELH", "green;@08;@5B;TL_G;LEDG;LED_GREEN;GREEN_LIGHT;VERDE", "yellow;@09;@5D;TL_Y;LEDY;LED_YELLOW;YELLOW_LIGHT;AMAREL")
        words = Split(part, ";")
        For i = 1 To UBound(words)
            If InStr(sig, words(i)) > 0 Then hits = hits + 1: color = words(0): Exit For
        Next
    Next
    If hits = 1 Then MigoLight = color Else MigoLight = "?" & sig
End Function

' Motivo da falta: o trecho da mensagem do SAP que cita o material, se veio.
Function MigoReason(text, material, light)
    Dim part, lower
    If light = "yellow" Then MigoReason = "Aviso amarelo na MIGO." Else MigoReason = "Vermelho na MIGO."
    If material = "" Then Exit Function
    For Each part In Split(text, "|")
        If InStr(part, material) > 0 Then
            lower = LCase(part)
            If InStr(lower, "déficit") > 0 Or InStr(lower, "deficit") > 0 Or InStr(lower, "insuficiente") > 0 Then
                MigoReason = "Sem saldo no depósito."
            Else
                MigoReason = Left(Trim(part), 200)
            End If
            Exit Function
        End If
    Next
End Function
' Ícone desconhecido: marca só as linhas de um tipo de cada vez e pergunta ao
' SAP. O tipo que o Verificar aceita sozinho é o verde; os outros saem.
Function MigoLearn(session, ByRef text)
    Dim kinds, kind, other, i, reasons
    MigoLearn = False
    reasons = text
    Set kinds = CreateObject("Scripting.Dictionary")
    For i = 0 To migoCount - 1
        If migoL(i, M_TICK) Then kinds(CStr(migoL(i, M_LIGHT))) = True
    Next
    If kinds.Count < 2 Or kinds.Count > 4 Then Exit Function
    For Each kind In kinds.Keys
        CheckCancel
        For i = 0 To migoCount - 1
            If migoL(i, M_TICK) Then MigoSetTick session, i, (CStr(migoL(i, M_LIGHT)) = kind)
        Next
        If MigoVerify(session, text) Then
            For Each other In kinds.Keys
                If Left(other, 1) = "?" Then
                    If other = kind Then migoSeen(Mid(other, 2)) = "green" Else migoSeen(Mid(other, 2)) = "red"
                End If
            Next
            For i = 0 To migoCount - 1
                If migoL(i, M_TICK) And CStr(migoL(i, M_LIGHT)) <> kind Then MigoUntick session, i, "deficit", MigoReason(reasons, migoL(i, M_MAT), "red")
            Next
            ' Desmarcar de novo mexe na tela; quem libera o registro é um Verificar novo.
            MigoLearn = MigoVerify(session, text)
            Exit Function
        End If
    Next
End Function
' Verifica, desmarca o que ficou vermelho e verifica de novo, até o SAP
' responder que o documento está O.K. só com as linhas verdes.
Function MigoFilter(session, op, ByRef text)
    Dim attempt, i, changed, unknown
    MigoFilter = False
    For attempt = 1 To 60
        If MigoTicked() = 0 Then Exit Function
        CheckCancel
        Status "MIGO: OP " & op & ", verificando " & MigoTicked() & " de " & migoCount & " linhas", 0, 0
        If MigoVerify(session, text) Then MigoFilter = True: Exit Function
        MigoColumns MigoTable(session)
        Status "MIGO: OP " & op & ", separando os vermelhos dos verdes", 0, 0
        changed = 0: unknown = False
        If MigoSort(session) Then changed = MigoDrop(session, text, True, unknown)
        If changed = 0 Then changed = MigoDrop(session, text, False, unknown)
        ' Sem farol legível: usa as mensagens de déficit que citam o material.
        If changed = 0 Then
            For i = 0 To migoCount - 1
                If migoL(i, M_TICK) And migoL(i, M_LIGHT) <> "green" Then
                    If MigoReason(text, migoL(i, M_MAT), "") = "Sem saldo no depósito." Then MigoUntick session, i, "deficit", "Sem saldo no depósito.": changed = changed + 1
                End If
            Next
        End If
        If changed = 0 Then
            If unknown Then MigoFilter = MigoLearn(session, text)
            Exit Function
        End If
    Next
End Function
' Faróis lidos, para ajuste, quando o robô não conseguiu decidir.
Function MigoLightText()
    Dim i, seen, key
    Set seen = CreateObject("Scripting.Dictionary")
    For i = 0 To migoCount - 1
        key = CStr(migoL(i, M_LIGHT))
        If Not seen.Exists(key) Then seen(key) = i + 1
    Next
    MigoLightText = " || Faróis: "
    For Each key In seen.Keys
        MigoLightText = MigoLightText & "linha " & seen(key) & "=[" & key & "]; "
    Next
End Function
' ÚNICO lugar que lança no SAP. Devolve o número do documento de material.
' Sem confirmação clara do SAP o robô para a rodada inteira (MIGO_UNCERTAIN).
Function MigoPost(session, op)
    Dim button, movement, i, bar, kind, re, failure
    If migoMode <> "migo-post" And migoMode <> "estorno-post" Then MigoStop "MIGO_MODE", "Registro pedido fora do modo de registro."
    If migoMode = "estorno-post" Then
        ' No estorno vale o que está na linha: uma só marcada, e com 262.
        If MigoTicked() <> 1 Then MigoStop "MIGO_MODE", "O estorno precisa de uma linha marcada, e a MIGO tem " & MigoTicked() & "."
        For i = 0 To migoCount - 1
            If migoL(i, M_TICK) Then ReverseMovement session, i
        Next
    Else
        Set movement = MigoNamed(session, "GODEFAULT_TV-BWART", Array("GuiCTextField", "GuiTextField"))
        If Not movement Is Nothing Then
            If Trim(CStr(movement.Text)) <> "261" Then MigoStop "MIGO_MODE", "O tipo de movimento da MIGO é " & movement.Text & ", e não 261."
        End If
        If Not migoChecked Then MigoStop "MIGO_MODE", "O Recebedor e o depósito não foram conferidos depois da última mudança; nada foi registrado."
    End If
    If InStr(CStr(session.findById("wnd[0]").Text), op) = 0 Then MigoStop "MIGO_MODE", "O título da MIGO não é de " & op & "."
    Set button = MigoButton(session, Array("registrar", "lançar", "post"))
    If button Is Nothing Then MigoStop "MIGO_LAYOUT", "Não encontrei o botão Registrar. " & MigoLayoutText(session)
    CheckCancel
    Journal op, "REGISTRANDO", MigoTicked() & " linhas"
    failure = ""
    migoStage = "registro enviado"
    sapStep = "Registrar"
    On Error Resume Next
    button.press
    If Err.Number <> 0 Then failure = Err.Description
    Err.Clear
    For i = 1 To 600
        WScript.Sleep 200
        If Not session.Busy Then Exit For
    Next
    If session.Busy Then failure = "O SAP ficou ocupado por mais de 2 minutos."
    Err.Clear
    On Error GoTo 0
    bar = MigoBar(session): kind = MigoBarType(session)
    If SafeControl(session, "wnd[1]") Is Nothing And failure = "" And kind = "S" Then
        Set re = New RegExp
        re.Pattern = "\d{10}"
        If re.Test(bar) Then
            MigoPost = re.Execute(bar)(0).Value
            Journal op, "REGISTRADO", MigoPost
            Exit Function
        End If
    End If
    Journal op, "SEM CONFIRMACAO", failure & " " & bar
    MigoStop "MIGO_UNCERTAIN", "Cliquei em Registrar, mas o SAP não confirmou o documento. Confira na MB51 antes de continuar. " & failure & " " & bar & " " & Left(PopupText(session), 300)
End Function
' Diário local: sobrevive mesmo se o site não receber o resultado.
Sub Journal(op, what, detail)
    Dim f
    On Error Resume Next
    If Param("journal", "") <> "" Then
        Set f = fs.OpenTextFile(Param("journal", ""), 8, True, -1)
        f.WriteLine Now & " | " & op & " | " & what & " | " & detail
        f.Close
    End If
    Err.Clear
End Sub
Function MigoResultJson(op, status, message, document)
    Dim i, lines, text
    lines = ""
    For i = 0 To migoCount - 1
        If i > 0 Then lines = lines & ","
        lines = lines & "{""line"":" & (i + 1) & ",""material"":" & Q(migoL(i, M_MAT)) & ",""description"":" & Q(migoL(i, M_TEXT)) & ",""proposed"":"
        ' Número já interpretado pelo formato do SAP; o texto só quando é ambíguo.
        If IsNull(MigoNumber(migoL(i, M_QTY), migoDecimal)) Then lines = lines & Q(migoL(i, M_QTY)) Else lines = lines & J(CDbl(MigoNumber(migoL(i, M_QTY), migoDecimal)))
        lines = lines & ",""consumed"":"
        If IsNull(migoL(i, M_POST)) Then lines = lines & Q(migoL(i, M_QTY)) Else lines = lines & J(CDbl(migoL(i, M_POST)))
        lines = lines & ",""unit"":" & Q(migoL(i, M_UNIT)) & ",""state"":" & Q(migoL(i, M_STATE)) & ",""message"":" & Q(migoL(i, M_MSG)) & "}"
    Next
    If migoEnd Then text = "true" Else text = "false"
    MigoResultJson = "{""op"":" & Q(op) & ",""complete"":" & text & ",""status"":" & Q(status) & ",""document"":" & Q(document) & ",""message"":" & Q(Left(message, 1500)) & ",""lines"":[" & lines & "]}"
End Function
Function ConsumeMigo(session, op, depot, diagnose)
    Dim order, text, extra, verified, i, document, round, steady
    migoStage = "preparar a tela"
    migoCount = 0: migoEnd = False: migoChecked = False
    MigoReady session
    migoStage = "digitar a OP"
    Set order = MigoOrderField(session)
    order.Text = op
    sapStep = "abrir a OP"
    session.findById("wnd[0]").sendVKey 0
    WScript.Sleep 500
    WaitReady session
    extra = ""
    If Not SafeControl(session, "wnd[1]") Is Nothing Then
        extra = PopupText(session)
        On Error Resume Next
        session.findById("wnd[1]").sendVKey 0
        Err.Clear
        On Error GoTo 0
        WaitReady session
        If Not SafeControl(session, "wnd[1]") Is Nothing Then MigoStop "MIGO_POPUP", "A MIGO abriu uma janela ao receber a OP e ela não fechou: " & Left(extra, 300)
    End If
    migoStage = "ler os itens"
    ' OP inexistente ou toda consumida: tabela vazia; a próxima OP entra no mesmo campo.
    If Not MigoHasItems(session) Then
        migoEnd = True
        ConsumeMigo = MigoResultJson(op, "empty", "Sem itens em aberto na MIGO. " & MigoBar(session) & " " & extra & " " & migoNote, "")
        Exit Function
    End If
    If InStr(CStr(session.findById("wnd[0]").Text), op) = 0 Then
        ConsumeMigo = MigoResultJson(op, "error", "A MIGO mostrou itens, mas o título não é desta OP: " & CStr(session.findById("wnd[0]").Text), "")
        Exit Function
    End If
    migoStage = "preencher as linhas"
    MigoLoad session, op, depot
    text = MigoBar(session)
    steady = False
    For round = 1 To 4
        migoStage = "verificar"
        verified = MigoFilter(session, op, text)
        If Not verified Or MigoTicked() = 0 Then Exit For
        migoStage = "conferir depósito e Recebedor"
        If MigoAudit(session, op, depot) = 0 Then steady = True: Exit For
    Next
    If verified And Not steady Then verified = False: text = "As linhas não pararam de mudar na conferência. " & text
    If diagnose Then text = text & " || " & MigoLayoutText(session)
    If migoNote <> "" Then text = text & " || " & migoNote
    If MigoTicked() = 0 Then
        ConsumeMigo = MigoResultJson(op, "checked", "Nenhuma linha ficou marcada para consumir. " & text, "")
        Exit Function
    End If
    If Not verified Then
        ConsumeMigo = MigoResultJson(op, "error", "O SAP não confirmou o documento no Verificar; nada foi registrado nesta OP. " & text & MigoLightText(), "")
        Exit Function
    End If
    For i = 0 To migoCount - 1
        If migoL(i, M_TICK) And migoL(i, M_STATE) = "unknown" Then migoL(i, M_STATE) = "ok"
    Next
    If migoMode <> "migo-post" Then
        ConsumeMigo = MigoResultJson(op, "checked", text, "")
        Exit Function
    End If
    migoStage = "registrar"
    verified = MigoVerify(session, extra)
    If Not verified Then
        ConsumeMigo = MigoResultJson(op, "error", "O último Verificar não confirmou o documento; nada foi registrado nesta OP. " & extra, "")
        Exit Function
    End If
    document = MigoPost(session, op)
    ConsumeMigo = MigoResultJson(op, "posted", text, document)
End Function
' Fecha com Cancelar o que ficou aberto e sai descartando, para a próxima OP
' começar limpa. Cancelar e descartar nunca lançam nada.
Sub MigoRecover(session)
    Dim i, popup
    For i = 1 To 3
        Set popup = SafeControl(session, "wnd[1]")
        If popup Is Nothing Then Exit For
        popup.sendVKey 12
        WScript.Sleep 300
        WaitReady session
    Next
    MigoLeave session
End Sub
' Erro numa OP fica só nela e o robô segue para a próxima. Encerram a rodada:
' registro sem confirmação, cancelamento, SAP parado ou 3 OPs seguidas com erro.
Function SafeConsumeMigo(session, op, depot, diagnose, ByRef halted)
    Dim result, number, description, code, status, lost
    errorCode = "WORKER_ERROR"
    migoNote = ""
    On Error Resume Next
    result = ConsumeMigo(session, op, depot, diagnose)
    number = Err.Number: description = Err.Description: code = errorCode
    Err.Clear
    On Error GoTo 0
    If number = 0 Then migoFails = 0: SafeConsumeMigo = result: Exit Function
    status = "error": lost = False
    migoFails = migoFails + 1
    If code <> "CANCELLED" And code <> "SAP_TIMEOUT" Then lost = SapLost(session)
    If lost Then
        halted = True
        description = SapLostText()
        ' Caiu com o Registrar já enviado: ninguém sabe se o SAP gravou. Antes disso, nada foi gravado.
        If migoStage = "registro enviado" Then status = "uncertain": description = description & " Confira na MB51 se o documento desta OP saiu." Else description = description & " Nada foi registrado nesta OP."
        Journal op, "CONEXAO CAIU", description
    ElseIf code = "MIGO_UNCERTAIN" Or migoStage = "registro enviado" Then
        status = "uncertain": halted = True
    ElseIf code = "CANCELLED" Or code = "SAP_TIMEOUT" Or code = "MIGO_MODE" Or migoFails >= 3 Then
        halted = True
    Else
        On Error Resume Next
        MigoRecover session
        If Err.Number <> 0 Then halted = True: description = description & " | Não consegui limpar a tela: " & Err.Description
        Err.Clear
        On Error GoTo 0
    End If
    If Not lost Then description = "Parou em """ & migoStage & """: " & description
    result = MigoResultJson(op, status, description, "")
    If halted Then result = "{""halted"":true," & Mid(result, 2)
    If lost Then result = "{""lost"":true,""step"":" & Q(sapStep) & "," & Mid(result, 2)
    SafeConsumeMigo = result
End Function
Sub MigoStart(mode)
    migoMode = mode
    workerStage = mode
    migoDecimal = ""
    migoFails = 0
    Set migoSeen = CreateObject("Scripting.Dictionary")
    Set migoCols = CreateObject("Scripting.Dictionary")
    Set migoNames = CreateObject("Scripting.Dictionary")
    Set migoDepots = CreateObject("Scripting.Dictionary")
    Set migoSkip = CreateObject("Scripting.Dictionary")
    Set migoAt = CreateObject("Scripting.Dictionary")
    Set migoSnap = CreateObject("Scripting.Dictionary")
    Set migoParser = New RegExp
    migoParser.Global = True
    migoParser.IgnoreCase = True
    migoParser.Pattern = """(properties|id|text|selected|iconname|tooltip|changeable)""\s*:\s*(\{|""(?:[^""\\]|\\.)*""|[^,}\s]+)"
    sapStep = "começar": sapTrips = 0
    migoFast = "": migoLit = "": migoDoubt = 0
    migoPath = "": migoUp = False: migoMoved = False: migoChecked = False: migoEnd = False
End Sub
Sub RunMigo(session, mode)
    Dim f, list, i, parts, part, results, done, total, halted, started, note, sent
    MigoStart mode
    Set f = fs.OpenTextFile(Param("ordersFile", ""), 1, False, -1)
    list = Split(Replace(f.ReadAll, vbCr, ""), vbLf)
    f.Close
    results = "": note = ""
    total = UBound(list) + 1
    done = 0: halted = False: started = Now: sent = 0
    For i = 0 To UBound(list)
        If InStr(list(i), ";") > 0 Then
            If DateDiff("n", started, Now) >= 45 Then note = "A rodada parou aos 45 minutos; as OPs restantes ficam para a próxima.": Exit For
            parts = Split(list(i), ";")
            If UBound(parts) >= 2 Then
                For Each part In Split(parts(2), ",")
                    If Trim(part) <> "" Then migoSkip(Trim(parts(0)) & "|" & UCase(Trim(part))) = True
                Next
            End If
            done = done + 1
            Status "MIGO: OP " & parts(0) & " (" & done & " de " & total & ")", done, total
            If results <> "" Then results = results & ","
            results = results & SafeConsumeMigo(session, Trim(parts(0)), Trim(parts(1)), done = 1, halted)
            If halted Then note = "O robô parou nesta OP; as seguintes não foram abertas.": Exit For
            ' OP grande: entrega o que já fez e o site manda o resto em seguida.
            sent = sent + migoCount
            If sent >= 5000 And i < UBound(list) Then note = "Resultado grande: as OPs restantes seguem na próxima parte.": Exit For
        End If
    Next
    ' Sai da MIGO só no fim da rodada. Se parou com pergunta aberta, deixa a tela para você ver.
    If Not halted Then
        On Error Resume Next
        MigoLeave session
        Err.Clear
        On Error GoTo 0
    End If
    SaveText outputPath, "{""ok"":true,""format"":""migo"",""note"":" & Q(note) & ",""ops"":[" & results & "]}"
End Sub
' ============================================================================
' MIGO · ESTORNO DE CONSUMO EXTRA (262)
' Uma linha do pedido por vez, sempre numa MIGO aberta do zero:
'   D: o excesso é um lançamento inteiro. Ação Estorno (A03), documento de
'      material (R02); marca só o item pedido.
'   Q: o excesso é parte do consumo. Saída (A07) para ordem (R08) com o
'      movimento 262 digitado ANTES da OP; marca só o material e a quantidade.
' O SAP às vezes ignora o 262 e deixa 261 na linha, o que consumiria de novo.
' Por isso a linha marcada tem que MOSTRAR 262, senão nada é lançado.
'   estorno-sim: para no Verificar. estorno-post: grava pelo MigoPost.
' ============================================================================
Sub ReverseOpen(session, action, refdoc)
    Dim control
    MigoLeave session
    Transaction session, "MIGO"
    Set control = MigoNamed(session, "GODYNPRO-ACTION", Array("GuiComboBox"))
    If control Is Nothing Then MigoStop "MIGO_LAYOUT", "A MIGO não mostrou o campo Ação. " & MigoBar(session)
    If CStr(control.Key) <> action Then control.Key = action: WaitReady session
    MigoDiscardPopups session
    Set control = MigoNamed(session, "GODYNPRO-REFDOC", Array("GuiComboBox"))
    If control Is Nothing Then MigoStop "MIGO_LAYOUT", "A MIGO não mostrou o documento de referência."
    If CStr(control.Key) <> refdoc Then control.Key = refdoc: WaitReady session
    If CStr(MigoNamed(session, "GODYNPRO-ACTION", Array("GuiComboBox")).Key) <> action Then MigoStop "MIGO_LAYOUT", "A MIGO não ficou na ação " & action & "."
End Sub
Sub ReverseEnter(session)
    session.findById("wnd[0]").sendVKey 0
    WScript.Sleep 500
    WaitReady session
    If Not SafeControl(session, "wnd[1]") Is Nothing Then MigoStop "MIGO_POPUP", "A MIGO abriu uma janela e o robô parou: " & Left(PopupText(session), 300)
End Sub
' Código sem pontuação: 12345678-00, 12345678.00 e 1234567800 são o mesmo material.
Function ReverseCode(value)
    ReverseCode = UCase(Replace(Replace(Replace(Trim(CStr(value)), "-", ""), ".", ""), " ", ""))
End Function
' A linha marcada tem que mostrar 262. Sem a coluna, o robô não tem como garantir e para.
Sub ReverseMovement(session, i)
    Dim table, row, shown
    Set table = MigoSeek(session, i, row)
    If MigoCol(table, "move") < 0 Then MigoStop "MIGO_LAYOUT", "A MIGO não mostra a coluna Tipo de movimento; sem ela o robô não estorna. " & MigoLayoutText(session)
    shown = MigoRead(table, row, "move")
    If shown <> "262" Then MigoStop "MIGO_LAYOUT", "A linha " & (i + 1) & " está com o movimento """ & shown & """, e não 262. Nada foi lançado."
End Sub
' Deixa OK só na linha escolhida. Repete a lista até uma passada inteira não mudar nada.
Sub ReverseOnly(session, chosen)
    Dim pass, pos, table, first, visible, r, changed, i
    For pass = 1 To 4
        changed = 0: pos = 0
        Do While pos < migoCount
            CheckCancel
            Set table = MigoPage(session, pos, first, visible)
            MigoGrab session, table
            For r = pos - first To visible - 1
                If first + r >= migoCount Then Exit For
                If MigoPlain(table, r, "text") <> migoL(first + r, M_TEXT) Then MigoStop "MIGO_LAYOUT", "A linha " & (first + r + 1) & " da MIGO mudou durante a conferência."
                If MigoMarked(table, r) <> (first + r = chosen) Then changed = changed + 1: MigoTick session, table, r, first + r, (first + r = chosen)
            Next
            pos = first + visible
        Loop
        If changed = 0 Then Exit For
    Next
    If changed > 0 Then MigoStop "MIGO_LAYOUT", "O OK das linhas não ficou como o robô pediu. Nada foi lançado."
    For i = 0 To migoCount - 1
        migoL(i, M_TICK) = (i = chosen)
    Next
End Sub
Function ReverseItem(session, mode, op, material, quantity, depot, document, docYear, ByRef status, ByRef text)
    Dim field, i, chosen, title, table, row, amount, verified, cell, shown
    ReverseItem = ""
    status = "error": text = ""
    migoCount = 0: migoEnd = False
    migoStage = "abrir a MIGO"
    If mode = "D" Then
        ReverseOpen session, "A03", "R02"
        Set field = MigoNamed(session, "GODYNPRO-MAT_DOC", Array("GuiCTextField", "GuiTextField"))
        If field Is Nothing Then MigoStop "MIGO_LAYOUT", "A MIGO não mostrou o campo do documento de material."
        field.Text = document
        Set field = MigoNamed(session, "GODYNPRO-DOC_YEAR", Array("GuiTextField", "GuiCTextField"))
        If field Is Nothing Then MigoStop "MIGO_LAYOUT", "A MIGO não mostrou o campo do ano do documento."
        field.Text = docYear
        title = document
    Else
        ReverseOpen session, "A07", "R08"
        Set field = MigoNamed(session, "GODEFAULT_TV-BWART", Array("GuiCTextField", "GuiTextField"))
        If field Is Nothing Then MigoStop "MIGO_LAYOUT", "A MIGO não mostrou o campo do tipo de movimento."
        field.Text = "262"
        ReverseEnter session
        shown = Trim(CStr(MigoNamed(session, "GODEFAULT_TV-BWART", Array("GuiCTextField", "GuiTextField")).Text))
        If shown <> "262" Then MigoStop "MIGO_LAYOUT", "A MIGO não aceitou o movimento 262 (ficou " & shown & ")."
        If MigoOrderField(session) Is Nothing Then MigoStop "MIGO_LAYOUT", "A MIGO não mostrou o campo da ordem."
        MigoOrderField(session).Text = op
        title = op
    End If
    migoStage = "abrir os itens"
    ReverseEnter session
    If Not MigoHasItems(session) Then text = "A MIGO não trouxe itens para estornar. " & MigoBar(session): Exit Function
    If InStr(CStr(session.findById("wnd[0]").Text), title) = 0 Then text = "O título da MIGO não é de " & title & ": " & CStr(session.findById("wnd[0]").Text): Exit Function
    MigoLoad session, op, ""
    migoStage = "achar o item"
    chosen = -1
    For i = 0 To migoCount - 1
        If ReverseCode(migoL(i, M_MAT)) = ReverseCode(material) And Not IsNull(migoL(i, M_NUM)) Then
            If mode = "D" Then
                If Abs(migoL(i, M_NUM) - quantity) < 0.0005 Then chosen = i: Exit For
            ElseIf migoL(i, M_NUM) >= quantity - 0.0005 Then
                If chosen < 0 Then chosen = i
            End If
        End If
    Next
    If chosen < 0 Then text = "Não achei o material " & material & " com a quantidade " & quantity & " entre as " & migoCount & " linhas da MIGO.": Exit Function
    ReverseMovement session, chosen
    If mode = "Q" Then
        migoStage = "preencher a quantidade"
        amount = CStr(quantity)
        If quantity <> Fix(quantity) Then
            If migoDecimal = "" Then text = "A quantidade tem casas decimais e a MIGO não mostrou qual separador usa.": Exit Function
            amount = Replace(Replace(amount, ",", "."), ".", migoDecimal)
        End If
        Set table = MigoSeek(session, chosen, row)
        MigoFill table, row, chosen, op, depot
        If Not migoL(chosen, M_TICK) Then text = migoL(chosen, M_MSG): Exit Function
        Set cell = MigoCell(table, row, "qty")
        cell.Text = amount
        MigoEnter session
        Set table = MigoSeek(session, chosen, row)
        shown = MigoNumber(MigoRead(table, row, "qty"), migoDecimal)
        If IsNull(shown) Then text = "Não consegui conferir a quantidade digitada.": Exit Function
        If Abs(shown - quantity) >= 0.0005 Then text = "A MIGO ficou com a quantidade " & shown & ", e não " & quantity & ".": Exit Function
        If MigoRead(table, row, "depot") = "" Or MigoRead(table, row, "receiver") <> op Then text = "A MIGO não manteve o depósito e a OP no Recebedor.": Exit Function
    End If
    ReverseOnly session, chosen
    ReverseMovement session, chosen
    migoStage = "verificar"
    verified = MigoVerify(session, text)
    If Not verified Then text = "O SAP não aceitou o estorno: " & text: Exit Function
    If migoMode <> "estorno-post" Then status = "checked": Exit Function
    ' Última olhada na tela, depois do Verificar e antes de gravar.
    ReverseOnly session, chosen
    ReverseMovement session, chosen
    migoStage = "registrar"
    If Not MigoVerify(session, text) Then text = "O último Verificar não confirmou o estorno: " & text: Exit Function
    ReverseItem = MigoPost(session, title)
    status = "posted"
End Function
' Erro numa linha fica só nela. Registro sem confirmação, cancelamento, SAP parado
' ou 3 telas seguidas que o robô não entendeu encerram tudo.
Function SafeReverse(session, n, parts, ByRef halted)
    Dim status, text, document, number, description, code, lost
    lost = False
    status = "error": text = "": document = ""
    errorCode = "WORKER_ERROR"
    On Error Resume Next
    document = ReverseItem(session, parts(1), parts(2), parts(3), CDbl(MigoNumber(parts(4), ".")), parts(5), parts(6), parts(7), status, text)
    number = Err.Number: description = Err.Description: code = errorCode
    Err.Clear
    On Error GoTo 0
    If number <> 0 Then
        status = "error": document = ""
        text = "Parou em """ & migoStage & """: " & description
        If code <> "CANCELLED" And code <> "SAP_TIMEOUT" Then lost = SapLost(session)
        If lost Then
            halted = True
            text = SapLostText()
            If migoStage = "registro enviado" Then status = "uncertain": text = text & " Confira na MB51 se o estorno saiu." Else text = text & " Este estorno não foi lançado."
            Journal parts(2), "CONEXAO CAIU", text
        ElseIf code = "MIGO_UNCERTAIN" Or migoStage = "registro enviado" Then
            status = "uncertain": halted = True
        ElseIf code = "CANCELLED" Or code = "SAP_TIMEOUT" Or code = "MIGO_MODE" Then
            halted = True
        End If
    End If
    ' Resposta clara do SAP (não achou, não aceitou) não conta; tela que o robô não entende, sim.
    If number = 0 Then migoFails = 0 Else migoFails = migoFails + 1
    If migoFails >= 3 Then halted = True
    If Not halted Then
        On Error Resume Next
        MigoRecover session
        If Err.Number <> 0 Then halted = True: text = text & " | Não consegui limpar a tela: " & Err.Description
        Err.Clear
        On Error GoTo 0
    End If
    SafeReverse = "{""n"":" & n & ",""status"":" & Q(status) & ",""document"":" & Q(document) & ",""message"":" & Q(Left(text, 600)) & "}"
    If halted Then SafeReverse = "{""halted"":true," & Mid(SafeReverse, 2)
    If lost Then SafeReverse = "{""lost"":true,""step"":" & Q(sapStep) & "," & Mid(SafeReverse, 2)
End Function
Sub RunReversal(session, mode)
    Dim f, list, i, parts, results, halted, started
    MigoStart mode
    Set f = fs.OpenTextFile(Param("ordersFile", ""), 1, False, -1)
    list = Split(Replace(f.ReadAll, vbCr, ""), vbLf)
    f.Close
    results = "": halted = False: started = Now
    For i = 0 To UBound(list)
        parts = Split(list(i), ";")
        If UBound(parts) = 7 Then
            If DateDiff("n", started, Now) >= 45 Then Exit For
            CheckCancel
            Status "Estorno: OP " & parts(2) & ", " & parts(3) & " (" & (i + 1) & " de " & (UBound(list) + 1) & ")", i + 1, UBound(list) + 1
            If results <> "" Then results = results & ","
            results = results & SafeReverse(session, parts(0), parts, halted)
            If halted Then Exit For
        End If
    Next
    SaveText outputPath, "{""ok"":true,""format"":""estorno"",""rows"":[" & results & "]}"
End Sub
