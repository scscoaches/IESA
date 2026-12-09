#requires -Version 5.1
. (Join-Path $PSScriptRoot 'IesaTestHelpers.ps1')
$datasets = @{}
foreach ($year in 2024, 2025) {
    $path = Join-Path $script:RepoRoot "player-stats-$year.json"
    $data = Get-Content -Raw -LiteralPath $path | ConvertFrom-Json
    $datasets[$year] = $data
    Assert-Equal $year $data.year "$year dataset has the correct year"
    Assert-Equal 64 @($data.games).Count "all $year girls state games are included"
    foreach ($class in '1A', '2A', '3A', '4A') {
        foreach ($grade in '7th', '8th') {
            $games = @($data.games | Where-Object { $_.grade -eq $grade -and $_.className -eq $class })
            Assert-Equal '1,2,3,4,5,6,7,8' (($games | ForEach-Object { $_.game } | Sort-Object) -join ',') "$year $grade $class has each game once"
        }
    }
}
$data = $datasets[2025]
$rosetta = @($datasets[2024].games | Where-Object { $_.grade -eq '7th' -and $_.className -eq '2A' } |
    ForEach-Object { $_.teams } | Where-Object { $_.name -eq 'Springfield Christian' } |
    ForEach-Object { $_.players } | Where-Object { $_.name -eq 'Rosetta Maurer' })
Assert-Equal 50 (($rosetta | Measure-Object points -Sum).Sum) '2024 tournament player points are preserved'
$sandel = @($data.games | Where-Object { $_.grade -eq '8th' -and $_.className -eq '2A' } |
    ForEach-Object { $_.teams } | Where-Object { $_.name -eq 'Springfield Christian' } |
    ForEach-Object { $_.players } | Where-Object { $_.name -eq 'Aly Sandel' })
Assert-Equal 40 (($sandel | Measure-Object points -Sum).Sum) 'Sandel tournament points match the championship box score'
Assert-Equal 7 (($sandel | Measure-Object three -Sum).Sum) 'Sandel tournament threes match the championship box score'
Assert-Equal 5 (($sandel | Measure-Object three -Maximum).Maximum) 'Sandel best game matches IESA individual record'
foreach ($case in @(
    @{ grade = '7th'; class = '1A'; game = 6; team = 'Peoria Christian'; points = 30; score = 28 },
    @{ grade = '8th'; class = '2A'; game = 1; team = 'Spring Valley Kennedy'; points = 23; score = 21 },
    @{ grade = '8th'; class = '2A'; game = 3; team = 'Mt. Sterling Brown County'; points = 35; score = 34 },
    @{ grade = '7th'; class = '3A'; game = 5; team = 'Virginia'; points = 18; score = 17 }
)) {
    $team = @($data.games | Where-Object { $_.grade -eq $case.grade -and $_.className -eq $case.class -and $_.game -eq $case.game } |
        ForEach-Object { $_.teams } | Where-Object { $_.name -eq $case.team })
    Assert-Equal 1 $team.Count "$($case.team) disputed game found"
    if ($team.Count -eq 1) {
        Assert-Equal $case.points (($team[0].players | Measure-Object points -Sum).Sum) "$($case.team) retains published player points"
        Assert-True ($team[0].issues -contains "Box-score total $($case.points) differs from scoreboard $($case.score)") "$($case.team) source disagreement is retained"
    }
}
Get-TestResult
