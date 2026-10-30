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
$private = @("config\users.json", "config\secret_key.txt", "config\ai_config.json", "config\admin_token.txt", "config\admins.txt")
foreach ($f in $private) {
    $full = Join-Path $OutDir $f
    if (Test-Path $full) {
        Remove-Item $full -Force
        Write-Host "WARNING: stripped tracked private file $f from release tree"
    }
}

# shell scripts must be LF. git archive with core.autocrlf=true used to export CRLF here,
# which makes Linux bash choke on "$'\r': command not found" (silently mis-parses variables).
$crlf = @()
Get-ChildItem -Path $OutDir -Recurse -Filter *.sh -File | ForEach-Object {
    if ((Get-Content -Path $_.FullName -Raw) -match "`r`n") { $crlf += $_.FullName }
}
if ($crlf.Count -gt 0) {
    throw ("gate: CRLF line endings in release tree shell scripts: " + ($crlf -join ", ") + " (see .gitattributes)")
}
Write-Host "gate: all .sh are LF"

# --- OPS-C pre-gate: validate the release tree before it may be packed ---
# 1) syntax gate (AST parse, writes no bytecode into the tree)
python -c "import ast,sys; ast.parse(open(sys.argv[1],encoding='utf-8').read())" (Join-Path $OutDir "app.py")
if ($LASTEXITCODE -ne 0) { throw "gate: syntax check failed on release tree app.py" }

# 2) test-client assertions on the tree itself (fake config: no private files,
#    SECRET_KEY via env so no secret_key.txt is created inside the tree)
$gatePy = @'
import os, sys
sys.dont_write_bytecode = True
os.environ.setdefault("SECRET_KEY", "release-gate-test")
sys.path.insert(0, sys.argv[1])
import app as m
c = m.app.test_client()
r1 = c.get("/")
assert r1.status_code == 200, ("GET / ->", r1.status_code)
r2 = c.post("/login", data={"username": "gate", "password": "gate123456"})
assert r2.status_code == 302, ("POST /login ->", r2.status_code)
print("GATE OK: GET / =200, POST /login =302")
'@
$gateFile = Join-Path $env:TEMP ("opsb_gate_{0}.py" -f [guid]::NewGuid().ToString("n"))
Set-Content -Path $gateFile -Value $gatePy -Encoding ASCII
python $gateFile $OutDir
$gateCode = $LASTEXITCODE
Remove-Item $gateFile -Force
if ($gateCode -ne 0) { throw "gate: test-client assertions failed on release tree" }

# 3) QA-5/QA-2 hooks: skip with notice until those checks land
if (Test-Path (Join-Path $OutDir "tests\baseline_cases.json")) {
    Write-Host "gate: QA-5/QA-2 artifacts present - extend gate here"
} else {
    Write-Host "gate: SKIP QA-5 smoke / QA-2 browser harness (not landed yet)"
}

$sha = (git rev-parse --short $Tag).Trim()
Set-Content -Path (Join-Path $OutDir "RELEASE_TAG.txt") -Value $sha -NoNewline
Write-Host "release tree ready: $OutDir (tag $sha)"
Write-Host "pack:  tar -cf release.tar -C $OutDir ."
Write-Host "deploy is refused by deploy_release.sh unless CONFIRM_DEPLOY=1"
