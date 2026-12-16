"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "2026", "all-time.js"), "utf8");
const start = source.indexOf("        function combinePlayers(");
const end = source.indexOf("\n        function renderPlayers()", start);
assert.ok(start >= 0 && end > start, "career aggregation function exists");
const grade = { value: "all" }, division = { value: "all" };
const team = { sport: { sport: "girls" } };
const combine = vm.runInNewContext("(" + source.slice(start, end).trim() + ")", { grade, division, team });

function player(year, gradeName, className, points, school = "School") {
    return { name: "Player", school, year, grade: gradeName, division: className, points,
        two: points / 2, three: 0, fg: points / 2, ft: 0, fta: 0,
        best: points, bestFg: points / 2, bestThree: 0, bestFt: 0,
        url: String(year), fgUrl: String(year), threeUrl: String(year), ftUrl: String(year) };
}
const years = [player(2024, "7th", "1A", 10), player(2025, "8th", "2A", 16)];
years[0].number = "15";
years[1].number = "22";
let result = combine(years);
assert.equal(result.length, 1, "jersey changes between years do not split a career");
assert.equal(result[0].points, 26);
assert.equal(result[0].yearLabel, "2024-2025");
assert.equal(result[0].url, "2025");
assert.equal(result[0].division, "1A, 2A");
division.value = "1A";
result = combine(years);
assert.equal(result.length, 1);
assert.equal(result[0].points, 10, "class filter includes only that tournament");
division.value = "all";
const incomplete = [player(2024, "7th", "1A", 10), player(2025, "8th", "2A", 16)];
incomplete[0].ft = 3;
incomplete[0].fta = null;
incomplete[1].ft = 2;
incomplete[1].fta = 4;
result = combine(incomplete);
assert.equal(result[0].ft, 5);
assert.equal(result[0].fta, null, "unknown attempts remain unknown across a career");
division.value = "2A";
assert.equal(combine(incomplete)[0].fta, 4, "filters exclude unknown attempts from other tournaments");
division.value = "AA";
assert.equal(combine([player(2005, "7th", "AA", 8), player(2006, "8th", "1A", 10)])[0].points, 8, "historical class filter selects its tournament");
division.value = "all";
assert.equal(combine([player(2010, "7th", "1A", 2), player(2014, "8th", "1A", 4)]).length, 2, "years beyond four-year window stay separate");
assert.equal(combine([player(2020, "7th", "1A", 2), player(2023, "7th", "1A", 4), player(2026, "8th", "1A", 6)]).length, 3, "overlapping possible careers are not merged");
assert.equal(combine([player(2024, "7th", "1A", 2), player(2024, "7th", "1A", 4), player(2025, "8th", "1A", 6)]).length, 3, "same-grade duplicates are ambiguous");
assert.equal(combine([player(2024, "7th", "1A", 2), player(2025, "8th", "1A", 4, "Other School")]).length, 2, "different schools stay separate");
const sameNumber = [player(2024, "7th", "1A", 10), player(2024, "8th", "1A", 12), player(2025, "8th", "1A", 14)]
    .map(p => Object.assign(p, { number: "15" }));
