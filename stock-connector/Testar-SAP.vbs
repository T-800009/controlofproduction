' Testa se um robô consegue usar o SAP que está aberto neste computador.
' Não abre o SAP, não faz login, não aperta Enter e não grava nada. Também não mostra usuário nem senha.
' Na tela inicial, limpa o campo de transação para saber se o SAP aceita escrita.
' Uso: Testar-SAP.cmd (dois cliques), ou o botão Testar SAP na janela do robô.
' Primeira linha do resultado gravado: um código (OK, FECHADO, SCRIPT_LOCAL, SEM_CONEXAO, BLOQUEADO, SEM_TELA, LOGIN, CAIU, OCUPADO, OUTRA_TELA, SO_LEITURA).
Option Explicit
Dim fs, report, code, advice, target
Set fs = CreateObject("Scripting.FileSystemObject")
report = "": code = "": advice = ""
target = ""
If WScript.Arguments.Count > 0 Then target = WScript.Arguments(0)

Sub Line(text)
    report = report & text & vbCrLf
End Sub

Function YesNo(value)
    If value Then YesNo = "sim" Else YesNo = "não"
End Function

' Texto de uma propriedade do SAP, ou o erro que ele deu ao ler.
Function Ask(item, name)
    Dim value
    On Error Resume Next
    value = ""
    Select Case name
        Case "versao": value = item.MajorVersion & "." & item.MinorVersion & " patch " & item.Patchlevel
        Case "conexao": value = item.Description
        Case "bloqueio": value = YesNo(CBool(item.DisabledByServer))
        Case "telas": value = CStr(item.Children.Count)
        Case "ocupada": value = YesNo(CBool(item.Busy))
        Case "logado": value = YesNo(Len(CStr(item.Info.User)) > 0)
        Case "transacao": value = CStr(item.Info.Transaction)
        Case "servidor": value = CStr(item.Info.ApplicationServer)
        Case "sistema": value = CStr(item.Info.SystemName)
        Case "leitura": value = CStr(item.findById("wnd[0]").Text): value = "sim"
    End Select
    If Err.Number <> 0 Then value = "erro " & Err.Number & " (" & Trim(Replace(Replace(Err.Description, vbCr, " "), vbLf, " ")) & ")"
    Err.Clear
    Ask = value
End Function

' Limpar o campo de transação não executa nada; se o SAP estiver em modo só leitura, dá erro.
Function CanWrite(sess)
    On Error Resume Next
    CanWrite = "sim"
    sess.findById("wnd[0]/tbar[0]/okcd").Text = ""
    If Err.Number <> 0 Then CanWrite = "erro " & Err.Number & " (" & Trim(Replace(Replace(Err.Description, vbCr, " "), vbLf, " ")) & ")"
    Err.Clear
End Function

Function ItemOf(list, index)
    Set ItemOf = Nothing
    On Error Resume Next
    Set ItemOf = list.Children.ElementAt(CLng(index))
    Err.Clear
End Function

Function NumberOf(text)
    NumberOf = 0
    If IsNumeric(text) Then NumberOf = CLng(text)
End Function

' Guarda o que melhor responde "o robô consegue usar o SAP?".
Sub Vote(name)
    If InStr(votes, "|" & name & "|") = 0 Then votes = votes & name & "|"
End Sub
Function Has(name)
    Has = (InStr(votes, "|" & name & "|") > 0)
End Function

Dim votes, sap, engine, failed, why, c, s, conn, sess, screens, blocked, logged, busy, tcode, write
votes = "|"
Line "Teste do SAP em " & Now
If InStr(LCase(WScript.FullName), "syswow64") > 0 Then Line "Script do Windows: 32 bits" Else Line "Script do Windows: padrão do sistema"

Set sap = Nothing: Set engine = Nothing
On Error Resume Next
Set sap = GetObject("SAPGUI")
failed = Err.Number: why = Err.Description
Err.Clear
On Error GoTo 0
If failed <> 0 Then
    Line "Encontrar o SAP: erro " & failed & " (" & why & ")"
    Vote "FECHADO"
