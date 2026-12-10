#requires -Version 5.1
param([switch]$SelfTest)

$ErrorActionPreference = 'Stop'
$repo = Split-Path $PSScriptRoot -Parent
. (Join-Path $PSScriptRoot '2026\IesaRequest.ps1')
$statusPath = Join-Path $PSScriptRoot 'player-stats-ingestion-status.json'
$logPath = Join-Path $PSScriptRoot 'player-stats-ingestion.log'

function Save-JsonAtomic($value, [string]$path, [switch]$NoReplace) {
    $pending = "$path.$PID.pending"
    $backup = "$path.$PID.previous"
    try {
        [IO.File]::WriteAllText($pending, ((ConvertTo-Json -InputObject $value -Depth 20 -Compress) + "`n"), [Text.UTF8Encoding]::new($false))
        if ($NoReplace) { [IO.File]::Move($pending, $path) }
        elseif ([IO.File]::Exists($path)) { [IO.File]::Replace($pending, $path, $backup) }
        else { [IO.File]::Move($pending, $path) }
    } finally {
        if ([IO.File]::Exists($pending)) { [IO.File]::Delete($pending) }
        if ([IO.File]::Exists($backup)) { [IO.File]::Delete($backup) }
    }
}
function Read-Json([string]$path) {
    return Get-Content -Raw -Encoding UTF8 -LiteralPath $path | ConvertFrom-Json
}
function Read-IesaHtml($response) {
    $html = $response.Content
    if ([string]$response.Headers['Content-Type'] -notmatch '(?i)\bcharset\s*=' -and
        $html -match "(?is)<meta\b[^>]*\bcharset\s*=\s*['""]?\s*utf-8\b") {
        $bytes = $response.RawContentStream.ToArray()
        $byteText = [Text.Encoding]::GetEncoding(28591).GetString($bytes)
        $byteText = [regex]::Replace($byteText, "(?is)(<td\b[^>]*\bclass=['""]Info['""][^>]*>\s*<b>\s*Game Comments:\s*</b>).*?(</td>)", '$1$2')
        $html = [Text.UTF8Encoding]::new($false, $true).GetString([Text.Encoding]::GetEncoding(28591).GetBytes($byteText))
    }
    return $html
}
function Text([string]$html) {
    return ([Net.WebUtility]::HtmlDecode(($html -replace '(?s)<[^>]*>', '')) -replace '\s+', ' ').Trim()
}
function TeamKey([string]$name) {
    return (($name -replace '(?i)\s*\(co-?op\)', '').ToLowerInvariant() -replace '[^a-z0-9]', '')
}
function Same-Team($job, [string]$actual, [string]$expected) {
    $actualKey = TeamKey $actual
    $expectedKey = TeamKey $expected
    if ($actualKey -eq $expectedKey) { return $true }
    return (($job.sport -eq 'girls' -and $job.year -eq 2017 -and $job.grade -eq '8th' -and
        $job.className -eq '2A' -and $actualKey -eq 'lewistowncentral' -and $expectedKey -eq 'lewistownjhs') -or
        ($job.sport -eq 'boys' -and $job.year -eq 2006 -and $job.grade -eq '8th' -and
        $job.className -eq 'A' -and $job.url -match '[?&]StateContestID=16957(&|$)' -and
        $actualKey -eq 'royalprairieview' -and $expectedKey -eq 'royalprairieviewogden') -or
        ($job.sport -eq 'boys' -and $job.year -eq 2015 -and $job.grade -eq '8th' -and
        $job.className -eq '3A' -and $actualKey -eq 'calumetpark' -and $expectedKey -eq 'calumetparkcalumet') -or
        ($job.sport -eq 'boys' -and $job.year -eq 2007 -and $job.grade -eq '8th' -and
        $job.className -eq '2A' -and $job.url -match '[?&]StateContestID=17244(&|$)' -and
        $actualKey -eq 'fordheightsbeck' -and $expectedKey -eq 'fordheightscottagegroveugc'))
}
function Number([string]$value) {
    if (!$value) { return 0 }
    if ($value -notmatch '^\d+$') { throw "Invalid number '$value'" }
    return [int]$value
}
function Read-ScoringLeaders($job, [string]$html) {
    $tables = @([regex]::Matches($html, "(?is)<table\s+class=['""]Data['""][^>]*>\s*<tr>\s*<td\s+class=['""]TableSubtitle2['""][^>]*>[^<]*Scoring\s+Leaders</td>.*?</table>"))
    if (!$tables.Count) { return $null }
    if ($tables.Count -ne 1) { throw "Unexpected scoring tables for $($job.url)" }
    $table = $tables[0].Value
    $names = @([regex]::Matches($table, "(?is)<td\s+class=['""]TableSubtitle2['""][^>]*>(.*?)\s+Scoring\s+Leaders</td>") | ForEach-Object { Text $_.Groups[1].Value })
    if ($names.Count -ne 2) { throw "Expected two scoring teams for $($job.url)" }
    foreach ($i in 0,1) {
        if (!(Same-Team $job $names[$i] $job.expectedTeams[$i])) { throw "Scoring table team mismatch for $($job.url)" }
    }
    $headers = @([regex]::Matches($table, '(?is)<th\b[^>]*>(.*?)</th>') | ForEach-Object { Text $_.Groups[1].Value })
    if (($headers -join '|') -ne 'No|Player|2FG|3FG|FT-FTA|Total|No|Player|2FG|3FG|FT-FTA|Total') { throw "Unexpected scoring columns for $($job.url)" }
    $players = @([Collections.Generic.List[object]]::new(), [Collections.Generic.List[object]]::new())
    $issues = @([Collections.Generic.List[string]]::new(), [Collections.Generic.List[string]]::new())
    $totals = @($null, $null)
    foreach ($row in [regex]::Matches($table, '(?is)<tr\b[^>]*>(.*?)</tr>')) {
        $cells = @([regex]::Matches($row.Groups[1].Value, '(?is)<td\b[^>]*>(.*?)</td>') | ForEach-Object { Text $_.Groups[1].Value })
        if ($cells.Count -eq 13) {
            foreach ($i in 0,1) {
                $offset = 7 * $i
                $name = $cells[$offset + 1]
                $throws = $cells[$offset + 4]
                if ($throws -eq '-') { $throws = '' }
                if (!$name) {
                    if ((Number $cells[$offset + 2]) -or (Number $cells[$offset + 3]) -or $throws -or (Number $cells[$offset + 5])) { throw "Scoring row without player for $($job.url)" }
                    if ($cells[$offset]) { $issues[$i].Add("Unnamed player no. $($cells[$offset]) omitted; no scoring recorded") }
                    continue
                }
                $ft = 0; $fta = 0
                if ($throws) {
                    if ($throws -match '^(\d+)\s*[-/]\s*(\d+)$') {
                        $ft = [int]$Matches[1]; $fta = [int]$Matches[2]
                        if ($ft -gt $fta) {
                            $issues[$i].Add("$name`: free throw attempts inconsistent in source ($throws)")
                            $fta = $null
                        }
                    } elseif ($throws -match '^\d+$') {
                        $ft = [int]$throws; $fta = $null
                        $issues[$i].Add("$name`: free throw attempts not recorded")
                    } elseif ($job.sport -eq 'boys' -and $job.year -eq 2019 -and $job.code -eq '7-4A' -and
                        $job.url -match '[?&]StateContestID=21070(&|$)' -and $name -eq 'Myles Haythorne' -and $throws -eq '0-Q') {
                        $ft = 0; $fta = $null
                        $issues[$i].Add("$name`: free throw attempts unreadable in source ($throws)")
                    } else { throw "Invalid free throws for $($job.url)" }
                }
                $players[$i].Add([pscustomobject]@{ number=$cells[$offset]; name=$name; two=(Number $cells[$offset + 2]); three=(Number $cells[$offset + 3]); ft=$ft; fta=$fta; points=(Number $cells[$offset + 5]) })
            }
        } elseif ($cells.Count -eq 11 -and $cells[0] -eq 'Team Totals' -and $cells[6] -eq 'Team Totals') {
            $totals[0] = Number $cells[4]; $totals[1] = Number $cells[10]
        }
    }
    if (!$players[0].Count -and !$players[1].Count) { return [pscustomobject]@{ status='missing-players'; teams=@() } }
    $teams = [Collections.Generic.List[object]]::new()
    foreach ($i in 0,1) {
        if ($null -eq $totals[$i] -or !$players[$i].Count) { throw "Incomplete scoring table for $($job.url)" }
        foreach ($player in $players[$i]) {
            if ($player.points -ne 2*$player.two + 3*$player.three + $player.ft) { $issues[$i].Add("$($player.name): points do not match scoring") }
        }
        $sum = ($players[$i] | Measure-Object points -Sum).Sum
        if ($sum -ne $totals[$i]) { $issues[$i].Add("Player points $sum do not match box-score total $($totals[$i])") }
        if ($null -ne $job.expectedScores[$i] -and $totals[$i] -ne [int]$job.expectedScores[$i]) { $issues[$i].Add("Box-score total $($totals[$i]) differs from scoreboard $($job.expectedScores[$i])") }
        $teams.Add([pscustomobject]@{ name=$names[$i]; players=@($players[$i].ToArray()); total=$totals[$i]; issues=@($issues[$i].ToArray()) })
    }
    return [pscustomobject]@{ status='available'; teams=@($teams.ToArray()) }
}
function Read-Contest($job, [string]$html) {
    if ($job.sport -eq 'boys' -and $job.year -eq 2016 -and $job.code -eq '8-1A' -and $job.game -eq 8 -and
        $job.url -match '[?&]StateContestID=19968(&|$)' -and
        $html -match "(?is)<table\s+class=['""]DataNoFile['""][^>]*>.*?<td\s+class=['""]msgFile['""][^>]*>\s*No file to display\.\s*</td>") {
        return [pscustomobject]@{ status='unavailable-page'; teams=@() }
    }
    $title = [regex]::Match($html, "(?is)<td\s+class=['""]TableTitle['""][^>]*>(.*?)</(?:td|th)>")
    $expectedTitle = "$($job.year) Class $($job.code) $($job.sport.Substring(0,1).ToUpperInvariant() + $job.sport.Substring(1)) Basketball - Game $($job.game)"
    $actualTitle = if ($title.Success) { Text $title.Groups[1].Value } else { '' }
    $knownTitleError = $job.sport -eq 'girls' -and $job.year -eq 2005 -and $job.code -eq '8A' -and
        $job.game -eq 16 -and $job.url -match '[?&]StateContestID=16887(&|$)' -and
        $actualTitle -eq '2005 Class 8A Girls Basketball - Game 1'
    if ($actualTitle -ne $expectedTitle -and !$knownTitleError) { throw "Unexpected game identity for $($job.url)" }
    $matchup = [regex]::Match($html, "(?is)<td\s+class=['""]TableSubtitle['""][^>]*>(.*?)</td>")
    if (!$matchup.Success -or (Text $matchup.Groups[1].Value) -notmatch '^(.*?)\s+vs\.\s+(.*?)$') { throw "Missing matchup for $($job.url)" }
    $opponents = @($Matches[1], $Matches[2])
    foreach ($i in 0,1) {
        if (!(Same-Team $job $opponents[$i] $job.expectedTeams[$i])) { throw "Team mismatch for $($job.url): $($opponents[$i]) vs $($job.expectedTeams[$i])" }
    }
    $tables = @([regex]::Matches($html, "(?is)<table\s+class=['""]Data['""][^>]*>\s*<tr>\s*<td\s+class=['""]TableSubtitle['""][^>]*>[^<]*Statistical Leaders</td>.*?</table>"))
    if ($tables.Count -eq 0) {
        $scoring = Read-ScoringLeaders $job $html
        if ($null -ne $scoring) { return $scoring }
        return [pscustomobject]@{ status = 'missing-table'; teams = @() }
    }
    $sections = @([regex]::Matches((($tables | ForEach-Object { $_.Value }) -join ''), "(?is)<tr\b[^>]*>\s*<td\s+class=['""]TableSubtitle['""][^>]*>([^<]*?)\s+Statistical Leaders</td>\s*</tr>(.*?)(?=<tr\b[^>]*>\s*<td\s+class=['""]TableSubtitle['""]|</table>)"))
    if ($sections.Count -ne 2) { throw "Expected two player sections for $($job.url), found $($sections.Count)" }
    $teams = [Collections.Generic.List[object]]::new()
    foreach ($i in 0,1) {
        $table = $sections[$i].Groups[2].Value
        $name = Text $sections[$i].Groups[1].Value
        if (!(Same-Team $job $name $job.expectedTeams[$i])) { throw "Player table team mismatch for $($job.url)" }
        $headers = @([regex]::Matches($table, '(?is)<th\b[^>]*>(.*?)</th>') | ForEach-Object { Text $_.Groups[1].Value })
        if (($headers -join '|') -notmatch 'Contest\|Tournament\|No\|Player\|2FG\|3FG\|FT-FTA\|Total\|2FG\|3FG\|FT-FTA\|Total') { throw "Unexpected player columns for $($job.url)" }
        $players = [Collections.Generic.List[object]]::new()
        $issues = [Collections.Generic.List[string]]::new()
        $total = $null
        foreach ($row in [regex]::Matches($table, '(?is)<tr\b[^>]*>(.*?)</tr>')) {
            $cells = @([regex]::Matches($row.Groups[1].Value, '(?is)<td\b[^>]*>(.*?)</td>') | ForEach-Object { Text $_.Groups[1].Value })
            if ($cells.Count -eq 10) {
                if (!$cells[1]) { throw "Missing player name for $($job.url)" }
                $two = Number $cells[2]; $three = Number $cells[3]; $points = Number $cells[5]
                $ft = 0; $fta = 0
                if ($cells[4] -and $cells[4] -ne '-') {
                    if ($cells[4] -match '^(\d+)\s*[-/]\s*(\d+)$') {
                        $ft = [int]$Matches[1]; $fta = [int]$Matches[2]
                        if ($ft -gt $fta) {
                            $issues.Add("$($cells[1]): free throw attempts inconsistent in source ($($cells[4]))")
                            $fta = $null
                        }
                    } elseif ($job.sport -eq 'boys' -and $job.year -eq 2024 -and $job.code -eq '7-2A' -and
                        $job.game -eq 3 -and $job.url -match '[?&]StateContestID=22518(&|$)' -and
                        $cells[1] -eq 'Johnny McFarland' -and $cells[4] -eq '1-f2') {
                        $ft = 1; $fta = $null
                        $issues.Add("$($cells[1]): free throw attempts unreadable in source (1-f2)")
                    } else { throw "Invalid free throws for $($job.url)" }
                }
                if ($points -ne 2*$two + 3*$three + $ft) { $issues.Add("$($cells[1]): points do not match scoring") }
                $players.Add([pscustomobject]@{ number=$cells[0]; name=$cells[1]; two=$two; three=$three; ft=$ft; fta=$fta; points=$points })
            } elseif ($cells.Count -eq 9 -and $cells[0] -eq 'Team Totals') { $total = Number $cells[4] }
        }
        if ($null -eq $total -or !$players.Count) { throw "Incomplete player table for $($job.url)" }
        $sum = ($players | Measure-Object points -Sum).Sum
        if ($sum -ne $total) { $issues.Add("Player points $sum do not match box-score total $total") }
        if ($null -ne $job.expectedScores[$i] -and $total -ne [int]$job.expectedScores[$i]) { $issues.Add("Box-score total $total differs from scoreboard $($job.expectedScores[$i])") }
        $teams.Add([pscustomobject]@{ name=$name; players=@($players.ToArray()); total=$total; issues=@($issues.ToArray()) })
    }
    return [pscustomobject]@{ status='available'; teams=@($teams.ToArray()) }
}
function Get-Jobs([string]$sport, $season) {
    $jobs = [Collections.Generic.List[object]]::new()
    $year = [int]$season.year
    foreach ($class in $season.classes) {
        $folder = Join-Path $repo "$sport\$year"
        if ($class -ne $season.className) { $folder = Join-Path $folder $class }
        foreach ($grade in '7th','8th') {
            $code = $grade.Substring(0,1) + $(if ($class -match '^\d') { "-$class" } else { $class })
            if ($sport -eq 'boys' -and $year -eq 2006) {
                $raw = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $folder "$grade\data.js")
                if ($raw -notmatch '(?s)^\s*window\.earlyTournamentData\s*=\s*(\{.*\})\s*;\s*$') { throw "Invalid 2006 archive $folder $grade" }
                $data = $Matches[1] | ConvertFrom-Json
                if ($data.year -ne $year -or $data.grade -ne $grade -or $data.className -ne $class) { throw "Archive identity mismatch $folder $grade" }
                $entries = @($data.rounds.PSObject.Properties | ForEach-Object { $_.Value })
                $n = 0
                foreach ($entry in $entries) {
                    $n++
                    $jobs.Add([pscustomobject]@{ sport=$sport; year=$year; grade=$grade; className=$class; code=$code; game=$n; url=[string]$entry.boxScoreUrl; expectedTeams=@($entry.teams); expectedScores=@($entry.scores) })
                }
            } else {
                $path = Join-Path $folder "bracket-$grade.json"
                if (!(Test-Path -LiteralPath $path)) { throw "Missing cache $path" }
                $cache = Read-Json $path
                if ($cache.year -ne $year -or $cache.grade -ne $grade) { throw "Cache identity mismatch $path" }
                foreach ($entry in @($cache.games.PSObject.Properties | Sort-Object { [int]$_.Name })) {
                    $jobs.Add([pscustomobject]@{ sport=$sport; year=$year; grade=$grade; className=$class; code=$code; game=[int]$entry.Name; url=[string]$entry.Value.boxScoreUrl; expectedTeams=@($entry.Value.teams); expectedScores=@($entry.Value.scores) })
                }
            }
        }
    }
    $extraPath = Join-Path $repo "$sport\player-stats-extra-$year.json"
    if (Test-Path -LiteralPath $extraPath) {
        $extra = Read-Json $extraPath
        if ($extra.sport -ne $sport -or $extra.year -ne $year -or !@($extra.games).Count) { throw "Invalid supplemental sources $extraPath" }
        foreach ($entry in $extra.games) {
            if ($entry.grade -notin '7th','8th' -or $entry.className -notin '1A','2A','3A','4A' -or
                $entry.className -in $season.classes -or $entry.game -lt 1 -or $entry.game -gt 8 -or
                @($entry.expectedTeams).Count -ne 2 -or @($entry.expectedScores).Count -ne 2) {
                throw "Invalid supplemental game in $extraPath"
            }
            $code = $entry.grade.Substring(0,1) + '-' + $entry.className
            $jobs.Add([pscustomobject]@{ sport=$sport; year=$year; grade=$entry.grade; className=$entry.className; code=$code; game=[int]$entry.game; url=[string]$entry.url; expectedTeams=@($entry.expectedTeams); expectedScores=@($entry.expectedScores) })
        }
    }
    $keys = @{}
    foreach ($job in $jobs) {
        $key = "$($job.grade)|$($job.className)|$($job.game)"
        if ($keys.ContainsKey($key)) { throw "Duplicate source game $sport $year $key" }
        $keys[$key] = $true
    }
    return $jobs.ToArray()
}
function Fingerprint($job) {
    $bytes = [Text.Encoding]::UTF8.GetBytes((ConvertTo-Json -InputObject $job -Depth 8 -Compress))
    $sha = [Security.Cryptography.SHA256]::Create()
    try { return ([BitConverter]::ToString($sha.ComputeHash($bytes))).Replace('-','') } finally { $sha.Dispose() }
}
function Set-Status([string]$state, [string]$message, $counts) {
    $now = (Get-Date).ToString('o')
    Save-JsonAtomic ([pscustomobject]@{ updatedAt=$now; state=$state; message=$message; requests=$global:IesaGuard.Count; counts=$counts }) $statusPath
    [IO.File]::AppendAllText($logPath, "$now $state $message`r`n", [Text.UTF8Encoding]::new($false))
}
function Update-Index([string]$sport, [int]$year) {
    $root = Join-Path $repo $sport
    $path = Join-Path $root 'player-stats-index.json'
    $years = @()
    if (Test-Path $path) { $years = @((Read-Json $path).years) }
    $years = @($years + $year | Sort-Object -Unique)
    foreach ($y in $years) { if (!(Test-Path (Join-Path $root "player-stats-$y.json"))) { throw "Index refers to missing $sport $y" } }
    Save-JsonAtomic ([pscustomobject]@{ years=$years }) $path
}

