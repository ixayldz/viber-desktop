param([switch]$SkipEngine, [switch]$Package, [switch]$Test)
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
$env:DOTNET_CLI_TELEMETRY_OPTOUT='1'
$env:TURBO_TELEMETRY_DISABLED='1'
$env:DOTNET_CLI_HOME="$PWD\.turbo\dotnet"
$env:NUGET_PACKAGES="$PWD\.turbo\nuget"
$project='apps/desktop/windows/ViberDesktop.csproj'
New-Item -ItemType Directory -Force .turbo | Out-Null
if (!$SkipEngine) {
  & node_modules/.bin/turbo.cmd run build --filter=@viber-desktop/daemon --filter=@viber-desktop/cli --filter=@viber-desktop/web
  if ($LASTEXITCODE) { throw 'Engine build failed' }
}
node scripts/bundle-windows.mjs
if ($LASTEXITCODE) { throw 'Bundling failed' }
# WebView2 is the only package. Use the local NuGet cache when it has the exact version.
$version=([xml](Get-Content $project)).SelectSingleNode('//PackageReference').Version
$cache="$env:USERPROFILE\.nuget\packages"
$source=if (Test-Path "$cache\microsoft.web.webview2\$version\*.nupkg") { $cache } else { 'https://api.nuget.org/v3/index.json' }
dotnet restore $project --source $source
if ($LASTEXITCODE) { throw 'Restore failed' }
dotnet publish $project --no-restore -c Release
if ($LASTEXITCODE) { throw 'Publish failed' }
Copy-Item apps/desktop/release/ViberDesktop.exe ViberDesktop.exe -Force
$folder=$PWD.Path
if ($Package) {
  $folder=Join-Path $PWD ('.turbo\ViberDesktop-'+[guid]::NewGuid())
  node scripts/package-windows.mjs $folder
  if ($LASTEXITCODE) { throw 'Packaging failed' }
}
if ($Test) {
  $env:VIBER_DESKTOP_TEST='1'
  $env:VIBER_DESKTOP_HOME=Join-Path $env:TEMP ('desktop-test-'+[guid]::NewGuid())
  $proc=Start-Process -FilePath "$folder\ViberDesktop.exe" -ArgumentList '--smoke' -WindowStyle Hidden -PassThru -WorkingDirectory $PWD.Path
  $env:VIBER_DESKTOP_HOME=Join-Path $env:TEMP ('desktop-test-'+[guid]::NewGuid())
  $shell=Start-Process -FilePath "$folder\ViberDesktop.exe" -ArgumentList '--smoke-shell' -PassThru -WorkingDirectory $PWD.Path
  if (!$proc.WaitForExit(95000) -or !$shell.WaitForExit(60000)) { throw 'Smoke test timeout' }
  Get-Content .turbo/desktop-smoke.log, .turbo/shell-smoke.log
  if ($proc.ExitCode -ne 0 -or $shell.ExitCode -ne 0) { throw 'Smoke test failed' }
}
if ($Package) {
  # Git Bash puts GNU tar first in PATH. It cannot write ZIP files.
  & "$env:SystemRoot\System32\tar.exe" -a -cf ViberDesktop-Windows-x64.zip -C $folder .
  if ($LASTEXITCODE) { throw 'Archive failed' }
}
