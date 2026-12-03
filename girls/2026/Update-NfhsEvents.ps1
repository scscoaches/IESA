param(
    [string]$SitePath = $PSScriptRoot,
    [datetime]$SeasonStart = [datetime]::new(2026, 8, 1),
    # Lower-case team names (no "(Co-op)") whose postseason is over: their pages are not
    # requested again and their last capture is kept.
    [string[]]$FinishedTeams = @()
)

# Collects each linked school's NFHS Network middle-school basketball game pages (for
# this site's sport) so the team dialog can put a watch link beside a score. NFHS
# blocks cross-site browser requests, so the pages are read here and published as
# nfhs-events.json.
$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "IesaSport.ps1")
$gender = $IesaSport.nfhsGender
$bannerSport = (Get-Culture).TextInfo.ToTitleCase($gender) + ' Basketball'
$outputPath = Join-Path $SitePath "nfhs-events.json"
# team-links.js is shared code beside this script; $SitePath is the season folder.
$links = Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot "team-links.js")
$slugs = @([regex]::Matches($links, '"https://www\.nfhsnetwork\.com/schools/([^/"]+)') |
    ForEach-Object { $_.Groups[1].Value } | Sort-Object -Unique)

# A slug is finished only when every team linked to it is.
$teamsBySlug = @{}
foreach ($entry in [regex]::Matches($links, '"([^"]+)":\s*\{([^}]*)\}')) {
    $teamKey = (($entry.Groups[1].Value -replace '(?i)\s+\(Co-?op\)$', '') -replace '\s+', ' ').Trim().ToLowerInvariant()
    foreach ($found in [regex]::Matches($entry.Groups[2].Value, 'nfhsnetwork\.com/schools/([^/"]+)')) {
        if (!$teamsBySlug.ContainsKey($found.Groups[1].Value)) { $teamsBySlug[$found.Groups[1].Value] = @() }
        $teamsBySlug[$found.Groups[1].Value] += $teamKey
    }
}

$previous = @{}
if (Test-Path -LiteralPath $outputPath) {
    try {
        $prior = Get-Content -Raw -LiteralPath $outputPath | ConvertFrom-Json
        foreach ($property in $prior.schools.PSObject.Properties) { $previous[$property.Name] = @($property.Value) }
    } catch {
        Write-Warning "Ignoring unreadable $outputPath`: $($_.Exception.Message)"
    }
}

$schools = [ordered]@{}
foreach ($slug in $slugs) {
    if ($previous.ContainsKey($slug) -and $teamsBySlug.ContainsKey($slug) -and
        !@($teamsBySlug[$slug] | Where-Object { $_ -notin $FinishedTeams }).Count) {
        $schools[$slug] = $previous[$slug]
        continue
    }
    $url = "https://www.nfhsnetwork.com/schools/$slug/basketball/$gender/middle-school"
    try {
        $html = (Invoke-WebRequest -UseBasicParsing $url -TimeoutSec 30).Content
        $events = [ordered]@{}
        $cards = [regex]::Matches($html, '(?s)<a href="(/events/[^"/]+/(gam[a-z0-9]+))"[^>]*aria-label="([^"]*)"(.*?)</a>')
        foreach ($card in $cards) {
            $key = $card.Groups[2].Value
            $banner = [regex]::Match($card.Groups[4].Value, 'line-clamp-1 text-ellipsis break-all">([^<]+)').Groups[1].Value
            $start = [regex]::Match($card.Groups[4].Value, 'datetime="([^"]+)"').Groups[1].Value
            # Pages without a middle-school section for this sport fall back to every school event.
            if ($events.Contains($key) -or $banner -notmatch 'Middle School' -or $banner -notmatch $bannerSport -or !$start) { continue }
            $label = [Net.WebUtility]::HtmlDecode($card.Groups[3].Value)
            if ($label -match '\b6th\b' -and $label -notmatch '\b(?:7th|8th)\b') { continue }
            $startTime = [datetime]::Parse($start, [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::RoundtripKind)
            if ($startTime -lt $SeasonStart) { continue }
            $events[$key] = [pscustomobject]@{
                key = $key
                url = "https://www.nfhsnetwork.com" + $card.Groups[1].Value
                label = $label
                start = $start
            }
        }
        $schools[$slug] = @($events.Values | Sort-Object start)
    } catch {
        Write-Warning "Unable to read NFHS games for ${slug}: $($_.Exception.Message)"
        if ($previous.ContainsKey($slug)) { $schools[$slug] = $previous[$slug] }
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
