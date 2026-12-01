"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

class Element {
    constructor() { this.listeners = {}; this.children = []; this.textContent = ""; }
    addEventListener(type, handler) { this.listeners[type] = handler; }
    replaceChildren() { this.children = []; }
    appendChild(child) { this.children.push(child); }
    showModal() { this.open = true; }
    close() { this.open = false; }
    focus() {}
}

async function main() {
    const buttons = ["find-button", "close-find", "find-dialog", "team-search", "team-results", "find-message"];
    const elements = Object.fromEntries(buttons.map(id => [id, new Element()]));
    const entries = [
        { dataset: { team: "Vandalia" }, parentElement: { id: "r16" } },
        { dataset: { team: "Plain School" }, parentElement: { id: "r1" } }
    ];
    const headers = {
        r16: { textContent: "Regional 16At Greenville", querySelector: () => ({ textContent: "Regional 16" }) },
        r1: { textContent: "Regional 1", querySelector: () => null }
    };
    elements.bracket = { querySelectorAll: () => entries };
    const document = {
        getElementById: id => elements[id],
        querySelector: selector => headers[selector.match(/^#(\w+)/)[1]],
        createElement: () => new Element(),
        dispatchEvent() {},
        readyState: "complete"
    };
    const team = {
        key: name => name.toLowerCase(),
        load: name => Promise.resolve(name === "teams.json" ? {
            names: ["Other Vandalia"],
            seasons: { 2026: { "7th": { "2A": [0] } } }
        } : [{ year: 2026, className: "3A", classes: ["2A", "3A"] }]),
        pageUrl: () => "../2A/7th/"
    };
    const window = { tournamentData: { year: 2026, grade: "7th", className: "3A" },
        iesaMyTeam: team, location: { hash: "" } };
    const source = fs.readFileSync(path.join(__dirname, "..", "2026", "bracket-navigation.js"), "utf8");
    vm.runInNewContext(source, { window, document, console, CustomEvent: class {}, history: {}, setTimeout });
    await new Promise(resolve => setImmediate(resolve));

    elements["find-button"].listeners.click();
    elements["team-search"].value = "Vandalia";
    elements["team-search"].listeners.input();
    assert.deepEqual(elements["team-results"].children.map(button => button.textContent),
        ["Vandalia — Regional 16", "Other Vandalia — Class 2A"]);

    elements["team-search"].value = "Plain";
    elements["team-search"].listeners.input();
    assert.equal(elements["team-results"].children[0].textContent, "Plain School — Regional 1");
    console.log("Bracket navigation tests passed.");
}

main().catch(error => { console.error(error); process.exitCode = 1; });
