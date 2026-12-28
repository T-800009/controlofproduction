# WBYD · Fecha o aviso de conexão perdida do SAP GUI ("connection to partner ... broken").
# Enquanto esse aviso está aberto, o SAP não responde e o robô fica parado.
# Só clica no OK desse aviso: a janela tem que ser do SAP e o texto tem que falar da conexão.
# Qualquer outra janela fica como está. O que foi fechado vai para quedas-sap.log.
$ErrorActionPreference = 'Stop'
$log = Join-Path $env:LOCALAPPDATA 'WBYD-Atualizar-Saldos\quedas-sap.log'
function Write-Log($text) {
    try { Add-Content -LiteralPath $log -Encoding UTF8 -Value ((Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + ' | ' + $text) } catch { }
}
function Where-Property($property, $value) {
    New-Object System.Windows.Automation.PropertyCondition($property, $value)
}
try {
    Add-Type -AssemblyName UIAutomationClient
    Add-Type -AssemblyName UIAutomationTypes
    $element = [System.Windows.Automation.AutomationElement]
    $kind = [System.Windows.Automation.ControlType]
    $children = [System.Windows.Automation.TreeScope]::Children
    $inside = [System.Windows.Automation.TreeScope]::Descendants
    $mine = (Get-Process -Id $PID).SessionId
    $processes = @(Get-Process -Name saplogon, saplgpad, sapgui -ErrorAction SilentlyContinue | Where-Object { $_.SessionId -eq $mine })
    foreach ($process in $processes) {
        $dialogs = @()
        foreach ($window in @($element::RootElement.FindAll($children, (Where-Property $element::ProcessIdProperty $process.Id)))) {
            if ($window.Current.ClassName -eq '#32770') { $dialogs += $window }
            $dialogs += @($window.FindAll($children, (Where-Property $element::ClassNameProperty '#32770')))
        }
        foreach ($dialog in $dialogs) {
            $parts = @($dialog.FindAll($inside, (Where-Property $element::ControlTypeProperty $kind::Text)) | ForEach-Object { $_.Current.Name })
            $text = ($parts -join ' ') -replace '\s+', ' '
            if ($text -notmatch 'connection to partner|partner .+ (broken|not reached)|WSAECONN|WSAETIMEDOUT') { continue }
            $button = @($dialog.FindAll($inside, (Where-Property $element::ControlTypeProperty $kind::Button))) | Where-Object { $_.Current.Name -match '^(OK|N.o|No)$' } | Select-Object -First 1
            if ($null -eq $button) { Write-Log ('Aviso sem botao OK: ' + $text); continue }
            $button.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
            Write-Log ('Aviso fechado: ' + $text)
        }
    }
} catch {
    Write-Log ('Nao consegui conferir o aviso: ' + $_.Exception.Message)
}