if ($SelfTest) {
    $unicodePath = Join-Path ([IO.Path]::GetTempPath()) ("iesa-player-utf8-" + [guid]::NewGuid().ToString('N') + '.json')
    try {
        $unicodeName = 'Ren' + [char]0x00e9
        Save-JsonAtomic ([pscustomobject]@{ name=$unicodeName }) $unicodePath
        if ((Read-Json $unicodePath).name -cne $unicodeName) { throw 'UTF-8 checkpoint round-trip failed' }
    } finally {
        if (Test-Path -LiteralPath $unicodePath) { Remove-Item -LiteralPath $unicodePath }
    }
    $utf8Html = '<meta http-equiv="Content-Type" content="text/html; charset=UTF-8"><td>Reh' + [char]0x2019 + 'Nylah</td>'
    $utf8Bytes = [Text.Encoding]::UTF8.GetBytes($utf8Html)
    $response = [pscustomobject]@{
        Content=[Text.Encoding]::GetEncoding(28591).GetString($utf8Bytes)
        Headers=@{'Content-Type'='text/html'}
        RawContentStream=[IO.MemoryStream]::new($utf8Bytes)
    }
    if ((Read-IesaHtml $response) -cne $utf8Html) { throw 'UTF-8 HTML meta charset decoding failed' }
    $response.Headers['Content-Type'] = 'text/html; charset=iso-8859-1'
    if ((Read-IesaHtml $response) -cne $response.Content) { throw 'HTTP charset was not preserved' }
    $legacyHtml = '<meta charset="utf-8"><td colspan=3 class=''Info''><b>Game Comments:</b>Cole Hern' + [char]0x00e1 + 'ndez</td><td>Scoring</td>'
    $legacyBytes = [Text.Encoding]::GetEncoding(1252).GetBytes($legacyHtml)
    $legacyResponse = [pscustomobject]@{
        Content=[Text.Encoding]::GetEncoding(28591).GetString($legacyBytes)
        Headers=@{'Content-Type'='text/html'}
        RawContentStream=[IO.MemoryStream]::new($legacyBytes)
    }
    $expectedHtml = '<meta charset="utf-8"><td colspan=3 class=''Info''><b>Game Comments:</b></td><td>Scoring</td>'
    if ((Read-IesaHtml $legacyResponse) -cne $expectedHtml) { throw 'Non-scoring commentary encoding test failed' }
    $legacyResponse.RawContentStream = [IO.MemoryStream]::new([Text.Encoding]::GetEncoding(1252).GetBytes('<meta charset="utf-8"><td>Hern' + [char]0x00e1 + 'ndez</td>'))
    $failed = $false
    try { Read-IesaHtml $legacyResponse | Out-Null } catch [Text.DecoderFallbackException] { $failed = $true }
    if (!$failed) { throw 'Invalid UTF-8 outside commentary was not rejected' }
    $job = [pscustomobject]@{ sport='girls'; year=2021; code='7-1A'; game=1; url='fixture'; expectedTeams=@('Alpha','Beta'); expectedScores=@(3,0) }
    $heading = "<td class='TableTitle'>2021 Class 7-1A Girls Basketball - Game 1</td><td class='TableSubtitle'>Alpha vs. Beta</td>"
    if ((Read-Contest $job $heading).status -ne 'missing-table') { throw 'Missing-table test failed' }
    $noFileJob = [pscustomobject]@{ sport='boys'; year=2016; code='8-1A'; game=8; url='https://www.iesa.org/activities/bbk/scoreboards/contestDetails.asp?StateContestID=19968'; expectedTeams=@('Alpha','Beta'); expectedScores=@(53,36) }
    $noFile = "<table class='DataNoFile'><tr><td class='msgFile'>No file to display.</td></tr></table>"
    if ((Read-Contest $noFileJob $noFile).status -ne 'unavailable-page') { throw 'Known unavailable contest page test failed' }
    $noFileJob.url = 'https://www.iesa.org/activities/bbk/scoreboards/contestDetails.asp?StateContestID=19969'
    $failed = $false
    try { Read-Contest $noFileJob $noFile | Out-Null } catch { $failed = $true }
    if (!$failed) { throw 'Unavailable contest exception was not scoped to the source contest' }
    $headers = "<tr><th>Contest</th><th>Tournament</th><th>No</th><th>Player</th><th>2FG</th><th>3FG</th><th>FT-FTA</th><th>Total</th><th>2FG</th><th>3FG</th><th>FT-FTA</th><th>Total</th></tr>"
    $tables = foreach ($name in 'Alpha','Beta') { "<table class='Data'><tr><td class='TableSubtitle'>$name Statistical Leaders</td></tr>$headers<tr><td>1</td><td>Player</td><td>1</td><td>0</td><td>1-2</td><td>3</td><td>9</td><td>9</td><td>9-9</td><td>99</td></tr><tr><td>Team Totals</td><td>1</td><td>0</td><td>1-2</td><td>3</td><td>9</td><td>9</td><td>9-9</td><td>99</td></tr></table>" }
    $result = Read-Contest $job ($heading + ($tables -join ''))
    if ($result.teams[0].players[0].points -ne 3 -or $result.teams[1].issues.Count -ne 1) { throw 'Contest or discrepancy test failed' }
    $singleTable = ($tables -join '') -replace '</table><table class=''Data''>', ''
    if ((Read-Contest $job ($heading + $singleTable)).teams.Count -ne 2) { throw 'Shared-table parsing failed' }
    $legacy = "<table class='Data'><tr><td class='TableSubtitle2' colspan=6>Alpha Scoring Leaders</td><td class='Fill'></td><td class='TableSubtitle2' colspan=6>Beta Scoring Leaders</td></tr><tr><th>No</th><th>Player</th><th>2FG</th><th>3FG</th><th>FT-FTA</th><th>Total</th><td></td><th>No</th><th>Player</th><th>2FG</th><th>3FG</th><th>FT-FTA</th><th>Total</th></tr><tr><td>1</td><td>First</td><td>1</td><td>0</td><td>1-2</td><td>3</td><td></td><td>2</td><td>Second</td><td>0</td><td>1</td><td>0-0</td><td>3</td></tr><tr><td></td><td></td><td></td><td></td><td></td><td>0</td><td></td><td>3</td><td>Third</td><td>0</td><td>0</td><td></td><td>0</td></tr><tr><td colspan=2>Team Totals</td><td>1</td><td>0</td><td>1-2</td><td>3</td><td></td><td colspan=2>Team Totals</td><td>0</td><td>1</td><td>0-0</td><td>3</td></tr></table>"
    $legacyResult = Read-Contest $job ($heading + $legacy)
    if ($legacyResult.status -ne 'available' -or $legacyResult.teams[0].players.Count -ne 1 -or $legacyResult.teams[1].players.Count -ne 2 -or $legacyResult.teams[1].players[0].three -ne 1 -or $legacyResult.teams[0].players[0].fta -ne 2) { throw 'Side-by-side scoring table test failed' }
    $wrappedLeaders = $legacy.Replace('Alpha Scoring Leaders', "Alpha Scoring `n Leaders").Replace('Beta Scoring Leaders', "Beta `n Scoring `n Leaders")
    $wrappedResult = Read-Contest $job ($heading + $wrappedLeaders)
    if ($wrappedResult.status -ne 'available' -or $wrappedResult.teams[0].players[0].points -ne 3 -or $wrappedResult.teams[1].players[0].three -ne 1) { throw 'Wrapped scoring heading test failed' }
    $emptyLegacy = $legacy -replace '(?s)(</th></tr>).*?(<tr><td colspan=2>Team Totals)', '$1$2'
    if ((Read-Contest $job ($heading + $emptyLegacy)).status -ne 'missing-players') { throw 'Empty scoring table test failed' }
    if ((Read-Contest $job ($heading + $legacy.Replace('1-2', '1/2'))).teams[0].players[0].fta -ne 2) { throw 'Slash free-throw notation test failed' }
    $dashResult = Read-Contest $job ($heading + $legacy.Replace('0-0', '-').Replace('<td></td><td></td><td></td><td></td><td></td><td>0</td>', '<td></td><td></td><td></td><td></td><td>-</td><td>0</td>'))
    if ($dashResult.teams[1].players[0].fta -ne 0 -or $dashResult.teams[0].players.Count -ne 1) { throw 'Dash free-throw notation test failed' }
    $unknownAttempts = Read-Contest $job ($heading + $legacy.Replace('1-2', '1'))
    if ($unknownAttempts.teams[0].players[0].ft -ne 1 -or $null -ne $unknownAttempts.teams[0].players[0].fta -or $unknownAttempts.teams[0].issues.Count -ne 1) { throw 'Unknown free-throw attempts test failed' }
    $invalidAttempts = Read-Contest $job ($heading + $legacy.Replace('1-2', '1-0'))
    if ($invalidAttempts.teams[0].players[0].ft -ne 1 -or $null -ne $invalidAttempts.teams[0].players[0].fta -or $invalidAttempts.teams[0].issues.Count -ne 1) { throw 'Inconsistent free-throw attempts test failed' }
    $legacyBadJob = [pscustomobject]@{ sport='boys'; year=2019; code='7-4A'; game=8; url='https://www.iesa.org/activities/bbk/scoreboards/contestDetails.asp?StateContestID=21070'; expectedTeams=@('Alpha','Beta'); expectedScores=@(3,3) }
    $legacyBadHeading = "<td class='TableTitle'>2019 Class 7-4A Boys Basketball - Game 8</td><td class='TableSubtitle'>Alpha vs. Beta</td>"
    $legacyBad = $legacy.Replace('<td>First</td><td>1</td><td>0</td><td>1-2</td>', '<td>Myles Haythorne</td><td>1</td><td>0</td><td>0-Q</td>')
    $legacyBadResult = Read-Contest $legacyBadJob ($legacyBadHeading + $legacyBad)
    if ($legacyBadResult.teams[0].players[0].ft -ne 0 -or $null -ne $legacyBadResult.teams[0].players[0].fta) { throw 'Unreadable legacy free-throw attempts test failed' }
    $legacyBadJob.url = 'https://www.iesa.org/activities/bbk/scoreboards/contestDetails.asp?StateContestID=21071'
    $failed = $false
    try { Read-Contest $legacyBadJob ($legacyBadHeading + $legacyBad) | Out-Null } catch { $failed = $true }
    if (!$failed) { throw 'Unreadable legacy free-throw exception was not scoped to the source contest' }
    if ((Read-Contest $job ($heading.Replace('Game 1</td>', 'Game 1</th>') + $legacy)).status -ne 'available') { throw 'Mismatched title closing tag test failed' }
    $titleJob = [pscustomobject]@{ sport='girls'; year=2005; code='8A'; game=16; url='https://www.iesa.org/activities/gbk/scoreboards/contestDetails.asp?StateContestID=16887'; expectedTeams=@('Alpha','Beta'); expectedScores=@(3,3) }
    $titleHeading = "<td class='TableTitle'>2005 Class 8A Girls Basketball - Game 1</td><td class='TableSubtitle'>Alpha vs. Beta</td>"
    if ((Read-Contest $titleJob $titleHeading).status -ne 'missing-table') { throw 'Known 2005 game-title error test failed' }
    $titleJob.url = 'https://www.iesa.org/activities/gbk/scoreboards/contestDetails.asp?StateContestID=16888'
    $failed = $false
    try { Read-Contest $titleJob $titleHeading | Out-Null } catch { $failed = $true }
    if (!$failed) { throw 'Game-title exception was not scoped to the source contest' }
    $unnamed = $legacy.Replace('<td></td><td></td><td></td><td></td><td></td><td>0</td><td></td><td>3</td>', '<td>12</td><td></td><td></td><td></td><td></td><td>0</td><td></td><td>3</td>')
    $unnamedResult = Read-Contest $job ($heading + $unnamed)
    if ($unnamedResult.teams[0].players.Count -ne 1 -or $unnamedResult.teams[0].issues.Count -ne 1) { throw 'Unscored unnamed player test failed' }
    $failed = $false
    try { Read-Contest $job ($heading + $unnamed.Replace('<td>12</td><td></td><td></td><td></td><td></td><td>0</td>', '<td>12</td><td></td><td>1</td><td></td><td></td><td>2</td>')) | Out-Null } catch { $failed = $true }
    if (!$failed) { throw 'Unidentified scoring player test failed' }
    $failed = $false
    try { Read-Contest $job ($heading + $legacy.Replace('Beta Scoring Leaders','Other Scoring Leaders')) | Out-Null } catch { $failed = $true }
    if (!$failed) { throw 'Scoring table team mismatch test failed' }
    $badFtJob = [pscustomobject]@{ sport='boys'; year=2024; code='7-2A'; game=3; url='https://www.iesa.org/activities/bbk/scoreboards/contestDetails.asp?StateContestID=22518'; expectedTeams=@('Alpha','Beta'); expectedScores=@(3,0) }
    $badFtHeading = "<td class='TableTitle'>2024 Class 7-2A Boys Basketball - Game 3</td><td class='TableSubtitle'>Alpha vs. Beta</td>"
    $badFtTables = ($tables -join '').Replace('<td>Player</td><td>1</td><td>0</td><td>1-2</td>', '<td>Johnny McFarland</td><td>1</td><td>0</td><td>1-f2</td>')
    $badFtResult = Read-Contest $badFtJob ($badFtHeading + $badFtTables)
    if ($badFtResult.teams[0].players[0].ft -ne 1 -or $null -ne $badFtResult.teams[0].players[0].fta) { throw 'Unreadable free-throw attempts test failed' }
    $invalidModern = Read-Contest $job ($heading + (($tables -join '').Replace('1-2', '1-0')))
    if ($invalidModern.teams[0].players[0].ft -ne 1 -or $null -ne $invalidModern.teams[0].players[0].fta) { throw 'Modern inconsistent free-throw attempts test failed' }
    $badFtJob.url = 'https://www.iesa.org/activities/bbk/scoreboards/contestDetails.asp?StateContestID=22519'
    $failed = $false
    try { Read-Contest $badFtJob ($badFtHeading + $badFtTables) | Out-Null } catch { $failed = $true }
    if (!$failed) { throw 'Unreadable free-throw exception was not scoped to the source contest' }
    $failed = $false
    try { Read-Contest $job ($heading.Replace('Alpha vs. Beta','Other vs. Beta')) | Out-Null } catch { $failed = $true }
    if (!$failed) { throw 'Team mismatch test failed' }
    $aliasJob = [pscustomobject]@{ sport='girls'; year=2017; grade='8th'; className='2A'; code='8-2A'; game=2; url='fixture'; expectedTeams=@('Lewistown JHS','Effingham St. Anthony'); expectedScores=@(23,17) }
    $aliasHeading = "<td class='TableTitle'>2017 Class 8-2A Girls Basketball - Game 2</td><td class='TableSubtitle'>Lewistown Central vs. Effingham St. Anthony</td>"
    if ((Read-Contest $aliasJob $aliasHeading).status -ne 'missing-table') { throw 'Lewistown game alias test failed' }
    $aliasTables = ($tables -join '').Replace('Alpha','Lewistown Central').Replace('Beta','Effingham St. Anthony')
    if ((Read-Contest $aliasJob ($aliasHeading + $aliasTables)).teams[0].name -ne 'Lewistown Central') { throw 'Lewistown player table alias test failed' }
    $aliasJob.year = 2018
    if (Same-Team $aliasJob 'Lewistown Central' 'Lewistown JHS') { throw 'Lewistown alias was applied outside its verified tournament' }
    $royalJob = [pscustomobject]@{ sport='boys'; year=2006; grade='8th'; className='A'; code='8A'; game=6; url='https://www.iesa.org/activities/bbk/scoreboards/contestDetails.asp?StateContestID=16957'; expectedTeams=@('Effingham St. Anthony','Royal Prairieview Ogden'); expectedScores=@(3,3) }
    $royalHeading = "<td class='TableTitle'>2006 Class 8A Boys Basketball - Game 6</td><td class='TableSubtitle'>Effingham St. Anthony vs. Royal Prairieview</td>"
    $royalTables = $legacy.Replace('Alpha','Effingham St. Anthony').Replace('Beta','Royal Prairieview')
    if ((Read-Contest $royalJob ($royalHeading + $royalTables)).status -ne 'available') { throw 'Royal Prairieview game alias test failed' }
    $royalJob.url = 'https://www.iesa.org/activities/bbk/scoreboards/contestDetails.asp?StateContestID=16958'
    if (Same-Team $royalJob 'Royal Prairieview' 'Royal Prairieview Ogden') { throw 'Royal Prairieview alias was applied outside its verified contest' }
    $calumetJob = [pscustomobject]@{ sport='boys'; year=2015; grade='8th'; className='3A'; code='8-3A'; game=1; url='fixture'; expectedTeams=@('Farmington Central','Calumet Park Calumet'); expectedScores=@(3,3) }
    $calumetHeading = "<td class='TableTitle'>2015 Class 8-3A Boys Basketball - Game 1</td><td class='TableSubtitle'>Farmington Central vs. Calumet Park</td>"
    $calumetTables = $legacy.Replace('Alpha','Farmington Central').Replace('Beta','Calumet Park')
    if ((Read-Contest $calumetJob ($calumetHeading + $calumetTables)).status -ne 'available') { throw 'Calumet Park game alias test failed' }
    $calumetJob.year = 2016
    if (Same-Team $calumetJob 'Calumet Park' 'Calumet Park Calumet') { throw 'Calumet Park alias was applied outside its verified tournament' }
    $fordJob = [pscustomobject]@{ sport='boys'; year=2007; grade='8th'; className='2A'; code='8-2A'; game=1; url='https://www.iesa.org/activities/bbk/scoreboards/contestDetails.asp?StateContestID=17244'; expectedTeams=@('Ford Heights Cottage Grove UGC','Springfield Christ the King'); expectedScores=@(3,3) }
    $fordHeading = "<td class='TableTitle'>2007 Class 8-2A Boys Basketball - Game 1</td><td class='TableSubtitle'>Ford Heights Beck vs. Springfield Christ the King</td>"
    $fordTables = $legacy.Replace('Alpha','Ford Heights Beck').Replace('Beta','Springfield Christ the King')
    if ((Read-Contest $fordJob ($fordHeading + $fordTables)).status -ne 'available') { throw 'Ford Heights game alias test failed' }
    $fordJob.url = 'https://www.iesa.org/activities/bbk/scoreboards/contestDetails.asp?StateContestID=17245'
    if (Same-Team $fordJob 'Ford Heights Beck' 'Ford Heights Cottage Grove UGC') { throw 'Ford Heights alias was applied outside its verified contest' }
    foreach ($year in 2023,2024) {
        $catalog = Read-Json (Join-Path $repo 'girls\seasons.json')
        $season = @($catalog | Where-Object { $_.year -eq $year })[0]
        $sourceJob = @(Get-Jobs 'girls' $season | Where-Object { $_.grade -eq '7th' -and $_.className -eq $season.className -and $_.game -eq 1 })[0]
        $fixture = Join-Path $PSScriptRoot "player-stats-source-cache\girls-$year-7th-$($season.className)-1.html"
        if (!(Test-Path $fixture)) { throw "Missing verification source $fixture" }
        $parsed = Read-Contest $sourceJob (Get-Content -Raw -Encoding UTF8 -LiteralPath $fixture)
        if ($parsed.status -ne 'available' -or $parsed.teams.Count -ne 2) { throw "Official $year source failed" }
        if ($year -eq 2024) {
            $published = Read-Json (Join-Path $PSScriptRoot 'player-stats-2024.json')
            $expected = @($published.games | Where-Object { $_.grade -eq '7th' -and $_.className -eq $season.className -and $_.game -eq 1 })[0]
            if ((ConvertTo-Json -InputObject $parsed.teams -Depth 10 -Compress) -ne (ConvertTo-Json -InputObject $expected.teams -Depth 10 -Compress)) { throw '2024 fixture differs from preserved published data' }
        }
        Write-Output "Official $year fixture: two validated player sections."
    }
    foreach ($sport in 'girls','boys') {
        $seasons = Read-Json (Join-Path $repo "$sport\seasons.json")
        foreach ($season in $seasons | Where-Object { $_.year -ge $(if ($sport -eq 'girls') {2005} else {2006}) -and $_.year -le 2026 }) {
            $jobs = @(Get-Jobs $sport $season)
            if (!$jobs.Count -or @($jobs | Where-Object { $_.expectedTeams.Count -ne 2 }).Count) { throw "Invalid source games $sport $($season.year)" }
        }
    }
    Write-Output 'Offline parsing, discrepancy, identity and source-layout checks passed.'
    return
}

