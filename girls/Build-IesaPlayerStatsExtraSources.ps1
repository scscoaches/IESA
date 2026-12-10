#requires -Version 5.1
param([switch]$SelfTest, [int[]]$Years)

$ErrorActionPreference = 'Stop'
$repo = Split-Path $PSScriptRoot -Parent
. (Join-Path $PSScriptRoot '2026\IesaRequest.ps1')
Add-Type -AssemblyName System.Web

function Read-ExtraScoreboard([string]$html, [int]$year, [string]$grade, [string]$className, [string]$sourceUrl) {
    $number = $grade.Substring(0, 1)
    $heading = "${number}th Grade Class $className  State Tournament"
    $start = $html.IndexOf($heading, [StringComparison]::OrdinalIgnoreCase)
    if ($start -lt 0) { throw "Missing $heading at $sourceUrl" }
    $next = [regex]::Match($html.Substring($start + $heading.Length), "(?is)<td\s+class=['""]Score-Meet['""][^>]*>")
    $end = if ($next.Success) { $start + $heading.Length + $next.Index } else { $html.Length }
    $scope = $html.Substring($start, $end - $start)
    $rows = [regex]::Matches($scope, "(?is)<tr>\s*<td\s+class=['""]ScoreData['""][^>]*>(.*?)</td>\s*<td\s+class=['""]ScoreData-Score['""][^>]*>(.*?)</td>\s*<td\s+class=['""]ScoreData-Row['""][^>]*>(.*?)</td>\s*</tr>")
    if ($rows.Count -ne 8) { throw "Expected eight $year $grade $className games at $sourceUrl" }
    $games = [Collections.Generic.List[object]]::new()
    for ($i = 0; $i -lt $rows.Count; $i++) {
        $row = $rows[$i]
        $schools = @([regex]::Matches($row.Groups[1].Value, "(?is)<td\s+class=['""]ScoreData-BracketSchool['""][^>]*>(.*?)</td>"))
        if ($schools.Count -ne 2) { throw "Expected two schools in $sourceUrl game $($i + 1)" }
        $teams = @($schools | ForEach-Object {
            ([Net.WebUtility]::HtmlDecode(($_.Groups[1].Value -replace '(?s)<[^>]*>', '')) -replace '\s+', ' ').Trim()
        })
        $scores = [regex]::Match($row.Groups[2].Value, '(?i)^\s*(\d+)\s*<br\s*/?>\s*(\d+)\s*$')
        $finished = ([Net.WebUtility]::HtmlDecode(($row.Groups[3].Value -replace '(?s)<[^>]*>', '')) -replace '\s+', ' ').Trim()
        if (!$teams[0] -or !$teams[1] -or !$scores.Success -or $finished -notmatch '^(?:F(?:\s|$)|Forfeit\b)') {
            throw "Incomplete state result at $sourceUrl game $($i + 1)"
        }
        $link = [regex]::Match($row.Groups[3].Value, '(?i)href\s*=\s*[''"](?<href>[^''"]*contestDetails\.asp\?[^''"]+)[''"]')
        $detailUrl = ''
        if ($link.Success) {
            $detailUrl = [uri]::new([uri]$sourceUrl, [Net.WebUtility]::HtmlDecode($link.Groups['href'].Value)).AbsoluteUri
            $query = [System.Web.HttpUtility]::ParseQueryString(([uri]$detailUrl).Query)
            if ($query['Year'] -ne "$year" -or $query['Class'] -ne "$number-$className" -or
                $query['Position'] -ne "$(8 - $i)" -or !$query['StateContestID'] -or !$query['StateID']) {
                throw "Invalid game link at $sourceUrl game $($i + 1)"
            }
        }
        $games.Add([pscustomobject]@{
            grade=$grade; className=$className; game=$i + 1; url=$detailUrl
            expectedTeams=$teams; expectedScores=@([int]$scores.Groups[1].Value, [int]$scores.Groups[2].Value)
            sourceUrl=$sourceUrl
        })
    }
    return $games.ToArray()
}