assert.equal(combine(sameNumber).length, 1, "same school and jersey across grade tournaments combine");
assert.equal(combine(sameNumber)[0].points, 36);
assert.equal(combine(sameNumber.slice(0, 2))[0].breakdown.length, 2, "one year with two grade tournaments can be expanded");
const differentNumbers = sameNumber.map(p => Object.assign({}, p));
differentNumbers[1].number = "22";
differentNumbers[2].number = "30";
assert.equal(combine(differentNumbers).length, 1, "jersey changes within and across years do not split a career");
assert.equal(combine(differentNumbers)[0].points, 36);
const missingNumbers = sameNumber.map(p => Object.assign({}, p, { number: "" }));
assert.equal(combine(missingNumbers).length, 1, "missing jersey numbers do not split a career");
team.sport.sport = "boys";
assert.equal(combine(differentNumbers).length, 1, "jersey changes are allowed for boys too");
team.sport.sport = "girls";
const sameGrade = sameNumber.map(p => Object.assign({}, p));
sameGrade[1].grade = "7th";
assert.equal(combine(sameGrade).length, 3, "same-grade duplicates remain separate");
const differentClasses = sameNumber.map(p => Object.assign({}, p));
differentClasses[1].division = "2A";
assert.equal(combine(differentClasses).length, 3, "unconfirmed different classes remain separate");
const kloe = [
    player(2016, "7th", "1A", 59), player(2017, "7th", "1A", 82),
    player(2017, "8th", "1A", 69), player(2018, "7th", "1A", 88),
    player(2018, "8th", "1A", 86), player(2019, "8th", "1A", 72)
].map(p => Object.assign(p, { name: "Kloe Froebe", school: "Lincoln West Lincoln-Broadwell", number: "5" }));
result = combine(kloe);
assert.equal(result.length, 1, "confirmed player can appear in both tournaments in one year");
assert.equal(result[0].points, 456);
assert.equal(result[0].yearLabel, "2016-2019");
assert.deepEqual(Array.from(result[0].breakdown, p => [p.yearLabel, p.grade, p.points]), [
    ["2016", "7th", 59], ["2017", "7th", 82], ["2017", "8th", 69],
    ["2018", "7th", 88], ["2018", "8th", 86], ["2019", "8th", 72]
], "career splits totals by year and tournament grade");
grade.value = "7th";
assert.equal(combine(kloe)[0].points, 229, "grade filter applies to tournaments before combining");
assert.deepEqual(Array.from(combine(kloe)[0].breakdown, p => [p.yearLabel, p.points]), [["2016", 59], ["2017", 82], ["2018", 88]], "breakdown respects grade filter");
assert.equal(combine(kloe)[0].careerKey, result[0].careerKey, "expanded identity remains stable when filtering");
grade.value = "8th";
assert.equal(combine(kloe)[0].points, 227);
grade.value = "all";
team.sport.sport = "boys";
const unmatchedKloe = kloe.map(p => Object.assign({}, p));
unmatchedKloe[2].grade = "7th";
assert.equal(combine(unmatchedKloe).length, 6, "confirmation does not apply to boys");
team.sport.sport = "girls";
unmatchedKloe[2].number = "6";
assert.equal(combine(unmatchedKloe).length, 2, "confirmation does not absorb another jersey number");
const mel = [
    [2007, "7th", "35", 10], [2008, "7th", "34", 48],
    [2008, "8th", "4", 45], [2009, "8th", "21", 44]
].map(([year, gradeName, number, points]) => Object.assign(
    player(year, gradeName, "1A", points, "Springfield Christian"), { name: "Mel Bremhorst", number }));
assert.equal(combine(mel).length, 1, "confirmed multi-grade Mel Bremhorst entries combine");
assert.equal(combine(mel)[0].points, 147);
const kate = [
    [2007, "7th", "25", 3], [2008, "7th", "15", 20],
    [2008, "8th", "25", 9], [2009, "8th", "15", 28]
].map(([year, gradeName, number, points]) => Object.assign(
    player(year, gradeName, "1A", points, "Springfield Christian"), { name: "Kate Varner", number }));
assert.equal(combine(kate).length, 1, "Kate Varner's multi-grade entries combine");
assert.equal(combine(kate)[0].points, 60);
assert.deepEqual(Array.from(combine(kate)[0].breakdown, p => [p.year, p.grade, p.points]),
    [[2007, "7th", 3], [2008, "7th", 20], [2008, "8th", 9], [2009, "8th", 28]]);
const otherKate = kate.map(p => Object.assign({}, p, { school: "Another school" }));
otherKate[2].grade = "7th";
assert.equal(combine(otherKate).length, 4, "Kate Varner's confirmation does not apply to another school");
const katie = [[2017, "7th", "4", 6], [2017, "7th", "40", 8], [2018, "8th", "40", 9]]
    .map(([year, gradeName, number, points]) => Object.assign(
        player(year, gradeName, "3A", points, "Teutopolis"), { name: "Katie Kremer", number }));
assert.equal(combine(katie).length, 1, "confirmed Katie Kremer jersey variants combine");
assert.equal(combine(katie)[0].points, 23);
assert.equal(combine(katie.map(p => Object.assign({}, p, { school: "Another school" }))).length, 3,
    "confirmation does not apply to another school");
