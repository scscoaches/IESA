#requires -Version 5.1
. (Join-Path $PSScriptRoot 'IesaTestHelpers.ps1')
$root = Join-Path ([IO.Path]::GetTempPath()) ("iesa-nfhs-test-" + [guid]::NewGuid().ToString('N'))
$season = Join-Path $root '2026'
$global:IesaNfhsTestRequests = New-Object System.Collections.Generic.List[string]

function Invoke-WebRequest {
    param([switch]$UseBasicParsing, [string]$Uri, $TimeoutSec)
    $global:IesaNfhsTestRequests.Add($Uri)
    $slug = ([uri]$Uri).Segments[2].TrimEnd('/')
    $html = "<a href=`"/events/$slug/gam123`" aria-label=`"Alpha vs. Beta`"><span class=`"line-clamp-1 text-ellipsis break-all`">Middle School Girls Basketball</span><time datetime=`"2026-10-01T22:00:00Z`"></time></a>"
    $html += "<a href=`"/events/$slug/gam456`" aria-label=`"6th Grade Girls Basketball - Alpha vs. Beta`"><span class=`"line-clamp-1 text-ellipsis break-all`">Middle School Girls Basketball</span><time datetime=`"2026-10-02T22:00:00Z`"></time></a>"
    $html += "<a href=`"/events/$slug/gam789`" aria-label=`"6th and 7th Grade Girls Basketball - Alpha vs. Beta`"><span class=`"line-clamp-1 text-ellipsis break-all`">Middle School Girls Basketball</span><time datetime=`"2026-10-03T22:00:00Z`"></time></a>"
    return [pscustomobject]@{ Content = $html }
}
function Start-Sleep { param($Seconds) }

try {
    New-Item -ItemType Directory -Force -Path $season | Out-Null
    Copy-Item (Join-Path $script:RepoRoot '2026\Update-NfhsEvents.ps1') $season
    Copy-Item (Join-Path $script:RepoRoot '2026\IesaSport.ps1') $season
    '"Vandalia": { nfhs: ["https://www.nfhsnetwork.com/schools/high-school-vandalia-il", "https://www.nfhsnetwork.com/schools/junior-high-vandalia-il"] }' |
        Set-Content -Encoding UTF8 (Join-Path $season 'team-links.js')
    & (Join-Path $season 'Update-NfhsEvents.ps1') -SeasonStart ([datetime]'2026-08-01')
    $schools = (Get-Content -Raw (Join-Path $season 'nfhs-events.json') | ConvertFrom-Json).schools
    Assert-Equal 2 $global:IesaNfhsTestRequests.Count 'both NFHS school pages requested'
    Assert-True ($null -ne $schools.PSObject.Properties['high-school-vandalia-il'] -and @($schools.'high-school-vandalia-il').Count -eq 2) 'high-school events saved, excluding sixth-grade-only games'
    Assert-True ($null -ne $schools.PSObject.Properties['junior-high-vandalia-il'] -and @($schools.'junior-high-vandalia-il').Count -eq 2) 'junior-high events saved, retaining mixed grades'
    Get-TestResult
} finally {
    Remove-Variable -Name IesaNfhsTestRequests -Scope Global
    if (Test-Path -LiteralPath $root) { Remove-Item -LiteralPath $root -Recurse -Force }
}