if ($SelfTest) {
    $row = "<tr><td class='ScoreData'><table><tr><td class='ScoreData-BracketSchool'>Alpha</td></tr><tr><td class='ScoreData-BracketSchool'>Beta</td></tr></table></td><td class='ScoreData-Score'>3<br>2</td><td class='ScoreData-Row'>F</td></tr>"
    $fixture = '7th Grade Class 2A  State Tournament' + ($row * 8)
    $games = @(Read-ExtraScoreboard $fixture 2007 '7th' '2A' 'https://www.iesa.org/activities/bbk/scoreboards/index.asp?Year=2007&Class=7-2A')
    if ($games.Count -ne 8 -or $games[0].expectedTeams[0] -ne 'Alpha' -or $games[7].game -ne 8 -or $games[0].url) { throw 'Extra scoreboard parsing failed' }
    $failed = $false
    try { Read-ExtraScoreboard ($fixture.Replace('3<br>2', '')) 2007 '7th' '2A' 'fixture' | Out-Null } catch { $failed = $true }
    if (!$failed) { throw 'Incomplete extra scoreboard was accepted' }
    if (@(Read-ExtraScoreboard ($fixture.Replace('>F</td>', '>Forfeit</td>')) 2007 '7th' '2A' 'fixture').Count -ne 8) { throw 'Forfeit parsing failed' }
    $detail = "/activities/bbk/scoreboards/contestDetails.asp?StateContestID=1&amp;StateID=2&amp;Year=2007&amp;Class=7-2A&amp;Position=8"
    $linkedRow = $row.Replace('>F</td>', ">F <a href='$detail'>INFO</a></td>")
    $linkedFixture = '7th Grade Class 2A  State Tournament' + $linkedRow + ($row * 7)
    if (!(Read-ExtraScoreboard $linkedFixture 2007 '7th' '2A' 'https://www.iesa.org/activities/bbk/scoreboards/index.asp?Year=2007&Class=7-2A')[0].url) { throw 'Game link parsing failed' }
    $failed = $false
    try { Read-ExtraScoreboard ($linkedFixture.Replace('Position=8', 'Position=7')) 2007 '7th' '2A' 'https://www.iesa.org/activities/bbk/scoreboards/index.asp?Year=2007&Class=7-2A' | Out-Null } catch { $failed = $true }
    if (!$failed) { throw 'Invalid game link was accepted' }
    Write-Output 'Extra scoreboard parsing checks passed.'
    return
}

$missing = [ordered]@{ '2007'=@('2A','4A'); '2008'=@('4A'); '2009'=@('1A'); '2011'=@('2A'); '2015'=@('3A') }
foreach ($requested in $Years) { if (!$missing.Contains("$requested")) { throw "No supplemental classes configured for $requested" } }
foreach ($year in $missing.Keys) {
    if ($Years -and [int]$year -notin $Years) { continue }
    $path = Join-Path $repo "boys\player-stats-extra-$year.json"
    if (Test-Path -LiteralPath $path) { throw "Supplemental source file already exists: $path" }
    $classes = @($missing["$year"])
    if (!$classes.Count) { throw "No supplemental classes configured for $year" }
    $games = [Collections.Generic.List[object]]::new()
    foreach ($grade in '7th','8th') {
        $url = "https://www.iesa.org/activities/bbk/scoreboards/index.asp?Year=$year&Class=$($grade.Substring(0,1))-1A"
        $html = [string](Invoke-IesaPage $url).Content
        foreach ($className in $classes) {
            foreach ($game in @(Read-ExtraScoreboard $html ([int]$year) $grade $className $url)) { $games.Add($game) }
        }
    }
    if ($games.Count -ne 16 * $classes.Count) { throw "Incomplete supplemental sources for $year" }
    $data = [pscustomobject]@{ year=[int]$year; sport='boys'; games=@($games.ToArray()) }
    $pending = "$path.$PID.pending"
    try {
        [IO.File]::WriteAllText($pending, ((ConvertTo-Json -InputObject $data -Depth 10 -Compress) + "`n"), [Text.UTF8Encoding]::new($false))
        [IO.File]::Move($pending, $path)
    } finally { if (Test-Path -LiteralPath $pending) { Remove-Item -LiteralPath $pending } }
    Write-Output "Recorded $($games.Count) source games for boys $year."
}