const confirmedJerseys = [
    { sport: "girls", name: "Cierra Gaines", school: "Edwardsville Liberty", year: 2005, grade: "7th",
        records: [["24", 21, 8, 0, 5, null], ["10", 11, 4, 0, 3, 6]], points: 32, fg: 12, three: 0, ft: 8, fta: null },
    { sport: "girls", name: "Alexa Frank", school: "Chatham Glenwood", year: 2005, grade: "8th",
        records: [["44", 17, 5, 0, 7, 14], ["40", 13, 5, 0, 3, 3]], points: 30, fg: 10, three: 0, ft: 10, fta: 17 },
    { sport: "boys", name: "Dennis Crisler", school: "Harvey Brooks", year: 2006, grade: "8th",
        records: [["15", 11, 3, 0, 5, 10], ["1", 60, 11, 9, 11, 13]], points: 71, fg: 23, three: 9, ft: 16, fta: 23 }
];
for (const fixture of confirmedJerseys) {
    team.sport.sport = fixture.sport;
    const entries = fixture.records.map(([number, points, two, three, ft, fta]) => Object.assign(
        player(fixture.year, fixture.grade, "AA", points, fixture.school),
        { name: fixture.name, number, two, three, fg: two + three, ft, fta }));
    const career = combine(entries);
    assert.equal(career.length, 1, `${fixture.name} jersey variants combine`);
    for (const key of ["points", "fg", "three", "ft", "fta"]) {
        assert.equal(career[0][key], fixture[key], `${fixture.name} ${key} total`);
    }
    assert.equal(combine(entries.map(p => Object.assign({}, p, { school: "Another school" }))).length, 2,
        `${fixture.name} confirmation is school-specific`);
    assert.equal(combine(entries.map(p => Object.assign({}, p, { year: fixture.year + 1 }))).length, 2,
        `${fixture.name} confirmation is year-specific`);
    const data = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", fixture.sport, `player-stats-${fixture.year}.json`), "utf8"));
    const actual = new Map();
    for (const game of data.games) {
        if (game.grade !== fixture.grade || game.className !== "AA") { continue; }
        for (const school of game.teams) {
            if (school.name !== fixture.school) { continue; }
            for (const p of school.players) {
                if (p.name !== fixture.name) { continue; }
                if (!actual.has(p.number)) {
                    actual.set(p.number, Object.assign(player(fixture.year, fixture.grade, "AA", 0, fixture.school),
                        { name: fixture.name, number: p.number }));
                }
                const total = actual.get(p.number);
                for (const key of ["points", "two", "three", "ft"]) { total[key] += p[key]; }
                total.fg += p.two + p.three;
                total.fta = total.fta === null || p.fta === null ? null : total.fta + p.fta;
            }
        }
    }
    assert.equal(actual.size, 2, `${fixture.name} source jersey variants`);
    const sourceCareer = combine(Array.from(actual.values()));
    assert.equal(sourceCareer.length, 1, `${fixture.name} source records combine`);
    for (const key of ["points", "fg", "three", "ft", "fta"]) {
        assert.equal(sourceCareer[0][key], fixture[key], `${fixture.name} source ${key} total`);
    }
    team.sport.sport = fixture.sport === "girls" ? "boys" : "girls";
    assert.equal(combine(entries).length, 2, `${fixture.name} confirmation is sport-specific`);
}
team.sport.sport = "girls";
const identityStart = source.indexOf("        function applyConfirmedNameAlias(");
const identityEnd = source.indexOf("\n        function renderPlayers()", identityStart);
assert.ok(identityStart >= 0 && identityEnd > identityStart, "confirmed player alias helper exists");
const applyConfirmedNameAlias = vm.runInNewContext("(" + source.slice(identityStart, identityEnd).trim() + ")", { team });
const confirmedAliases = [
    { name: "Madison Kassing", alias: "Madi Kassing", sourceNames: ["Madi Kassing", "Madison Kassing"], points: 28 },
    { name: "Madison Ebbing", alias: "Maddie Ebbing", sourceNames: ["Maddie Ebbing", "Madison Ebbing"], points: 35 },
    { name: "Aurie Lichtsinn", alias: "Aurie Lichstinn", sourceNames: ["Aurie Lichstinn", "Aurie Lichtsinn"], points: 83 }
];
for (const fixture of confirmedAliases) {
    const sourcePlayers = new Map();
    for (const year of [2024, 2025]) {
        const data = JSON.parse(fs.readFileSync(path.join(__dirname, "..", `player-stats-${year}.json`), "utf8"));
        for (const game of data.games) {
            if (game.className !== "2A") { continue; }
            const school = game.teams.find(t => t.name === "Mt. Sterling Brown County");
            if (!school) { continue; }
            for (const p of school.players) {
                if (!fixture.sourceNames.includes(p.name)) { continue; }
                const key = [year, game.grade, game.className, school.name, p.number, p.name].join("|");
                if (!sourcePlayers.has(key)) {
                    const item = player(year, game.grade, game.className, 0, school.name);
                    item.name = p.name;
                    item.number = p.number;
                    applyConfirmedNameAlias(team, school, Object.assign({ year }, game), p, item);
                    sourcePlayers.set(key, item);
                }
                sourcePlayers.get(key).points += p.points;
            }
        }
    }
    const entries = Array.from(sourcePlayers.values());
    const career = combine(entries);
    assert.ok(entries.length >= 2, `${fixture.name} source tournaments were found`);
    assert.ok(entries.every(p => p.name === fixture.name && p.alias === fixture.alias),
        `${fixture.name} source variants use the confirmed display name and searchable alias`);
    assert.equal(career.length, 1, `${fixture.name} source records combine into one career`);
    assert.equal(career[0].points, fixture.points, `${fixture.name} career preserves source points`);
    assert.equal(career[0].yearLabel, "2024-2025");
    assert.ok(career[0].alias.includes(fixture.alias), `${fixture.name} alias is retained for search`);
}
const unrelatedIdentity = { name: "Madi Kassing" };
applyConfirmedNameAlias(team, { name: "Another school" }, { year: 2024, grade: "7th", className: "2A" },
    { name: unrelatedIdentity.name, number: "2" }, unrelatedIdentity);
