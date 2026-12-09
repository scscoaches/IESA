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
function Text([string]$html) {
    return ([Net.WebUtility]::HtmlDecode(($html -replace '(?s)<[^>]*>', '')) -replace '\s+', ' ').Trim()
}
function TeamKey([string]$name) {
    return (($name -replace '(?i)\s*\(co-?op\)', '').ToLowerInvariant() -replace '[^a-z0-9]', '')
}
function Number([string]$value) {
    if (!$value) { return 0 }
    if ($value -notmatch '^\d+$') { throw "Invalid number '$value'" }
    return [int]$value
}
function Read-Contest($job, [string]$html) {
    $title = [regex]::Match($html, "(?is)<td\s+class=['""]TableTitle['""][^>]*>(.*?)</td>")
    $expectedTitle = "$($job.year) Class $($job.code) $($job.sport.Substring(0,1).ToUpperInvariant() + $job.sport.Substring(1)) Basketball - Game $($job.game)"
    if (!$title.Success -or (Text $title.Groups[1].Value) -ne $expectedTitle) { throw "Unexpected game identity for $($job.url)" }
    $matchup = [regex]::Match($html, "(?is)<td\s+class=['""]TableSubtitle['""][^>]*>(.*?)</td>")
    if (!$matchup.Success -or (Text $matchup.Groups[1].Value) -notmatch '^(.*?)\s+vs\.\s+(.*?)$') { throw "Missing matchup for $($job.url)" }
    $opponents = @($Matches[1], $Matches[2])
    foreach ($i in 0,1) {
        if ((TeamKey $opponents[$i]) -ne (TeamKey $job.expectedTeams[$i])) { throw "Team mismatch for $($job.url): $($opponents[$i]) vs $($job.expectedTeams[$i])" }
    }
    $tables = @([regex]::Matches($html, "(?is)<table\s+class=['""]Data['""][^>]*>\s*<tr>\s*<td\s+class=['""]TableSubtitle['""][^>]*>[^<]*Statistical Leaders</td>.*?</table>"))
    if ($tables.Count -eq 0) { return [pscustomobject]@{ status = 'missing-table'; teams = @() } }
    $sections = @([regex]::Matches((($tables | ForEach-Object { $_.Value }) -join ''), "(?is)<tr\b[^>]*>\s*<td\s+class=['""]TableSubtitle['""][^>]*>([^<]*?)\s+Statistical Leaders</td>\s*</tr>(.*?)(?=<tr\b[^>]*>\s*<td\s+class=['""]TableSubtitle['""]|</table>)"))
    if ($sections.Count -ne 2) { throw "Expected two player sections for $($job.url), found $($sections.Count)" }
    $teams = [Collections.Generic.List[object]]::new()
    foreach ($i in 0,1) {
        $table = $sections[$i].Groups[2].Value
        $name = Text $sections[$i].Groups[1].Value
        if ((TeamKey $name) -ne (TeamKey $job.expectedTeams[$i])) { throw "Player table team mismatch for $($job.url)" }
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
                if ($cells[4]) {
                    if ($cells[4] -notmatch '^(\d+)\s*-\s*(\d+)$') { throw "Invalid free throws for $($job.url)" }
                    $ft = [int]$Matches[1]; $fta = [int]$Matches[2]
                    if ($ft -gt $fta) { throw "Invalid free throw attempts for $($job.url)" }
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
                $raw = Get-Content -Raw -LiteralPath (Join-Path $folder "$grade\data.js")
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
                $cache = Get-Content -Raw -LiteralPath $path | ConvertFrom-Json
                if ($cache.year -ne $year -or $cache.grade -ne $grade) { throw "Cache identity mismatch $path" }
                foreach ($entry in @($cache.games.PSObject.Properties | Sort-Object { [int]$_.Name })) {
                    $jobs.Add([pscustomobject]@{ sport=$sport; year=$year; grade=$grade; className=$class; code=$code; game=[int]$entry.Name; url=[string]$entry.Value.boxScoreUrl; expectedTeams=@($entry.Value.teams); expectedScores=@($entry.Value.scores) })
                }
            }
        }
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
    if (Test-Path $path) { $years = @((Get-Content -Raw $path | ConvertFrom-Json).years) }
    $years = @($years + $year | Sort-Object -Unique)
    foreach ($y in $years) { if (!(Test-Path (Join-Path $root "player-stats-$y.json"))) { throw "Index refers to missing $sport $y" } }
    Save-JsonAtomic ([pscustomobject]@{ years=$years }) $path
}

