#requires -Version 5.1
<#
.SYNOPSIS
    Builds girls state-finals player statistics from official box scores.
.DESCRIPTION
    Reads the 64 published contest links from the selected year's bracket caches. Each
    player's contest statistics are kept separately; tournament totals must not
    be added because they are cumulative. Run from the girls site root.
#>
param([string]$SiteRoot = $PSScriptRoot, [ValidateSet(2024, 2025)][int]$Year = 2025)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '2026\IesaRequest.ps1')

function Get-CellText([string]$html) {
    $text = [System.Net.WebUtility]::HtmlDecode(($html -replace '(?s)<[^>]*>', ''))
    return ($text -replace '\s+', ' ').Trim()
}
function Get-TeamKey([string]$name) {
    return (($name -replace '(?i)\s*\(co-?op\)', '').ToLowerInvariant() -replace '[^a-z0-9]', '')
}
function Get-Number([string]$value, [string]$context) {
    if (!$value) { return 0 }
    if ($value -notmatch '^\d+$') { throw "$context has invalid number '$value'" }
    return [int]$value
}
function Get-Throws([string]$value, [string]$context) {
    if (!$value) { return @(0, 0) }
    if ($value -notmatch '^(\d+)\s*-\s*(\d+)$') { throw "$context has invalid free throws '$value'" }
    $made = [int]$Matches[1]; $attempted = [int]$Matches[2]
    if ($made -gt $attempted) { throw "$context has more free throws made than attempted" }
    return @($made, $attempted)
}
function Read-Game([string]$html, [string]$url, [string]$classCode, [int]$gameNumber) {
    $title = [regex]::Match($html, "(?is)<td\s+class=['""]TableTitle['""][^>]*>\s*$Year\s+Class\s+([78]-[1-4]A)\s+Girls Basketball\s*-\s*Game\s+(\d+)\s*</td>")
    if (!$title.Success -or $title.Groups[1].Value -ne $classCode -or [int]$title.Groups[2].Value -ne $gameNumber) {
        throw "Unexpected game identity: $url"
    }
    $table = [regex]::Match($html, "(?is)<table\s+class=['""]Data['""]>\s*<tr>\s*<td\s+class=['""]TableSubtitle['""][^>]*>[^<]*Statistical Leaders</td>.*?</table>")
    if (!$table.Success) { throw "Missing statistical leaders: $url" }
    $teams = @()
    $team = $null
    foreach ($row in [regex]::Matches($table.Value, '(?is)<tr\b[^>]*>(.*?)</tr>')) {
        $cells = @([regex]::Matches($row.Groups[1].Value, '(?is)<td\b[^>]*>(.*?)</td>') |
            ForEach-Object { Get-CellText $_.Groups[1].Value })
        if ($cells.Count -eq 1 -and $cells[0] -match '^(.*?)\s+Statistical Leaders$') {
            $team = [pscustomobject]@{ name = $Matches[1].Trim(); players = [System.Collections.Generic.List[object]]::new(); total = $null; issues = [System.Collections.Generic.List[string]]::new() }
            $teams += $team
        } elseif ($cells.Count -eq 10 -and $team) {
            $context = "$classCode game $gameNumber $($team.name) $($cells[1])"
            $two = Get-Number $cells[2] $context
            $three = Get-Number $cells[3] $context
            $throws = @(Get-Throws $cells[4] $context)
            $points = Get-Number $cells[5] $context
            if ($points -ne 2 * $two + 3 * $three + $throws[0]) { $team.issues.Add("$($cells[1]): points do not match scoring") }
            if (!$cells[1]) { throw "$context has no player name" }
            $team.players.Add([pscustomobject]@{ number = $cells[0]; name = $cells[1]; two = $two; three = $three; ft = $throws[0]; fta = $throws[1]; points = $points })
        } elseif ($cells.Count -eq 9 -and $cells[0] -eq 'Team Totals' -and $team) {
            $team.total = Get-Number $cells[4] "$classCode game $gameNumber team total"
        }
    }
    if ($teams.Count -ne 2) { throw "$classCode game $gameNumber has $($teams.Count) team tables: $url" }
    foreach ($team in $teams) {
        if ($null -eq $team.total -or !$team.players.Count) { throw "$classCode game $gameNumber $($team.name) has incomplete stats" }
        $sum = ($team.players | Measure-Object -Property points -Sum).Sum
        if ($sum -ne $team.total) { $team.issues.Add("Player points $sum do not match box-score total $($team.total)") }
    }
    return $teams
}

$games = [System.Collections.Generic.List[object]]::new()
foreach ($class in '1A', '2A', '3A', '4A') {
    $folder = if ($class -eq '2A') { Join-Path $SiteRoot "$Year" } else { Join-Path $SiteRoot "$Year\$class" }
    foreach ($grade in '7th', '8th') {
        $classCode = "$($grade.Substring(0, 1))-$class"
        $cache = Get-Content -Raw -LiteralPath (Join-Path $folder "bracket-$grade.json") | ConvertFrom-Json
        foreach ($entry in @($cache.games.PSObject.Properties | Sort-Object { [int]$_.Name })) {
            $number = [int]$entry.Name
            $url = [string]$entry.Value.boxScoreUrl
            if ($url -notmatch '^https://www\.iesa\.org/activities/gbk/scoreboards/contestDetails\.asp\?') { throw "Missing valid $classCode game $number URL" }
            Write-Host "Reading $classCode game $number"
            $html = (Invoke-IesaPage $url).Content
            $teams = @(Read-Game $html $url $classCode $number)
            foreach ($i in 0, 1) {
                if ((Get-TeamKey $teams[$i].name) -ne (Get-TeamKey $entry.Value.teams[$i])) {
                    throw "$classCode game $number team disagrees with bracket: $url"
                }
                if ($teams[$i].total -ne [int]$entry.Value.scores[$i]) {
                    $teams[$i].issues.Add("Box-score total $($teams[$i].total) differs from scoreboard $($entry.Value.scores[$i])")
                    Write-Warning "$classCode game $number $($teams[$i].name): $($teams[$i].issues -join '; ')"
                }
            }
            $games.Add([pscustomobject]@{ grade = $grade; className = $class; game = $number; url = $url; teams = $teams })
        }
    }
}
if ($games.Count -ne 64) { throw "Expected 64 games, got $($games.Count)" }
$output = [pscustomobject]@{ year = $Year; sport = 'girls'; scope = 'IESA state finals'; games = $games }
$json = ConvertTo-Json -InputObject $output -Depth 10 -Compress
[IO.File]::WriteAllText((Join-Path $SiteRoot "player-stats-$Year.json"), $json + "`n", [Text.UTF8Encoding]::new($false))
Write-Host "Saved $($games.Count) games with source discrepancies identified."
