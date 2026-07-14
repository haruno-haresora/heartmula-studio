param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('dev', 'build')]
  [string]$Action
)

if ($env:OS -eq 'Windows_NT') {
  $vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
  if (-not (Test-Path -LiteralPath $vswhere)) {
    throw 'Visual Studio Build Tools with the Desktop C++ workload are required for the Tauri host.'
  }
  $installationPath = & $vswhere -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
  $environmentScript = Join-Path $installationPath 'VC\Auxiliary\Build\vcvars64.bat'
  if (-not $installationPath -or -not (Test-Path -LiteralPath $environmentScript)) {
    throw 'Visual Studio Build Tools with the Desktop C++ workload are required for the Tauri host.'
  }
  $environment = & cmd.exe /d /s /c ('"{0}" >nul && set' -f $environmentScript)
  foreach ($entry in $environment) {
    $pair = $entry -split '=', 2
    if ($pair.Length -eq 2) {
      [Environment]::SetEnvironmentVariable($pair[0], $pair[1], 'Process')
    }
  }
  $env:Path = "$env:USERPROFILE\.cargo\bin;$env:Path"
  & npm.cmd run tauri -- $Action
  exit $LASTEXITCODE
}

npm run tauri -- $Action