if ($SelfTest) {
    $job = [pscustomobject]@{ sport='girls'; year=2021; code='7-1A'; game=1; url='fixture'; expectedTeams=@('Alpha','Beta'); expectedScores=@(3,0) }
    $heading = "<td class='TableTitle'>2021 Class 7-1A Girls Basketball - Game 1</td><td class='TableSubtitle'>Alpha vs. Beta</td>"
    if ((Read-Contest $job $heading).status -ne 'missing-table') { throw 'Missing-table test failed' }
    $headers = "<tr><th>Contest</th><th>Tournament</th><th>No</th><th>Player</th><th>2FG</th><th>3FG</th><th>FT-FTA</th><th>Total</th><th>2FG</th><th>3FG</th><th>FT-FTA</th><th>Total</th></tr>"
    $tables = foreach ($name in 'Alpha','Beta') { "<table class='Data'><tr><td class='TableSubtitle'>$name Statistical Leaders</td></tr>$headers<tr><td>1</td><td>Player</td><td>1</td><td>0</td><td>1-2</td><td>3</td><td>9</td><td>9</td><td>9-9</td><td>99</td></tr><tr><td>Team Totals</td><td>1</td><td>0</td><td>1-2</td><td>3</td><td>9</td><td>9</td><td>9-9</td><td>99</td></tr></table>" }
    $result = Read-Contest $job ($heading + ($tables -join ''))
    if ($result.teams[0].players[0].points -ne 3 -or $result.teams[1].issues.Count -ne 1) { throw 'Contest or discrepancy test failed' }
    $singleTable = ($tables -join '') -replace '</table><table class=''Data''>', ''
    if ((Read-Contest $job ($heading + $singleTable)).teams.Count -ne 2) { throw 'Shared-table parsing failed' }
    $failed = $false
    try { Read-Contest $job ($heading.Replace('Alpha vs. Beta','Other vs. Beta')) | Out-Null } catch { $failed = $true }
    if (!$failed) { throw 'Team mismatch test failed' }
    foreach ($year in 2023,2024) {
        $catalog = Get-Content -Raw (Join-Path $repo 'girls\seasons.json') | ConvertFrom-Json
        $season = @($catalog | Where-Object { $_.year -eq $year })[0]
        $sourceJob = @(Get-Jobs 'girls' $season | Where-Object { $_.grade -eq '7th' -and $_.className -eq $season.className -and $_.game -eq 1 })[0]
        $fixture = Join-Path $PSScriptRoot "player-stats-source-cache\girls-$year-7th-$($season.className)-1.html"
        if (!(Test-Path $fixture)) { throw "Missing verification source $fixture" }
        $parsed = Read-Contest $sourceJob (Get-Content -Raw -LiteralPath $fixture)
        if ($parsed.status -ne 'available' -or $parsed.teams.Count -ne 2) { throw "Official $year source failed" }
        if ($year -eq 2024) {
            $published = Get-Content -Raw (Join-Path $PSScriptRoot 'player-stats-2024.json') | ConvertFrom-Json
            $expected = @($published.games | Where-Object { $_.grade -eq '7th' -and $_.className -eq $season.className -and $_.game -eq 1 })[0]
            if ((ConvertTo-Json -InputObject $parsed.teams -Depth 10 -Compress) -ne (ConvertTo-Json -InputObject $expected.teams -Depth 10 -Compress)) { throw '2024 fixture differs from preserved published data' }
        }
        Write-Output "Official $year fixture: two validated player sections."
    }
    foreach ($sport in 'girls','boys') {
        $seasons = Get-Content -Raw (Join-Path $repo "$sport\seasons.json") | ConvertFrom-Json
        foreach ($season in $seasons | Where-Object { $_.year -ge $(if ($sport -eq 'girls') {2005} else {2006}) -and $_.year -le 2026 }) {
            $jobs = @(Get-Jobs $sport $season)
            if (!$jobs.Count -or @($jobs | Where-Object { $_.expectedTeams.Count -ne 2 }).Count) { throw "Invalid source games $sport $($season.year)" }
        }
    }
    Write-Output 'Offline parsing, discrepancy, identity and source-layout checks passed.'
    return
}