assert.equal(unrelatedIdentity.name, "Madi Kassing", "confirmed aliases are scoped to Mt. Sterling Brown County");
const aliasStart = source.indexOf('                            if (team.sport.sport === "girls" && school.name === "Ottawa Wallace"');
const aliasEnd = source.indexOf("\n                            players.set(key, item);", aliasStart);
assert.ok(aliasStart >= 0 && aliasEnd > aliasStart, "confirmed source-name alias exists");
const applyKayjahAlias = vm.runInNewContext("(function (team, school, game, p, item) {" +
    source.slice(aliasStart, aliasEnd) + "\n})");
const kayjah = [2022, 2023].map(year => {
    const data = JSON.parse(fs.readFileSync(path.join(__dirname, "..", `player-stats-${year}.json`), "utf8"));
    for (const game of data.games) {
        const school = game.teams.find(t => t.name === "Ottawa Wallace");
        const p = school && school.players.find(candidate => /^Kayjah Froh?lich$/.test(candidate.name));
        if (p) {
            const item = player(year, game.grade, game.className, p.points, school.name);
            item.name = p.name;
            applyKayjahAlias(team, school, Object.assign({ year }, game), p, item);
            return item;
        }
    }
    throw new Error(`Missing Kayjah source in ${year}`);
});
assert.equal(kayjah[0].name, "Kayjah Frolich");
assert.equal(kayjah[1].name, "Kayjah Frolich");
assert.equal(kayjah[0].alias, "Kayjah Frohlich");
assert.equal(kayjah[1].alias, "Kayjah Frohlich");
assert.equal(combine(kayjah).length, 1, "both source spellings form one career");
const other = { name: "Kayjah Frohlich" };
applyKayjahAlias(team, { name: "Another school" }, { year: 2023, grade: "8th", className: "1A" }, { name: other.name, number: "15" }, other);
assert.equal(other.name, "Kayjah Frohlich", "alias is scoped to the confirmed school");
console.log("Player career aggregation tests passed.");