$lock = $null
$counts = [ordered]@{ available=0; missingLink=0; unavailablePage=0; missingTable=0; missingPlayers=0 }
try {
    $lock = [IO.File]::Open((Join-Path $PSScriptRoot 'player-stats-ingestion.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
    foreach ($sport in 'girls','boys') {
        $root = Join-Path $repo $sport
        $index = Join-Path $root 'player-stats-index.json'
        if (!(Test-Path $index)) {
            $initial = if ($sport -eq 'girls') { @(2024,2025) } else { @() }
            foreach ($year in $initial) { if (!(Test-Path (Join-Path $root "player-stats-$year.json"))) { throw "Missing initial $sport $year dataset" } }
            Save-JsonAtomic ([pscustomobject]@{ years=@($initial) }) $index
        }
    }
    Set-Status 'running' 'Starting or resuming girls, then boys.' $counts
    foreach ($sport in 'girls','boys') {
        $root = Join-Path $repo $sport
        $seasons = Read-Json (Join-Path $root 'seasons.json')
        foreach ($season in @($seasons | Where-Object { ($_.archived -or ($sport -eq 'girls' -and $_.year -eq 2026)) -and $_.year -ge $(if ($sport -eq 'girls') {2005} else {2006}) -and $_.year -le 2026 } | Sort-Object year -Descending)) {
            $year = [int]$season.year
            $outputPath = Join-Path $root "player-stats-$year.json"
            $jobs = @(Get-Jobs $sport $season)
            if (!$jobs.Count) { throw "No source games for $sport $year" }
            $progressPath = Join-Path $root "player-stats-progress-$year.json"
            $partialOutput = $false
            if (Test-Path $outputPath) {
                $saved = Read-Json $outputPath
                if ($saved.year -ne $year -or $saved.sport -ne $sport) { throw "Existing season identity mismatch: $outputPath" }
                $partialOutput = $saved.complete -eq $false
                if (!$partialOutput -and !($sport -eq 'girls' -and $year -in 2024,2025)) {
                    if (!(Test-Path $progressPath)) { throw "Existing season has no completion checkpoint: $outputPath" }
                    $checkpoint = Read-Json $progressPath
                    if ($saved.year -ne $year -or $saved.sport -ne $sport -or @($saved.games).Count -gt $jobs.Count -or @($checkpoint.records).Count -gt $jobs.Count) { throw "Existing season does not match checkpoint: $outputPath" }
                    $jobKeys = @{}
                    foreach ($job in $jobs) { $jobKeys["$($job.grade)|$($job.className)|$($job.game)"] = $true }
                    $savedByKey = @{}
                    foreach ($game in $saved.games) {
                        $key = "$($game.grade)|$($game.className)|$($game.game)"
                        if (!$jobKeys.ContainsKey($key) -or $savedByKey.ContainsKey($key)) { throw "Invalid game in $outputPath`: $key" }
                        $savedByKey[$key] = $game
                    }
                    foreach ($job in $jobs) {
                        $key = "$($job.grade)|$($job.className)|$($job.game)"
                        if ($job.className -in $season.classes -and !$savedByKey.ContainsKey($key)) { throw "Missing archived game in $outputPath`: $key" }
                    }
                    $needsRepair = @($saved.games).Count -ne $jobs.Count
                    $checkpointKeys = @{}
                    foreach ($record in $checkpoint.records) {
                        if (!$jobKeys.ContainsKey($record.key) -or $checkpointKeys.ContainsKey($record.key)) { throw "Invalid checkpoint game in $progressPath`: $($record.key)" }
                        $checkpointKeys[$record.key] = $true
                        if (!$savedByKey.ContainsKey($record.key)) { $needsRepair = $true; continue }
                        $old = $savedByKey[$record.key]
                        if ($old.status -eq 'missing-table' -and $record.parserVersion -ne 4) { $needsRepair = $true }
                        if ((ConvertTo-Json -InputObject $old -Depth 20 -Compress) -ne (ConvertTo-Json -InputObject $record.game -Depth 20 -Compress)) {
                            if ($old.status -ne 'missing-table' -or $record.parserVersion -ne 4) { throw "Existing season does not match checkpoint: $outputPath" }
                            $needsRepair = $true
                        }
                    }
                    foreach ($key in $savedByKey.Keys) { if (!$checkpointKeys.ContainsKey($key)) { throw "Missing checkpoint in $progressPath`: $key" } }
                    if ($needsRepair) { $repairing = $true } else { $repairing = $false }
                } else {
                    $repairing = $false
                }
                if (!$partialOutput -and !$repairing) {
                    Update-Index $sport $year
                    continue
                }
            }
            $done = @{}
            if (Test-Path $progressPath) {
                $progress = Read-Json $progressPath
                if ($progress.sport -ne $sport -or $progress.year -ne $year) { throw "Progress identity mismatch: $progressPath" }
                foreach ($item in $progress.records) { if ($done.ContainsKey($item.key)) { throw "Duplicate progress key $($item.key)" }; $done[$item.key] = $item }
            }
            $records = [Collections.Generic.List[object]]::new()
            foreach ($job in $jobs) {
                $key = "$($job.grade)|$($job.className)|$($job.game)"
                $hash = Fingerprint $job
                if ($done.ContainsKey($key)) {
                    if ($done[$key].fingerprint -eq $hash) {
                        if ($done[$key].game.status -ne 'missing-table' -or $done[$key].parserVersion -eq 4) {
                            $records.Add($done[$key]); continue
                        }
                    } elseif ($done[$key].game.status -ne 'missing-link' -or ($season.archived -and !$partialOutput)) { throw "Source changed for $sport $year $key; review $progressPath" }
                }
                if ($job.url -and ($job.expectedTeams.Count -ne 2 -or !$job.expectedTeams[0] -or !$job.expectedTeams[1])) { throw "Invalid bracket teams for $sport $year $key" }
                $result = $null
                if (!$job.url) { $result = [pscustomobject]@{status='missing-link'; teams=@()} }
                else {
                    $activity = if ($sport -eq 'girls') {'gbk'} else {'bbk'}
                    if ($job.url -notmatch "^https://www\.iesa\.org/activities/$activity/scoreboards/contestDetails\.asp\?") { throw "Invalid cached URL $($job.url)" }
                    $uri = [Uri]$job.url
                    $query = [System.Web.HttpUtility]::ParseQueryString($uri.Query)
                    if ($query['Year'] -ne "$year" -or $query['Class'] -ne $job.code -or !$query['StateContestID'] -or !$query['StateID'] -or !$query['Position']) { throw "URL identity mismatch $($job.url)" }
                    if ($global:IesaGuard.Count -ge $IesaRequestLimit) { throw "Request limit reached; restart to resume." }
                    # Check both sport pause files, including one set after this process started.
                    $script:IesaPausePath = Join-Path $repo 'boys\2026\iesa-pause.json'
                    $paused = Get-IesaPause
                    $script:IesaPausePath = Join-Path $repo 'girls\2026\iesa-pause.json'
                    if ($paused) { throw $paused }
                    Set-Status 'running' "$sport $year $key" $counts
                    try { $html = Read-IesaHtml (Invoke-IesaPage $job.url) }
                    catch {
                        if ($_.Exception.Response -and [int]$_.Exception.Response.StatusCode -eq 404) { $html = $null; $result = [pscustomobject]@{status='unavailable-page'; teams=@()} }
                        else { throw }
                    }
                    if ($null -ne $html) { $result = Read-Contest $job $html }
                }
                switch ($result.status) {
                    'available' { $counts.available++ }
                    'missing-link' { $counts.missingLink++ }
                    'unavailable-page' { $counts.unavailablePage++ }
                    'missing-table' { $counts.missingTable++ }
                    'missing-players' { $counts.missingPlayers++ }
                    default { throw "Unexpected result status $($result.status)" }
                }
                $game = [pscustomobject]@{ grade=$job.grade; className=$job.className; game=$job.game; url=$job.url; status=$result.status; expectedTeams=$job.expectedTeams; expectedScores=$job.expectedScores; teams=$result.teams }
                $records.Add([pscustomobject]@{ key=$key; fingerprint=$hash; parserVersion=4; game=$game })
                $processed = @{}
                foreach ($record in $records) { $processed[$record.key] = $true }
                $remaining = @($done.Values | Where-Object { !$processed.ContainsKey($_.key) })
                Save-JsonAtomic ([pscustomobject]@{ sport=$sport; year=$year; records=@($records.ToArray()) + $remaining }) $progressPath
                Set-Status 'running' "$sport $year $key $($result.status)" $counts
            }
            if ($records.Count -ne $jobs.Count -or $done.Count -gt $jobs.Count) { throw "Progress count mismatch $sport $year" }
            $games = @($records | ForEach-Object { $_.game })
            if (!$season.archived) {
                Save-JsonAtomic ([pscustomobject]@{ year=$year; sport=$sport; scope='IESA state finals'; complete=$false; games=$games }) $outputPath
                Update-Index $sport $year
                Set-Status 'running' "Published partial $sport $year ($($games.Count) source games)." $counts
                continue
            }
            Save-JsonAtomic ([pscustomobject]@{ year=$year; sport=$sport; scope='IESA state finals'; games=$games }) $outputPath
            Update-Index $sport $year
            Set-Status 'running' "Published $sport $year ($($games.Count) games)." $counts
        }
    }
    Set-Status 'complete' 'All eligible archived seasons processed.' $counts
} catch {
    if ($lock) { Set-Status 'stopped' $_.Exception.Message $counts }
    Write-Error $_
    exit 1
} finally { if ($lock) { $lock.Dispose() } }
