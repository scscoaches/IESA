"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "2026", "theme.js"), "utf8");

function load(sport, preference) {
    const classes = new Set();
    const document = {
        currentScript: { src: "https://example.test/iesa/" + sport + "/2026/theme.js?v=4" },
        documentElement: { classList: {
            add: value => classes.add(value),
            toggle: (value, enabled) => enabled ? classes.add(value) : classes.delete(value)
        } },
        getElementById: () => null,
        addEventListener() {}
    };
    vm.runInNewContext(source, {
        document, URL, localStorage: { getItem: () => preference }
    });
    return classes;
}

for (const sport of ["girls", "boys"]) {
    const light = load(sport, "light");
    const dark = load(sport, "dark");
    assert.ok(light.has("sport-" + sport), "sport color is selected");
    assert.ok(!light.has("dark-theme"), "light preference remains light");
    assert.ok(dark.has("sport-" + sport), "sport color is retained in dark mode");
    assert.ok(dark.has("dark-theme"), "dark preference remains dark");
}
console.log("Theme sport selection tests passed.");