$lock = $null
$counts = [ordered]@{ available=0; missingLink=0; unavailablePage=0; missingTable=0 }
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
        $seasons = Get-Content -Raw (Join-Path $root 'seasons.json') | ConvertFrom-Json
        foreach ($season in @($seasons | Where-Object { ($_.archived -or ($sport -eq 'girls' -and $_.year -eq 2026)) -and $_.year -ge $(if ($sport -eq 'girls') {2005} else {2006}) -and $_.year -le 2026 } | Sort-Object year -Descending)) {
            $year = [int]$season.year
            $outputPath = Join-Path $root "player-stats-$year.json"
            $jobs = @(Get-Jobs $sport $season)
            if (!$jobs.Count) { throw "No source games for $sport $year" }
            $progressPath = Join-Path $root "player-stats-progress-$year.json"
            if (Test-Path $outputPath) {
                if (!($sport -eq 'girls' -and $year -in 2024,2025)) {
                    if (!(Test-Path $progressPath)) { throw "Existing season has no completion checkpoint: $outputPath" }
                    $saved = Get-Content -Raw $outputPath | ConvertFrom-Json
                    $checkpoint = Get-Content -Raw $progressPath | ConvertFrom-Json
                    $savedGames = ConvertTo-Json -InputObject @($saved.games) -Depth 20 -Compress
                    $checkpointGames = ConvertTo-Json -InputObject @($checkpoint.records | ForEach-Object { $_.game }) -Depth 20 -Compress
                    if ($saved.year -ne $year -or $saved.sport -ne $sport -or @($saved.games).Count -ne $jobs.Count -or $savedGames -ne $checkpointGames) { throw "Existing season does not match checkpoint: $outputPath" }
                }
                Update-Index $sport $year
                continue
            }
            $done = @{}
            if (Test-Path $progressPath) {
                $progress = Get-Content -Raw $progressPath | ConvertFrom-Json
                if ($progress.sport -ne $sport -or $progress.year -ne $year) { throw "Progress identity mismatch: $progressPath" }
                foreach ($item in $progress.records) { if ($done.ContainsKey($item.key)) { throw "Duplicate progress key $($item.key)" }; $done[$item.key] = $item }
            }
            $records = [Collections.Generic.List[object]]::new()
            foreach ($job in $jobs) {
                $key = "$($job.grade)|$($job.className)|$($job.game)"
                $hash = Fingerprint $job
                if ($done.ContainsKey($key)) {
                    if ($done[$key].fingerprint -eq $hash) {
                        if ($done[$key].game.status -eq 'missing-table' -and $done[$key].parserVersion -ne 2) { throw "Unverified legacy missing-table record for $sport $year $key; review $progressPath" }
                        $records.Add($done[$key]); continue
                    }
                    if ($season.archived -or $done[$key].game.status -ne 'missing-link') { throw "Source changed for $sport $year $key; review $progressPath" }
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
                    try { $html = (Invoke-IesaPage $job.url).Content }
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
                    default { throw "Unexpected result status $($result.status)" }
                }
                $game = [pscustomobject]@{ grade=$job.grade; className=$job.className; game=$job.game; url=$job.url; status=$result.status; expectedTeams=$job.expectedTeams; expectedScores=$job.expectedScores; teams=$result.teams }
                $records.Add([pscustomobject]@{ key=$key; fingerprint=$hash; parserVersion=2; game=$game })
                Save-JsonAtomic ([pscustomobject]@{ sport=$sport; year=$year; records=@($records.ToArray()) }) $progressPath
                Set-Status 'running' "$sport $year $key $($result.status)" $counts
            }
            if ($records.Count -ne $jobs.Count -or $done.Count -gt $jobs.Count) { throw "Progress count mismatch $sport $year" }
            $games = @($records | ForEach-Object { $_.game })
            if (!$season.archived) {
                Set-Status 'running' "Checkpointed active $sport $year ($($games.Count) source games); not published as a complete season." $counts
                continue
            }
            Save-JsonAtomic ([pscustomobject]@{ year=$year; sport=$sport; scope='IESA state finals'; games=$games }) $outputPath -NoReplace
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
