#requires -Version 5.1
. (Join-Path $PSScriptRoot 'IesaTestHelpers.ps1')
$root = Join-Path ([IO.Path]::GetTempPath()) ("iesa-hudl-test-" + [guid]::NewGuid().ToString('N'))
$season = Join-Path $root '2026'

function Invoke-RestMethod {
    param($Method, $Uri, $ContentType, $Body, $TimeoutSec)
    $input = (ConvertFrom-Json $Body).variables.input
    if ($input.broadcastStatusFilter -eq 'ARCHIVED') {
        $nodes = @(
            @{ id = 'game'; title = 'VJHS GBB vs Litchfield JH GBB'; broadcastDateUtc = '2026-10-15T22:00:00Z'
               teamHeader = @{ gender = 'WOMENS'; sport = 'BASKETBALL'; name = 'JH Basketball - Girls 6th - 8th' }
               organization = @{ organizationProfileUrl = 'https://fan.hudl.com/vandalia' } },
            @{ id = 'ejhs'; title = 'VJHS vs EJHS'; broadcastDateUtc = '2026-10-16T22:00:00Z'
               teamHeader = @{ gender = 'WOMENS'; sport = 'BASKETBALL'; name = 'JH Basketball - Girls 6th - 8th' }
               organization = @{ organizationProfileUrl = 'https://fan.hudl.com/vandalia' } },
            @{ id = 'tournament'; title = 'Old Capital Classic - 7th Grade GBB'; broadcastDateUtc = '2026-11-18T22:00:00Z'
               teamHeader = @{ gender = 'WOMENS'; sport = 'BASKETBALL'; name = 'JH Basketball - Girls 6th - 8th' }
               organization = @{ organizationProfileUrl = 'https://fan.hudl.com/vandalia' } },
            @{ id = 'sixth'; title = '6th Grade Girls Tournament'; broadcastDateUtc = '2026-11-07T15:00:00Z'
               teamHeader = @{ gender = 'WOMENS'; sport = 'BASKETBALL'; name = 'JH Basketball - Girls 6th - 8th' }
               organization = @{ organizationProfileUrl = 'https://fan.hudl.com/vandalia' } },
            @{ id = 'mixed'; title = '6th and 7th Grade Girls Tournament'; broadcastDateUtc = '2026-11-20T15:00:00Z'
               teamHeader = @{ gender = 'WOMENS'; sport = 'BASKETBALL'; name = 'JH Basketball - Girls 6th - 8th' }
               organization = @{ organizationProfileUrl = 'https://fan.hudl.com/vandalia' } },
            @{ id = 'varsity'; title = 'Vandalia vs Litchfield'; broadcastDateUtc = '2026-11-19T22:00:00Z'
               teamHeader = @{ gender = 'WOMENS'; sport = 'BASKETBALL'; name = 'Basketball - Girls V' }
               organization = @{ organizationProfileUrl = 'https://fan.hudl.com/vandalia' } }
        )
    } else { $nodes = @() }
    $edges = @($nodes | ForEach-Object { @{ node = $_ } })
    return [pscustomobject]@{ data = [pscustomobject]@{ fanBroadcasts = [pscustomobject]@{ edges = $edges } } }
}
function Start-Sleep { param($Seconds) }

try {
    New-Item -ItemType Directory -Force -Path $season | Out-Null
    Copy-Item (Join-Path $script:RepoRoot '2026\Update-HudlEvents.ps1') $season
    Copy-Item (Join-Path $script:RepoRoot '2026\IesaSport.ps1') $season
    '"Vandalia": { hudl: "https://fan.hudl.com/usa/il/vandalia/organization/6033/vandalia-high-school" }' |
        Set-Content -Encoding UTF8 (Join-Path $season 'team-links.js')
    & (Join-Path $season 'Update-HudlEvents.ps1') -SeasonStart ([datetime]'2026-08-01')
    $events = @((Get-Content -Raw (Join-Path $season 'hudl-events.json') | ConvertFrom-Json).schools.Vandalia)
    Assert-Equal 4 $events.Count 'exclude varsity and sixth-grade-only broadcasts'
    Assert-Equal 'Vandalia vs. Litchfield' $events[0].label 'GBB and JH removed from opponent name'
    Assert-Equal 'Vandalia vs. Effingham JHS' $events[1].label 'Vandalia EJHS broadcast identifies Effingham JHS'
    Assert-Equal 'Vandalia' $events[2].team 'tournament retains its owning team'
    Assert-Equal 'Old Capital Classic - 7th Grade GBB' $events[2].label 'tournament title is preserved'
    Assert-Equal 'mixed' $events[3].key 'mixed sixth- and seventh-grade tournament retained'
    Get-TestResult
} finally {
    if (Test-Path -LiteralPath $root) { Remove-Item -LiteralPath $root -Recurse -Force }
}
