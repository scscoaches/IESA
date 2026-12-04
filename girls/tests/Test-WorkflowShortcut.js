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
        currentScript: { src: "https://example.test/girls/2026/my-team.js?v=17" },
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
console.log("Workflow shortcut tests passed.");
