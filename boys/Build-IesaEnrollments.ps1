#requires -Version 5.1
param(
    [string]$SchoolYear,
    [switch]$Details,
    [switch]$Participation,
    [switch]$Force,
    [string]$SiteRoot,
    [int]$TournamentYear
)

$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "2026\IesaRequest.ps1")

function Get-PlainText([string]$value) {
    [Net.WebUtility]::HtmlDecode(([regex]::Replace($value, "<[^>]+>", "") -replace "\s+", " ").Trim())
}

$now = [TimeZoneInfo]::ConvertTimeBySystemTimeZoneId([DateTime]::UtcNow, "Central Standard Time")
if (!$SchoolYear) {
    $startYear = if ($now.Month -ge 7) { $now.Year } else { $now.Year - 1 }
    $SchoolYear = "$startYear-$($startYear + 1)"
}
if ($SchoolYear -notmatch '^\d{4}-\d{4}$') { throw "SchoolYear must look like 2026-2027." }

$html = (Invoke-IesaPage "https://www.iesa.org/activities/members.asp").Content
$schools = @()
$pattern = "(?is)<a href='memberdetail\.asp\?SchoolID=(\d+)'[^>]*>(.*?)</a>.*?<td class='ListData'>(.*?)</td>\s*<td class='ListData-R'>\s*(\d+)\s*</td>"
foreach ($match in [regex]::Matches($html, $pattern)) {
    $enrollment = [int]$match.Groups[4].Value
    $schools += [pscustomobject]@{
        schoolId = [int]$match.Groups[1].Value
        name = Get-PlainText $match.Groups[2].Value
        school = Get-PlainText $match.Groups[3].Value
        enrollment = $enrollment
        conference = $null
        nickname = $null
        colors = $null
        county = $null
        website = $null
        detailCapturedAt = $null
        detailVersion = 0
        coach7th = $null
        coach8th = $null
        participationCapturedAt = $null
        sourceUrl = "https://www.iesa.org/activities/memberDetail.asp?SchoolID=$($match.Groups[1].Value)"
    }
}
if ($schools.Count -lt 500) { throw "Only $($schools.Count) member schools were parsed; the source layout may have changed." }

$repo = Split-Path -Parent $PSScriptRoot
$path = Join-Path $repo "school-enrollments.json"
$data = if (Test-Path -LiteralPath $path) {
    Get-Content -Raw -LiteralPath $path | ConvertFrom-Json
} else {
    [pscustomobject]@{ years = [pscustomobject]@{} }
}
if (!$data.PSObject.Properties["years"]) { $data | Add-Member -NotePropertyName years -NotePropertyValue ([pscustomobject]@{}) }
if (Test-Path -LiteralPath $path) {
    $existing = $data.years.PSObject.Properties[$SchoolYear]
    if ($existing) {
        $existingById = @{}
        foreach ($school in $existing.Value.schools) { $existingById[[string]$school.schoolId] = $school }
        foreach ($school in $schools) {
            if (!$existingById.ContainsKey([string]$school.schoolId)) { continue }
            foreach ($field in "conference", "nickname", "colors", "county", "website", "detailCapturedAt", "detailVersion",
                "coach7th", "coach8th", "participationCapturedAt") {
                if ($existingById[[string]$school.schoolId].PSObject.Properties[$field]) {
                    $school.$field = $existingById[[string]$school.schoolId].$field
                }
            }
        }
    }
}
$snapshot = [pscustomobject]@{
    capturedAt = $now.ToString("yyyy-MM-dd HH:mm")
    sourceUrl = "https://www.iesa.org/activities/members.asp"
    schools = @($schools | Sort-Object name)
}
if ($data.years.PSObject.Properties[$SchoolYear]) {
    $data.years.$SchoolYear = $snapshot
} else {
    $data.years | Add-Member -NotePropertyName $SchoolYear -NotePropertyValue $snapshot
}
$schoolById = @{}
foreach ($school in $schools) { $schoolById[[string]$school.schoolId] = $school }

if ($Details -or $Participation) {
    $currentIds = @{}
    $sportRoots = if ($SiteRoot) { @($SiteRoot) } else { @((Join-Path $repo "girls"), (Join-Path $repo "boys")) }
    foreach ($sportRoot in $sportRoots) {
        $seasons = Get-Content -Raw -LiteralPath (Join-Path $sportRoot "seasons.json") | ConvertFrom-Json
        $season = if ($TournamentYear) {
            $seasons | Where-Object year -EQ $TournamentYear | Select-Object -First 1
        } else {
            $seasons | Sort-Object year -Descending | Select-Object -First 1
        }
        if (!$season) { throw "Tournament year $TournamentYear is missing from $sportRoot\seasons.json." }
        foreach ($class in $season.classes) {
            $folder = if ($class -eq $season.className) {
                Join-Path $sportRoot ([string]$season.year)
            } else {
                Join-Path (Join-Path $sportRoot ([string]$season.year)) $class
            }
            foreach ($grade in "7th", "8th") {
                $scoresPath = Join-Path $folder "scores-$grade.json"
                if (!(Test-Path -LiteralPath $scoresPath)) { continue }
                $scores = Get-Content -Raw -LiteralPath $scoresPath | ConvertFrom-Json
                foreach ($team in $scores.teams.PSObject.Properties) {
                    $idMatch = [regex]::Match([string]$team.Value.sourceUrl, "[?&]SchoolID=(\d+)")
                    if ($idMatch.Success) { $currentIds[$idMatch.Groups[1].Value] = $true }
                }
            }
        }
    }
}

