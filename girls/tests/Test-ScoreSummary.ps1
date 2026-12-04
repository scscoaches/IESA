#requires -Version 5.1
. (Join-Path $PSScriptRoot 'IesaTestHelpers.ps1')
$ErrorActionPreference = 'Stop'
$root = Join-Path ([IO.Path]::GetTempPath()) ("iesa-score-summary-" + [guid]::NewGuid().ToString('N'))
$before = Join-Path $root 'before'
$after = Join-Path $root 'after'
$summary = Join-Path $root 'summary.md'
$script = Join-Path $script:RepoRoot '2026\Write-ScoreSummary.ps1'
try {
    New-Item -ItemType Directory -Force -Path $before, $after, (Join-Path $after '1A') | Out-Null
    '{"updatedGames":[{"opponent":"Alpha def. Beta","score":"20-10"}]}' |
        Set-Content -Encoding UTF8 (Join-Path $before 'scores-7th.json')
    '{"updatedGames":[{"opponent":"Alpha def. Beta","score":"21-10"},{"opponent":"Delta def. Gamma","score":"30-12"}]}' |
        Set-Content -Encoding UTF8 (Join-Path $after 'scores-7th.json')
    '{"regionalBrackets":{"1":{"rounds":[[{"teams":["Gamma","Delta"],"scores":[12,30],"winner":"Delta","bye":false}]]}}}' |
        Set-Content -Encoding UTF8 (Join-Path $after 'regional-seeds-7th.json')
    '{"regionals":{},"sectionals":{},"games":{"8":{"teams":["Finalist A","Finalist B"],"scores":[40,20],"winner":"Finalist A"},"7":{"teams":["TBD","TBD"],"scores":[null,null],"winner":null}}}' |
        Set-Content -Encoding UTF8 (Join-Path $after '1A\bracket-8th.json')
    & $script -SitePath $after -BeforePath $before -SummaryPath $summary -PrimaryClass '2A'
    $text = Get-Content -Raw -LiteralPath $summary
    Assert-True ($text -match '\*\*2A 7th\*\*' -and $text -match 'Alpha def\. Beta 21-10') 'lists corrected school score'
    Assert-Equal 1 ([regex]::Matches($text, '(?m)^- .*(30-12|12-30)\r?$').Count) 'deduplicates school and regional reports of the same score'
    Assert-True ($text -match '\*\*1A 8th\*\*' -and $text -match 'State game 8: Finalist A vs\. Finalist B 40-20') 'lists bracket-only state result under its class and grade'
    Assert-True ($text -notmatch '20-10|TBD') 'omits old and unplayed scores'

    Copy-Item -LiteralPath (Join-Path $after 'scores-7th.json') -Destination $before
    Copy-Item -LiteralPath (Join-Path $after 'regional-seeds-7th.json') -Destination $before
    New-Item -ItemType Directory -Path (Join-Path $before '1A') | Out-Null
    Copy-Item -LiteralPath (Join-Path $after '1A\bracket-8th.json') -Destination (Join-Path $before '1A')
    Remove-Item -LiteralPath $summary
    & $script -SitePath $after -BeforePath $before -SummaryPath $summary -PrimaryClass '2A'
    Assert-True ((Get-Content -Raw $summary) -match 'No new or updated scores') 'reports explicitly when no scores changed'
} finally {
    Remove-Item -LiteralPath $root -Recurse -Force
}
Get-TestResult
