"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.join(__dirname, "..", "..");
const read = file => JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
const locations = read(path.join(root, "school-locations.json")).locations;
const boundary = read(path.join(root, "illinois-boundary.json"));
const enrollment = read(path.join(root, "school-enrollments.json"));
const enrollmentYears = Object.keys(enrollment.years || {}).sort();
assert.ok(enrollmentYears.length > 0, "school enrollment has at least one annual snapshot");
const currentEnrollment = enrollment.years[enrollmentYears[enrollmentYears.length - 1]];
const enrollmentById = new Map(currentEnrollment.schools.map(school => [Number(school.schoolId), school]));
assert.ok(boundary.rings[0].length > 100, "Illinois boundary contains detailed outline data");

const rankingsSource = fs.readFileSync(path.join(root, "girls", "2026", "rankings.js"), "utf8");
const scoreCacheSource = fs.readFileSync(path.join(root, "girls", "2026", "score-cache.js"), "utf8");
assert.ok(rankingsSource.includes("window.iesaOpenTeamMap"), "team record can open a school map");
assert.ok(scoreCacheSource.includes("teamMap.textContent = \"Map\""), "team record includes Map beside School history");
const playedStart = rankingsSource.indexOf("    function playedOpponents(");
const playedEnd = rankingsSource.indexOf("\n    function mergeScoreCaches(", playedStart);
assert.ok(playedStart >= 0 && playedEnd > playedStart, "played opponents function exists");
const playedOpponents = vm.runInNewContext("(" + rankingsSource.slice(playedStart, playedEnd).trim() + ")", {
    team: {
        matches: name => name === "Springfield Christian",
        key: name => String(name || "").toLowerCase().replace(/\s+\(co-op\)$/, "")
    }
});
const played = playedOpponents({
    teams: {
        "Springfield Christian": {
            games: [
                { opponent: "Springfield Christian def. Rochester", score: "31-20" },
                { opponent: "Pawnee def. Springfield Christian", score: "22-19" },
                { opponent: "Springfield Christian vs. Riverton", score: "PENDING" }
            ]
        }
    }
});
assert.deepEqual([...played].sort(), ["pawnee", "rochester"], "completed My-team opponents are marked played");
assert.equal(played.names.pawnee, "Pawnee", "played opponent display names are retained");

for (const sport of ["girls", "boys"]) {
    const seasons = read(path.join(root, sport, "seasons.json"));
    const season = seasons.slice().sort((a, b) => b.year - a.year)[0];
    for (const className of season.classes) {
        const folder = className === season.className
            ? path.join(root, sport, String(season.year))
            : path.join(root, sport, String(season.year), className);
        for (const grade of ["7th", "8th"]) {
            const scores = read(path.join(folder, "scores-" + grade + ".json"));
            const seeds = read(path.join(folder, "regional-seeds-" + grade + ".json"));
            const strength = read(path.join(folder, "strength-" + grade + ".json"));
            const regionalTeams = new Set();
            for (const regional of Object.keys(seeds.regionalBrackets || {})) {
                for (const seed of seeds.regionalBrackets[regional].seeds || []) {
                    regionalTeams.add(seed.team);
                    assert.ok(locations[seed.team], `${sport} ${className} ${grade} ${seed.team} has map coordinates`);
                }
            }
            for (const team of Object.keys(strength.teams || {})) {
                if (strength.teams[team].regional) { regionalTeams.add(team); }
            }
            for (const team of Object.keys(scores.teams || {})) {
                assert.ok(locations[team], `${sport} ${className} ${grade} ${team} has map coordinates`);
                assert.ok(regionalTeams.has(team), `${sport} ${className} ${grade} ${team} has a regional assignment`);
                const id = Number(((scores.teams[team].sourceUrl || "").match(/[?&]SchoolID=(\d+)/) || [])[1]);
                assert.ok(enrollmentById.get(id)?.enrollment > 0, `${sport} ${className} ${grade} ${team} has annual enrollment`);
                assert.ok(enrollmentById.get(id)?.detailCapturedAt, `${sport} ${className} ${grade} ${team} has school details`);
                assert.ok(enrollmentById.get(id)?.participationCapturedAt, `${sport} ${className} ${grade} ${team} has coach participation`);
                const point = locations[team];
                assert.ok(point.lat >= 36 && point.lat <= 43, `${team} latitude is in Illinois`);
                assert.ok(point.lon >= -92 && point.lon <= -87, `${team} longitude is in Illinois`);
            }
        }
    }
}

console.log("Rankings map data tests passed.");
