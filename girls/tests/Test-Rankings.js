"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "2026", "rankings.js"), "utf8");
const start = source.indexOf("    function tournamentStatus(");
const end = source.indexOf("\n    function picker(", start);
assert.ok(start >= 0 && end > start, "tournament status function exists");
const status = vm.runInNewContext("(" + source.slice(start, end).trim() + ")", {
    team: { key: name => String(name || "").toLowerCase().replace(/\s+\(co-op\)$/, "") },
    console
});

const regional = {
    seeds: [{ team: "A" }, { team: "B" }, { team: "C" }, { team: "D" }],
    rounds: [
        [
            { teams: ["A", "B"], scores: [10, 5], winner: "A" },
            { teams: ["C", null], scores: [null, null], winner: "C", bye: true }
        ],
        [{ teams: ["C", "D"], scores: [7, 7], winner: "C" }],
        [{ teams: [null, null], scores: [null, null], winner: null }]
    ]
};
const seeds = { regionalBrackets: { "1": regional } };
const bracket = { regionals: {}, sectionals: {}, games: {
    "1": { teams: ["E", "F"], scores: [12, 9], winner: "E" },
    "5": { teams: ["G", "H"], scores: [15, 14], winner: "G" }
} };
let result = status(seeds, bracket);
assert.equal(result.eliminated.has("b"), true, "regional loser excluded");
assert.equal(result.eliminated.has("a"), false, "regional winner remains");
assert.equal(result.eliminated.has("c"), false, "bye does not eliminate a team");
assert.equal(result.eliminated.has("d"), false, "tied, invalid result is not used");
assert.equal(result.eliminated.has("f"), true, "quarterfinal loser excluded");
assert.equal(result.eliminated.has("h"), false, "semifinal loser can still play for third");
assert.equal(result.complete, false);

bracket.regionals["1"] = { winner: "A", loser: "C" };
bracket.games["7"] = { teams: ["G", "H"], scores: [11, 12], winner: "H" };
result = status(seeds, bracket);
assert.equal(result.eliminated.has("d"), true, "regional qualifier eliminates other seeded teams");
assert.equal(result.eliminated.has("g"), true, "third-place game has concluded");
assert.equal(result.eliminated.has("h"), true, "third-place winner is no longer playing");

bracket.games["8"] = { teams: ["A", "E"], scores: [20, 18], winner: "A" };
assert.equal(status(seeds, bracket).complete, true, "decided final closes the filter");
bracket.games["8"].scores = [20, 20];
assert.equal(status(seeds, bracket).complete, false, "an invalid final does not close the filter");

regional.rounds[2][0] = { teams: ["A", "C"], scores: [10, 4], winner: "A" };
bracket.regionals["1"] = { winner: "C", loser: "A" };
const conflictStatus = vm.runInNewContext("(" + source.slice(start, end).trim() + ")", {
    team: { key: name => String(name || "").toLowerCase() }, console: { error() {} }
})(seeds, bracket);
assert.equal(conflictStatus.eliminated.has("a"), false, "conflicting regional results do not eliminate either finalist");
assert.equal(conflictStatus.eliminated.has("c"), false, "conflicting regional results are withheld");
console.log("Rankings tournament filter tests passed.");
