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
const combine = vm.runInNewContext("(" + source.slice(start, end).trim() + ")", { grade, division });

function player(year, gradeName, className, points, school = "School") {
    return { name: "Player", school, year, grade: gradeName, division: className, points,
        two: points / 2, three: 0, fg: points / 2, ft: 0, fta: 0,
        best: points, bestFg: points / 2, bestThree: 0, bestFt: 0,
        url: String(year), fgUrl: String(year), threeUrl: String(year), ftUrl: String(year) };
}
const years = [player(2024, "7th", "1A", 10), player(2025, "8th", "2A", 16)];
let result = combine(years);
assert.equal(result.length, 1);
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
assert.equal(combine([player(2024, "7th", "1A", 2), player(2024, "8th", "1A", 4), player(2025, "8th", "1A", 6)]).length, 3, "same-year identities are ambiguous");
assert.equal(combine([player(2024, "7th", "1A", 2), player(2025, "8th", "1A", 4, "Other School")]).length, 2, "different schools stay separate");
console.log("Player career aggregation tests passed.");