Else
    Line "Encontrar o SAP: sim"
    On Error Resume Next
    Set engine = sap.GetScriptingEngine
    failed = Err.Number: why = Err.Description
    Err.Clear
    On Error GoTo 0
    If failed <> 0 Then
        Line "Script no SAP GUI deste computador: erro " & failed & " (" & why & ")"
        Vote "SCRIPT_LOCAL"
    Else
        Line "Script no SAP GUI deste computador: ligado"
        Line "Versão do SAP GUI: " & Ask(engine, "versao")
        screens = Ask(engine, "telas")
        Line "Conexões abertas: " & screens
        If NumberOf(screens) = 0 Then Vote "SEM_CONEXAO"
        For c = 0 To NumberOf(screens) - 1
            Set conn = ItemOf(engine, c)
            Line ""
            Line "Conexão " & (c + 1) & ": " & Ask(conn, "conexao")
            blocked = Ask(conn, "bloqueio")
            Line "  Script desligado pelo servidor: " & blocked
            failed = Ask(conn, "telas")
            Line "  Telas que o robô enxerga: " & failed
            If blocked = "sim" Then
                Vote "BLOQUEADO"
            ElseIf NumberOf(failed) = 0 Then
                Vote "SEM_TELA"
            End If
            For s = 0 To NumberOf(failed) - 1
                Set sess = ItemOf(conn, s)
                busy = Ask(sess, "ocupada")
                If Left(busy, 4) = "erro" Then
                    Line "  Tela " & (s + 1) & ": não responde, " & busy
                    Vote "CAIU"
                ElseIf busy = "sim" Then
                    Line "  Tela " & (s + 1) & ": ocupada"
                    Vote "OCUPADO"
                Else
                    logged = Ask(sess, "logado"): tcode = Ask(sess, "transacao")
                    Line "  Tela " & (s + 1) & ": logado=" & logged & ", transação=" & tcode & ", sistema=" & Ask(sess, "sistema") & ", servidor=" & Ask(sess, "servidor")
                    If logged <> "sim" Then
                        Vote "LOGIN"
                    Else
                        Line "    O robô consegue ler: " & Ask(sess, "leitura")
                        Select Case UCase(tcode)
                            Case "", "SESSION_MANAGER", "SMEN", "S000", "MB51", "MB52"
                                write = CanWrite(sess)
                                Line "    O robô consegue escrever: " & write
                                If write = "sim" Then Vote "OK" Else Vote "SO_LEITURA"
                            Case Else
                                Vote "OUTRA_TELA"
                        End Select
                    End If
                End If
            Next
        Next
    End If
End If

If Has("OK") Then
    code = "OK": advice = "O robô consegue ler e escrever no seu SAP. Pode atualizar pelo site."
ElseIf Has("OCUPADO") Then
    code = "OCUPADO": advice = "O SAP está ocupado ou com uma janela esperando você. Termine e teste de novo."
ElseIf Has("OUTRA_TELA") Then
    code = "OUTRA_TELA": advice = "O robô enxerga o SAP, mas todas as sessões estão em outra transação. Deixe uma na tela inicial, MB51 ou MB52."
ElseIf Has("SO_LEITURA") Then
    code = "SO_LEITURA": advice = "O robô lê o SAP, mas não consegue escrever. O servidor pode estar em modo só leitura para scripts (sapgui/user_scripting_set_readonly). Mande este resultado para a TI."
ElseIf Has("LOGIN") Then
    code = "LOGIN": advice = "O SAP está na tela de login. Entre com o seu usuário e teste de novo."
ElseIf Has("CAIU") Then
    code = "CAIU": advice = "A conexão com o SAP caiu. Feche o aviso, entre de novo e teste outra vez."
ElseIf Has("BLOQUEADO") Then
    code = "BLOQUEADO": advice = "O próprio SAP respondeu que o script está desligado pelo servidor desta conexão. Não é o robô. Mande este resultado para a TI."
ElseIf Has("SEM_TELA") Then
    code = "SEM_TELA": advice = "O SAP tem uma conexão aberta, mas não entrega a tela ao robô e não diz que o servidor bloqueou. Mande este resultado para quem cuida do robô."
ElseIf Has("SCRIPT_LOCAL") Then
    code = "SCRIPT_LOCAL": advice = "O script está desligado neste computador. No SAP: Opções > Acessibilidade e scripting > Scripting > Ativar scripting."
ElseIf Has("SEM_CONEXAO") Then
    code = "SEM_CONEXAO": advice = "O SAP Logon está aberto, mas nenhum sistema foi aberto por ele. Entre no SAP e teste de novo."
Else
    code = "FECHADO": advice = "Não achei o SAP aberto. Abra, entre e teste de novo. Se ele já está aberto, o SAP ou o robô foi aberto como administrador e o outro não: abra os dois do mesmo jeito."
End If

report = advice & vbCrLf & vbCrLf & report
If target <> "" Then
    Dim f
    Set f = fs.CreateTextFile(target, True, True)
    f.Write code & vbCrLf & report
    f.Close
End If
WScript.Echo report
WScript.Quit 0
