param(
    [string]$SitePath = $PSScriptRoot,
    [datetime]$SeasonStart = [datetime]::new(2026, 8, 1),
    # Lower-case team names (no "(Co-op)") whose postseason is over: their broadcasts are
    # not requested again and their last capture is kept.
    [string[]]$FinishedTeams = @()
)

# Collects each linked school's Hudl junior-high basketball broadcasts (for this
# site's sport) so the
# team dialog can put a watch link beside a score. Hudl's fan site loads these from
# its public GraphQL API, which is read here and published as hudl-events.json in
# the same shape as nfhs-events.json. Labels use the bracket team name for the
# school's own side because Hudl titles use the high school's name.
$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "IesaSport.ps1")
$hudlGender = $IesaSport.hudlGender
# Words Hudl titles add after the opponent's name for this sport's teams.
$genderWords = if ($IesaIsGirls) { "Womens|Women's|Girls'?" } else { "Mens|Men's|Boys'?" }
$genderAbbreviation = if ($IesaIsGirls) { "GBB" } else { "BBB" }
$endpoint = "https://www.hudl.com/api/public/graphql/query"
$outputPath = Join-Path $SitePath "hudl-events.json"
# team-links.js is shared code beside this script; $SitePath is the season folder.
$links = Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot "team-links.js")
$teams = @([regex]::Matches($links, '"([^"]+)":\s*\{[^}]*hudl:\s*"https://fan\.hudl\.com/[^"]*/organization/(\d+)/') |
    ForEach-Object { [pscustomobject]@{ name = $_.Groups[1].Value; schoolId = $_.Groups[2].Value } })

$query = @'
query($input: GetFanBroadcastsPaginatedInput!) {
  fanBroadcasts(input: $input) {
    edges { node { id broadcastId title broadcastDateUtc teamHeader { gender sport name teamProfileUrl } } }
  }
}
'@

$previous = @{}
if (Test-Path -LiteralPath $outputPath) {
    try {
        $prior = Get-Content -Raw -LiteralPath $outputPath | ConvertFrom-Json
        foreach ($property in $prior.schools.PSObject.Properties) { $previous[$property.Name] = @($property.Value) }
    } catch {
        Write-Warning "Ignoring unreadable $outputPath`: $($_.Exception.Message)"
    }
}

function Get-Opponent([string]$title) {
    # "7th Gr. followed by 8th Gr. - St Anthony Effingham vs Dieterich JH Womens Basketball";
    # "Pawnee High School vs porta Girls' JuniorVarsity Basketball" (no space).
    $matchup = ($title -split '\s+-\s+' | Where-Object { $_ -match '\svs\.?\s' } | Select-Object -Last 1)
    if (!$matchup) { return $null }
    $sides = $matchup -split '\s+vs\.?\s+', 2
    if ($sides.Count -ne 2) { return $null }
    $opponent = $sides[1] -replace "\s*\b(?:$genderWords)?\s*(?:Other|Varsity|JV|Junior\s*Varsity)?\s*Basketball\s*$", ''
    $opponent = $opponent -replace "\b(?:JH|Jr\.? High|Lady \w+|$genderAbbreviation)\b", ' ' -replace '\s+', ' '
    $opponent = $opponent.Trim()
    if ($opponent) { return $opponent } else { return $null }
}

$schools = [ordered]@{}
foreach ($team in $teams) {
    $teamKey = (($team.name -replace '(?i)\s+\(Co-?op\)$', '') -replace '\s+', ' ').Trim().ToLowerInvariant()
    if ($previous.ContainsKey($team.name) -and $teamKey -in $FinishedTeams) {
        $schools[$team.name] = $previous[$team.name]
        continue
    }
    $graphId = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes("School$($team.schoolId)"))
    $ownName = $team.name -replace '\s*\(Co-?op\)$', ''
    try {
        $events = [ordered]@{}
        foreach ($status in "UPCOMING_OR_STREAMING", "ARCHIVED") {
            $body = @{
                query = $query
                variables = @{ input = @{
                    schoolIds = @($graphId); first = 100; broadcastStatusFilter = $status
                    sortType = "BROADCAST_DATE"; sortByAscending = $false
                } }
            } | ConvertTo-Json -Depth 6 -Compress
            $response = Invoke-RestMethod -Method Post -Uri $endpoint -ContentType "application/json" -Body $body -TimeoutSec 30
            if ($response.errors) { throw ($response.errors | Select-Object -First 1).message }
            foreach ($node in $response.data.fanBroadcasts.edges.node) {
                $header = $node.teamHeader
                # Some schools file other sports under a basketball team, so the team name is checked too.
                if ($events.Contains($node.id) -or $header.gender -ne $hudlGender -or $header.sport -ne "BASKETBALL" -or
                    $header.name -notmatch 'Basketball' -or $header.name -notmatch '\b(?:JH|Jr\.?|Junior|Middle|7th|8th)\b') { continue }
                if ($node.title -match '\b6th\b' -and $node.title -notmatch '\b(?:7th|8th)\b') { continue }
                $startTime = [datetime]::Parse($node.broadcastDateUtc, [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::RoundtripKind)
                if ($startTime -lt $SeasonStart) { continue }
                $opponent = Get-Opponent $node.title
                if ($team.name -eq 'Vandalia' -and $opponent -eq 'EJHS') { $opponent = 'Effingham JHS' }
                if (!$node.title) { continue }
                $profile = $header.teamProfileUrl
                if (!$profile -or !$node.broadcastId) { throw "Broadcast $($node.id) has no team profile or player broadcast ID." }
                $playerId = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes("Broadcast$($node.broadcastId)"))
                $label = if ($opponent) { "$ownName vs. $opponent" } else { $node.title }
                $events[$node.id] = [pscustomobject]@{
                    key = $node.id
                    url = $profile.TrimEnd("/") + "/watch?b=" + [Uri]::EscapeDataString($playerId)
                    label = $label
                    team = $team.name
                    title = $node.title
                    start = $node.broadcastDateUtc
                }
            }
        }
        $schools[$team.name] = @($events.Values | Sort-Object start)
    } catch {
        Write-Warning "Unable to read Hudl games for $($team.name): $($_.Exception.Message)"
        if ($previous.ContainsKey($team.name)) { $schools[$team.name] = $previous[$team.name] }
    } finally {
        Start-Sleep -Seconds 1
    }
}

$json = [pscustomobject]@{
    updatedAt = (Get-Date).ToString("yyyy-MM-dd HH:mm")
    schools = $schools
} | ConvertTo-Json -Depth 5
$temporary = "$outputPath.tmp"
$json | Set-Content -Encoding UTF8 -LiteralPath $temporary
Move-Item -LiteralPath $temporary -Destination $outputPath -Force
