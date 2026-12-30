# WBYD · Configurar o modo automático do conector "Atualizar saldos".
# - Guarda o login do SAP criptografado pelo Windows (DPAPI): só este usuário,
#   neste computador, consegue ler. Nada é gravado na pasta do conector.
# - Coloca o conector para abrir sozinho quando você entra no Windows.
$ErrorActionPreference = 'Stop'
$app = Split-Path -Parent $MyInvocation.MyCommand.Path
$data = Join-Path $env:LOCALAPPDATA 'WBYD-Atualizar-Saldos'
New-Item -ItemType Directory -Force -Path $data | Out-Null
$cfg = Join-Path $data 'sap-login.xml'
$startup = [Environment]::GetFolderPath('Startup')
$link = Join-Path $startup 'WBYD Atualizar saldos.lnk'

function Find-SapLogon {
  $paths = @("${env:ProgramFiles(x86)}\SAP\FrontEnd\SAPgui\saplogon.exe", "$env:ProgramFiles\SAP\FrontEnd\SAPgui\saplogon.exe")
  foreach ($p in $paths) { if ($p -and (Test-Path -LiteralPath $p)) { return $p } }
  return ''
}
function Test-Login {
  Write-Host ''
  Write-Host 'Testando: abrindo o SAP e entrando com o login salvo...' -ForegroundColor Cyan
  $cscript = Join-Path $env:SystemRoot 'SysWOW64\cscript.exe'
  if (-not (Test-Path $cscript)) { $cscript = Join-Path $env:SystemRoot 'System32\cscript.exe' }
  & $cscript //nologo (Join-Path $app 'sap-login.vbs') /testar
  if ($LASTEXITCODE -eq 0) { Write-Host 'OK: o SAP está logado.' -ForegroundColor Green }
  else { Write-Host "Falhou (código $LASTEXITCODE). Veja a mensagem acima." -ForegroundColor Red }
}
function Save-Login {
  Write-Host ''
  Write-Host 'Login automático do SAP' -ForegroundColor Cyan
  Write-Host 'Use o nome da conexão exatamente como aparece na lista do SAP Logon.'
  $entry = Read-Host 'Nome da conexão no SAP Logon'
  $client = Read-Host 'Mandante (ex.: 300; deixe vazio para usar o padrão)'
  $user = Read-Host 'Usuário SAP'
  $password = Read-Host 'Senha SAP (não aparece enquanto digita)' -AsSecureString
  $language = Read-Host 'Idioma (ex.: PT; vazio = padrão)'
  $logon = Find-SapLogon
  if (-not $logon) { $logon = Read-Host 'Caminho completo do saplogon.exe' }
  if (-not $entry -or -not $user -or $password.Length -eq 0) { Write-Host 'Conexão, usuário e senha são obrigatórios. Nada foi salvo.' -ForegroundColor Red; return }
  [pscustomobject]@{ Entry = $entry.Trim(); Client = $client.Trim(); User = $user.Trim().ToUpper(); Language = $language.Trim().ToUpper(); SapLogon = $logon; Password = $password } |
    Export-Clixml -LiteralPath $cfg
  Write-Host "Login salvo e criptografado para o usuário $env:USERNAME deste computador." -ForegroundColor Green
  Write-Host 'Para o robô usar esse login, marque "Abrir o SAP e entrar sozinho" na janela dele.'
  Test-Login
}
function Enable-Startup {
  $shell = New-Object -ComObject WScript.Shell
  $shortcut = $shell.CreateShortcut($link)
  $shortcut.TargetPath = Join-Path $app 'Conectar.cmd'
  $shortcut.WorkingDirectory = $app
  $shortcut.WindowStyle = 7
  $shortcut.Description = 'WBYD - conector Atualizar saldos'
  $shortcut.Save()
  Write-Host 'Pronto: o conector abre sozinho quando você entrar no Windows.' -ForegroundColor Green
  Write-Host 'Não mova esta pasta de lugar; se mover, rode esta opção de novo.'
}

while ($true) {
  Write-Host ''
  Write-Host '=== WBYD · Atualizar saldos · modo automático ===' -ForegroundColor Cyan
  Write-Host ("Login SAP salvo: " + $(if (Test-Path $cfg) { 'sim' } else { 'não' }))
  Write-Host ("Abrir com o Windows: " + $(if (Test-Path $link) { 'sim' } else { 'não' }))
  Write-Host '1) Configurar login automático do SAP'
  Write-Host '2) Testar login agora'
  Write-Host '3) Abrir o conector sozinho ao entrar no Windows'
  Write-Host '4) Apagar o login salvo'
  Write-Host '5) Não abrir mais com o Windows'
  Write-Host '6) Esquecer a conexão com o site (pede código novo)'
  Write-Host '0) Sair'
  switch (Read-Host 'Escolha') {
    '1' { Save-Login }
    '2' { if (Test-Path $cfg) { Test-Login } else { Write-Host 'Configure o login primeiro (opção 1).' -ForegroundColor Yellow } }
    '3' { Enable-Startup }
    '4' { Remove-Item -LiteralPath $cfg -ErrorAction SilentlyContinue; Write-Host 'Login apagado.' -ForegroundColor Green }
    '5' { Remove-Item -LiteralPath $link -ErrorAction SilentlyContinue; Write-Host 'Início automático removido.' -ForegroundColor Green }
    '6' { Remove-Item -LiteralPath (Join-Path $data 'site-token.dat') -ErrorAction SilentlyContinue; Write-Host 'Conexão com o site apagada.' -ForegroundColor Green }
    '0' { return }
    default { }
  }
}
