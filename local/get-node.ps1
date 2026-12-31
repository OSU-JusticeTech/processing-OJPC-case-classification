# Prints the folder of a Node.js that can run the app, downloading one into
# tools.local if this computer has none. "Start OJPC.bat" uses it.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$say = { param($text) [Console]::Error.WriteLine($text) }
try {
  $existing = Get-Command node.exe -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($existing) {
    $version = ''
    try { $version = [string](& $existing.Source -p 'process.versions.node') } catch { }
    if ($version -match '^(\d+)\.(\d+)') {
      $major = [int]$Matches[1]; $minor = [int]$Matches[2]
      if ($major -gt 22 -or ($major -eq 22 -and $minor -ge 12) -or ($major -eq 20 -and $minor -ge 19)) {
        Write-Output (Split-Path -Parent $existing.Source)
        exit 0
      }
    }
  }

  $line = Get-Content (Join-Path $PSScriptRoot 'node-builds.txt') | Where-Object { $_.StartsWith('win-x64 ') }
  $null, $sum, $url = $line -split ' '
  $tools = Join-Path $root 'tools.local'
  $folder = Join-Path $tools ([IO.Path]::GetFileNameWithoutExtension($url))
  if (-not (Test-Path (Join-Path $folder 'node.exe'))) {
    New-Item -ItemType Directory -Force $tools | Out-Null
    $download = Join-Path $tools 'node.zip'
    & $say 'Downloading Node.js (about 35 MB)...'
    try {
      [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
      $client = New-Object Net.WebClient
      $client.Proxy.Credentials = [Net.CredentialCache]::DefaultCredentials
      $client.DownloadFile($url, $download)
    } catch {
      & $say "Node.js could not be downloaded: $($_.Exception.Message)"
      & $say 'Check the internet connection. A company network may be blocking nodejs.org.'
      exit 1
    }
    $sha = [Security.Cryptography.SHA256]::Create()
    $stream = [IO.File]::OpenRead($download)
    try { $actual = -join ($sha.ComputeHash($stream) | ForEach-Object { $_.ToString('x2') }) } finally { $stream.Dispose() }
    if ($actual -ne $sum) {
      Remove-Item $download
      & $say 'The Node.js download was damaged or changed on the way, so it was not used. Try again.'
      exit 1
    }
    & $say 'Unpacking Node.js...'
    $unpacking = Join-Path $tools 'node.unpacking'
    if (Test-Path $unpacking) { Remove-Item -Recurse -Force $unpacking }
    New-Item -ItemType Directory $unpacking | Out-Null
    & "$env:SystemRoot\System32\tar.exe" -xf $download -C $unpacking --strip-components=1
    if ($LASTEXITCODE -ne 0) { throw 'Node.js could not be unpacked.' }
    Move-Item $unpacking $folder
    Remove-Item $download
  }
  Write-Output $folder
} catch {
  & $say "Node.js could not be set up: $($_.Exception.Message)"
  exit 1
}
