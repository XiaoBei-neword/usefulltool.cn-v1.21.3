# release.ps1 — OPS-B local release-tree builder (Windows PowerShell 5.1 compatible)
# Builds a deployable tree from git tracked files only (private configs are
# untracked, so they never enter the package). This script NEVER deploys:
# the CONFIRM_DEPLOY hard gate lives in deploy_release.sh.
param(
    [string]$OutDir = "$PSScriptRoot\release_tree",
    [string]$Tag = "HEAD"
)
$ErrorActionPreference = "Stop"

if (Test-Path $OutDir) { Remove-Item $OutDir -Recurse -Force }
New-Item -ItemType Directory -Path $OutDir | Out-Null

# no PowerShell pipe for binary data: archive to file first, then extract.
# use Windows bsdtar (MSYS tar cannot parse C:\ paths outside Git Bash)
$tmpTar = Join-Path $env:TEMP ("opsb_rel_{0}.tar" -f [guid]::NewGuid().ToString("n"))
git archive --format=tar --output $tmpTar $Tag
if ($LASTEXITCODE -ne 0) { throw "git archive failed for tag $Tag" }
& "$env:SystemRoot\System32\tar.exe" -xf $tmpTar -C $OutDir
if ($LASTEXITCODE -ne 0) { throw "tar extract failed" }
Remove-Item $tmpTar -Force

# defense in depth: private configs must never ship, even if someone tracks them
$private = @("config\users.json", "config\secret_key.txt", "config\ai_config.json")
foreach ($f in $private) {
    $full = Join-Path $OutDir $f
    if (Test-Path $full) {
        Remove-Item $full -Force
        Write-Host "WARNING: stripped tracked private file $f from release tree"
    }
}

$sha = (git rev-parse --short $Tag).Trim()
Set-Content -Path (Join-Path $OutDir "RELEASE_TAG.txt") -Value $sha -NoNewline
Write-Host "release tree ready: $OutDir (tag $sha)"
Write-Host "pack:  tar -cf release.tar -C $OutDir ."
Write-Host "deploy is refused by deploy_release.sh unless CONFIRM_DEPLOY=1"
