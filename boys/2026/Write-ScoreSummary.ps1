#requires -Version 5.1
param(
    [Parameter(Mandatory = $true)][string]$SitePath,
    [Parameter(Mandatory = $true)][string]$BeforePath,
    [Parameter(Mandatory = $true)][string]$SummaryPath,
    [Parameter(Mandatory = $true)][string]$PrimaryClass
)

$ErrorActionPreference = 'Stop'

function Get-ScoreEntries([string]$folder, [string]$grade) {
    $entries = @{}
    function Add-Entry([string]$matchup, [string]$score, [string]$label) {
        if (!$matchup -or !$score -or $score -eq 'PENDING') { return }
        $names = @($matchup -split '(?i)\s+(?:def\.|vs\.?)\s+', 2)
        $points = @($score -split '\s*-\s*', 2)
        if ($names.Count -eq 2 -and $points.Count -eq 2) {
            $sides = for ($i = 0; $i -lt 2; $i++) {
                $name = (($names[$i] -replace '(?i)\s+\(co-?op\)', '') -replace '\s+', ' ').Trim().ToLowerInvariant()
                "$name=$($points[$i].Trim())"
            }
            $key = (@($sides | Sort-Object) -join '|')
        } else {
            $key = "$matchup|$score".ToLowerInvariant()
        }
        $entries[$key] = "$label $score"
    }

    $scoresPath = Join-Path $folder "scores-$grade.json"
    if (Test-Path -LiteralPath $scoresPath) {
        $cache = Get-Content -Raw -LiteralPath $scoresPath | ConvertFrom-Json
        foreach ($change in @($cache.updatedGames)) {
            if ($change -and $change.opponent) {
                Add-Entry $change.opponent $change.score $change.opponent
            }
        }
    }

    $seedsPath = Join-Path $folder "regional-seeds-$grade.json"
    if (Test-Path -LiteralPath $seedsPath) {
        $seeds = Get-Content -Raw -LiteralPath $seedsPath | ConvertFrom-Json
        foreach ($regional in @($seeds.regionalBrackets.PSObject.Properties)) {
            foreach ($round in @($regional.Value.rounds)) {
                foreach ($game in @($round)) {
                    if ($game.bye -or !$game.winner -or @($game.teams).Count -ne 2 -or
                        @($game.scores).Count -ne 2 -or $null -eq $game.scores[0] -or $null -eq $game.scores[1]) { continue }
                    $matchup = "$($game.teams[0]) vs. $($game.teams[1])"
                    Add-Entry $matchup "$($game.scores[0])-$($game.scores[1])" "Regional $($regional.Name): $matchup"
                }
            }
        }
    }

    $bracketPath = Join-Path $folder "bracket-$grade.json"
    if (Test-Path -LiteralPath $bracketPath) {
        $bracket = Get-Content -Raw -LiteralPath $bracketPath | ConvertFrom-Json
        foreach ($stage in 'regionals', 'sectionals') {
            foreach ($result in @($bracket.$stage.PSObject.Properties)) {
                $game = $result.Value
                if (!$game.winner -or !$game.loser) { continue }
                $matchup = "$($game.winner) def. $($game.loser)"
                $stageName = if ($stage -eq 'regionals') { 'Regional' } else { 'Sectional' }
                Add-Entry $matchup $game.score "${stageName} $($result.Name): $matchup"
            }
        }
        foreach ($result in @($bracket.games.PSObject.Properties)) {
            $game = $result.Value
            if (!$game.winner -or @($game.teams).Count -ne 2 -or @($game.scores).Count -ne 2 -or
                $null -eq $game.scores[0] -or $null -eq $game.scores[1]) { continue }
            $matchup = "$($game.teams[0]) vs. $($game.teams[1])"
            Add-Entry $matchup "$($game.scores[0])-$($game.scores[1])" "State game $($result.Name): $matchup"
        }
    }
    return ,$entries
}

$lines = [System.Collections.Generic.List[string]]::new()
$lines.Add("`n### New or updated scores")
$count = 0
foreach ($class in '1A', '2A', '3A', '4A') {
    $relative = if ($class -eq $PrimaryClass) { '' } else { $class }
    $before = if ($relative) { Join-Path $BeforePath $relative } else { $BeforePath }
    $after = if ($relative) { Join-Path $SitePath $relative } else { $SitePath }
    if (!(Test-Path -LiteralPath $after)) { continue }
    foreach ($grade in '7th', '8th') {
        $old = Get-ScoreEntries $before $grade
        $current = Get-ScoreEntries $after $grade
        $new = @($current.Keys | Where-Object { !$old.ContainsKey($_) } | ForEach-Object { $current[$_] } | Sort-Object -Unique)
        if (!$new.Count) { continue }
        $lines.Add("`n**$class $grade**")
        foreach ($item in $new) {
            $lines.Add('- ' + $item.Replace('&', '&amp;').Replace('<', '&lt;').Replace('>', '&gt;'))
            $count++
        }
    }
}
if (!$count) { $lines.Add('No new or updated scores were found in this run.') }
$lines | Add-Content -LiteralPath $SummaryPath -Encoding UTF8
