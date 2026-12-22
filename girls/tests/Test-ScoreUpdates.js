"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "2026", "score-updates.js"), "utf8");

class Element {
    constructor() {
        this.children = [];
        this.attributes = {};
        this.listeners = {};
        this.classes = new Set();
        this.classList = {
            toggle: (name, enabled) => enabled ? this.classes.add(name) : this.classes.delete(name)
        };
    }

    set textContent(value) { this.text = String(value); this.children = []; }
    get textContent() { return (this.text || "") + this.children.map(child => child.textContent).join(""); }
    replaceChildren(...children) { this.text = ""; this.children = children; }
    appendChild(child) { this.children.push(child); return child; }
    setAttribute(name, value) { this.attributes[name] = value; }
    addEventListener(type, listener) { this.listeners[type] = listener; }
    showModal() { this.open = true; }
    close() {
        this.open = false;
        if (this.listeners.close) { this.listeners.close(); }
    }
}

function stamp(value) {
    const date = new Date(value);
    const pad = number => String(number).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function load(lastSeen, changeAt) {
    const pathname = "/girls/2026/7th/index.html";
    const key = "iesa-updates-seen:" + pathname;
    let stored = lastSeen === null ? null : String(lastSeen);
    const elements = {
        "updates-button": new Element(),
        "updates-dialog": new Element(),
        "updates-summary": new Element(),
        "updates-window": new Element(),
        "close-updates": new Element()
    };
    const tbody = new Element();
    const document = {
        getElementById: id => elements[id],
        querySelector: () => tbody,
        createElement: () => new Element()
    };
    const window = {
        location: { pathname },
        localStorage: {
            getItem: name => name === key ? stored : null,
            setItem: (name, value) => { if (name === key) { stored = value; } }
        },
        iesaScoreCache: {
            updatedAt: stamp(Date.now()),
            updatedGames: [{
                team: "Alpha",
                opponent: "Alpha def. Beta",
                score: "10-5",
                firstSeenAt: stamp(changeAt),
                sourceUrl: "https://example.test/alpha"
            }]
        }
    };

    vm.runInNewContext(source, { window, document });
    return { elements, key, getStored: () => stored };
}

const now = Date.now();
const changeAt = now - 3 * 60 * 60 * 1000;
const returning = load(now - 4 * 60 * 60 * 1000, changeAt);
const controls = returning.elements["updates-window"];
assert.ok(controls.children.some(option => option.textContent === "New for you"));
const priorSeen = Number(returning.getStored());
returning.elements["updates-button"].listeners.click();
assert.ok(controls.children.some(option => option.textContent === "New for you"),
    "keep the list visible while the dialog is open");
returning.elements["close-updates"].listeners.click();
assert.ok(!controls.children.some(option => option.textContent === "New for you"),
    "remove the read list when the dialog closes");
assert.match(returning.elements["updates-button"].attributes["aria-label"], /no unread score updates/);
assert.match(returning.elements["updates-button"].textContent, /Scores \(0\)/);
assert.ok(Number(returning.getStored()) > priorSeen, "persist the read receipt");

const firstVisit = load(null, changeAt);
assert.ok(!firstVisit.elements["updates-window"].children.some(option => option.textContent === "New for you"),
    "omit the new-for-you window on a first visit");
firstVisit.elements["updates-button"].listeners.click();
firstVisit.elements["close-updates"].listeners.click();
assert.ok(Number(firstVisit.getStored()) > 0, "save the first read receipt");

const oldReturning = load(now - 30 * 24 * 60 * 60 * 1000, now - 10 * 24 * 60 * 60 * 1000);
assert.doesNotMatch(oldReturning.elements["updates-button"].attributes["aria-label"],
    /[1-9]\d* new since your last visit/, "old retained scores do not create a new-for-you badge");

console.log("Score update read-receipt tests passed.");