if ($Details) {
    $targets = @($currentIds.Keys | Where-Object {
        $schoolById.ContainsKey($_) -and ($Force -or [int]$schoolById[$_].detailVersion -lt 2)
    } | Sort-Object)
    $completed = 0
    foreach ($id in $targets) {
        $detail = (Invoke-IesaPage "https://www.iesa.org/activities/memberDetail.asp?SchoolID=$id").Content
        $school = $schoolById[$id]
        foreach ($field in @(
            @{ name = "conference"; label = "Conference" },
            @{ name = "nickname"; label = "Nickname" },
            @{ name = "colors"; label = "Colors" },
            @{ name = "county"; label = "County" }
        )) {
            $match = [regex]::Match($detail, "(?is)<td class='Label'>\s*$($field.label)\s*</td>\s*<td class='ListData'>(.*?)</td>")
            if ($match.Success) { $school.($field.name) = Get-PlainText $match.Groups[1].Value }
        }
        $websiteMatch = [regex]::Match($detail, "(?is)<td class='Label'>\s*Website\s*</td>\s*<td class='ListData'>\s*<a[^>]+href=['""]([^'""]+)['""]")
        $school.website = if ($websiteMatch.Success) {
            $uri = [Net.WebUtility]::HtmlDecode($websiteMatch.Groups[1].Value).Trim()
            if ($uri -notmatch '^https?://') { "http://$uri" } else { $uri }
        } else { $null }
        $school.detailCapturedAt = $now.ToString("yyyy-MM-dd HH:mm")
        $school.detailVersion = 2
        $completed++
        if ($completed % 10 -eq 0) {
            $snapshot.schools = @($schools | Sort-Object name)
            if ($data.years.PSObject.Properties[$SchoolYear]) {
                $data.years.$SchoolYear = $snapshot
            } else {
                $data.years | Add-Member -NotePropertyName $SchoolYear -NotePropertyValue $snapshot
            }
            $data | ConvertTo-Json -Depth 6 | Set-Content -Encoding UTF8 -LiteralPath "$path.tmp"
            Move-Item -LiteralPath "$path.tmp" -Destination $path -Force
            Write-Output "Enrollment details checkpoint: $completed of $($targets.Count)."
        }
    }
    $snapshot.schools = @($schools | Sort-Object name)
}

if ($Participation) {
    $targets = @($currentIds.Keys | Where-Object {
        $schoolById.ContainsKey($_) -and ($Force -or !$schoolById[$_].participationCapturedAt)
    } | Sort-Object)
    $completed = 0
    foreach ($id in $targets) {
        $page = (Invoke-IesaPage "https://www.iesa.org/activities/memberParticipation.asp?SchoolID=$id&SchoolYear=$SchoolYear").Content
        $school = $schoolById[$id]
        foreach ($grade in 7, 8) {
            $match = [regex]::Match($page, "(?is)<td class='Label'>\s*${grade}th Grade Girls Basketball\s*</td>\s*<td class='ListData'>(.*?)</td>")
            $school."coach${grade}th" = if ($match.Success) { Get-PlainText $match.Groups[1].Value } else { $null }
        }
        $school.participationCapturedAt = $now.ToString("yyyy-MM-dd HH:mm")
        $completed++
        if ($completed % 10 -eq 0) {
            $snapshot.schools = @($schools | Sort-Object name)
            $data.years.$SchoolYear = $snapshot
            $data | ConvertTo-Json -Depth 6 | Set-Content -Encoding UTF8 -LiteralPath "$path.tmp"
            Move-Item -LiteralPath "$path.tmp" -Destination $path -Force
            Write-Output "Participation coach checkpoint: $completed of $($targets.Count)."
        }
    }
    $snapshot.schools = @($schools | Sort-Object name)
}
$data | Add-Member -Force -NotePropertyName updatedAt -NotePropertyValue $snapshot.capturedAt
$temp = "$path.tmp"
$data | ConvertTo-Json -Depth 6 | Set-Content -Encoding UTF8 -LiteralPath $temp
Move-Item -LiteralPath $temp -Destination $path -Force
Write-Output "Saved $($schools.Count) IESA school records for $SchoolYear."
