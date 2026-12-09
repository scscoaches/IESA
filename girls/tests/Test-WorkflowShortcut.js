"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "2026", "my-team.js"), "utf8");
const saved = new Map();
function visit(query) {
    let address = new URL("https://example.test/girls/index.html" + query);
    const storage = {
        getItem: key => saved.has(key) ? saved.get(key) : null,
        setItem: (key, value) => saved.set(key, value),
        removeItem: key => saved.delete(key)
    };
    const window = {
        location: address,
        localStorage: storage,
        history: { state: null, replaceState: (_state, _title, url) => { address = new URL(url); } },
        alert: message => { throw new Error(message); }
    };
    const document = {
        currentScript: { src: "https://example.test/girls/2026/my-team.js?v=18" },
        querySelector: () => null,
        readyState: "loading",
        addEventListener() {}
    };
    vm.runInNewContext(source, {
        window, document, URL, URLSearchParams,
        fetch: () => Promise.reject(new Error("offline")),
        console
    });
    assert.equal(typeof window.iesaMyTeam.pageUrl, "function", "state-finish page links remain available");
    return address;
}

visit("");
assert.equal(saved.get("iesa-score-workflow-shortcut"), undefined, "shortcut is hidden by default");
const address = visit("?scoreActions=1&other=keep#section");
assert.equal(saved.get("iesa-score-workflow-shortcut"), "1", "activation is saved");
assert.equal(address.search, "?other=keep", "activation is removed without losing other parameters");
assert.equal(address.hash, "#section", "activation preserves the fragment");
visit("");
assert.equal(saved.get("iesa-score-workflow-shortcut"), "1", "activation persists on later pages");
visit("?scoreActions=0");
assert.equal(saved.get("iesa-score-workflow-shortcut"), undefined, "deactivation removes the shortcut");

async function testTeamPicker(sport) {
    const storageKey = sport === "boys" ? "iesa-boys-my-team" : "iesa-my-team";
    const values = new Map([[storageKey, "Gardner (Co-op)"]]);
    const document = { readyState: "loading", addEventListener() {}, querySelector: () => null };
    class Element {
        constructor(tag) {
            this.tagName = tag;
            this.children = [];
            this.handlers = {};
            this.hidden = false;
            this.open = false;
            this.classList = { add() {}, remove() {}, toggle() {} };
        }
        appendChild(child) { this.children.push(child); child.parentNode = this; return child; }
        replaceChildren(...children) { this.children = []; children.forEach(child => this.appendChild(child)); }
        setAttribute() {}
        addEventListener(type, handler) { this.handlers[type] = handler; }
        focus() { document.activeElement = this; }
        showModal() { this.open = true; }
        set innerHTML(value) { this.children = value ? [new Element("svg")] : []; }
        get firstChild() { return this.children[0]; }
    }
    document.createElement = tag => new Element(tag);
    document.body = new Element("body");
    function find(node, predicate) {
        if (predicate(node)) { return node; }
        for (const child of node.children) {
            const result = find(child, predicate);
            if (result) { return result; }
        }
        return null;
    }
    document.getElementById = id => find(document.body, node => node.id === id);
    document.currentScript = { src: `https://example.test/${sport}/2026/my-team.js` };
    const window = {
        location: new URL(`https://example.test/${sport}/index.html`),
        localStorage: {
            getItem: key => values.has(key) ? values.get(key) : null,
            setItem: (key, value) => values.set(key, value),
            removeItem: key => values.delete(key)
        },
        alert: message => { throw new Error(message); }
    };
    vm.runInNewContext(source, {
        window, document, URL, URLSearchParams, navigator: { userAgent: "" },
        fetch: async () => ({ ok: true, json: async () => ({ names: ["Springfield Christian"], aliases: {} }) }),
        console, setTimeout, clearTimeout
    });
    window.iesaMyTeam.open();
    const dialog = document.getElementById("my-team-dialog");
    const search = document.getElementById("my-team-search");
    assert.equal(search.parentNode.hidden, true, "picker is hidden for a saved team");
    const clear = find(dialog, node => node.className === "my-team-clear");
    clear.handlers.click();
    assert.equal(search.parentNode.hidden, false, "clearing reveals the picker");
    assert.equal(document.activeElement, search, "clearing focuses the search");
    await new Promise(resolve => setImmediate(resolve));
    search.value = "Springfield";
    search.handlers.input();
    const option = find(dialog, node => node.className === "my-team-option");
    assert.ok(option, "matching team is available");
    option.handlers.click();
    assert.equal(search.parentNode.hidden, true, "choosing a team hides the picker");
    assert.equal(values.get(storageKey), "Springfield Christian", "choice is saved");
    assert.equal(document.activeElement.className, "my-team-clear", "choosing focuses Clear");
    document.activeElement.handlers.click();
    dialog.open = false;
    window.iesaMyTeam.open();
    assert.equal(search.parentNode.hidden, false, "picker remains visible when reopened without a team");
    assert.equal(document.activeElement, search, "reopening without a team focuses the search");
}

Promise.all([testTeamPicker("girls"), testTeamPicker("boys")]).then(() => {
    console.log("Workflow shortcut and team picker tests passed.");
}).catch(error => {
    console.error(error);
    process.exitCode = 1;
});
