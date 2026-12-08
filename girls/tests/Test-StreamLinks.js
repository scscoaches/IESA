"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const season = path.join(__dirname, "..", "2026");
const script = fs.readFileSync(path.join(season, "score-cache.js"), "utf8");

class Element {
    constructor(tag) {
        this.tagName = tag;
        this.children = [];
        this.attributes = {};
        this.classList = { add() {} };
        this.open = false;
        this.parentNode = { insertBefore() {} };
    }
    set textContent(value) { this.text = value; this.children = []; }
    get textContent() { return (this.text || "") + this.children.map(child => child.textContent || "").join(""); }
    set innerHTML(value) { this.textContent = value; }
    appendChild(child) { this.children.push(child); return child; }
    append(...children) { children.forEach(child => this.appendChild(child)); }
    insertAdjacentElement() {}
    setAttribute(name, value) { this.attributes[name] = value; }
    addEventListener() {}
    showModal() { this.open = true; }
}

async function openTeam(cache, streams, selected, grade = "7th", teamLinks = {}, overrides = {}, year = 2026) {
    const elements = {};
    for (const id of ["record-dialog", "team-name", "team-record", "score-history", "record-note", "official-scores", "refresh-scores"]) {
        elements[id] = new Element(id);
    }
    const tbody = new Element("tbody");
    const created = [];
    let click;
    const location = new URL(`http://localhost/girls/${year}/7th/`);
    const document = {
        currentScript: { src: "http://localhost/girls/2026/score-cache.js" },
        getElementById: id => elements[id],
        querySelector: () => tbody,
        createElement(tag) { const element = new Element(tag); created.push(element); return element; },
        addEventListener(type, handler) { if (type === "click") { click = handler; } },
        dispatchEvent() {}
    };
    const window = { tournamentData: { grade }, location, iesaScoreCache: cache, iesaTeamLinks: teamLinks,
        iesaNfhsGameOverrides: overrides };
    const fetch = async url => {
        const name = String(url).split("?")[0].split("/").pop();
        return streams[name] ? { ok: true, json: async () => streams[name] } : { ok: false, status: 404 };
    };
    vm.runInNewContext(script, {
        window, document, location, fetch, URL, URLSearchParams, console, Map, Set,
        CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options.detail; } }
    });
    await new Promise(resolve => setImmediate(resolve));
    click({ target: { closest: () => ({ dataset: { team: selected } }) }, stopImmediatePropagation() {} });
    const section = created.find(element => element.attributes["aria-label"] === "Other broadcasts");
    return {
        tbody, section, official: elements["official-scores"], note: elements["record-note"],
        streamLinks: created.filter(element => element.className === "stream-link"),
        selectTeam(team) { click({ target: { closest: () => ({ dataset: { team } }) }, stopImmediatePropagation() {} }); }
    };
}

function descendants(element, tag) {
    return element.children.flatMap(child => typeof child === "string" ? [] :
        (child.tagName === tag ? [child] : []).concat(descendants(child, tag)));
}

async function main() {
    const schoolLinks = await openTeam({ updatedAt: "2026-12-08 13:50", teams: {
        "First School": { record: { wins: 1, losses: 0 }, games: [], sourceUrl: "https://example.test/first" },
        "Second School": { record: { wins: 0, losses: 1 }, games: [], sourceUrl: "https://example.test/second",
            updatedAt: "2026-12-08 14:00" }
    } }, { "nfhs-events.json": { schools: {} }, "hudl-events.json": { schools: {} } }, "First School");
    assert.equal(schoolLinks.official.textContent, "IESA page");
    assert.equal(schoolLinks.official.href, "https://example.test/first");
    assert.equal(schoolLinks.official.attributes["aria-label"], "First School IESA page");
    assert.equal(schoolLinks.note.textContent, "Updated from IESA: 2026-12-08 13:50");
    schoolLinks.selectTeam("Second School");
    assert.equal(schoolLinks.official.textContent, "IESA page");
    assert.equal(schoolLinks.official.href, "https://example.test/second");
    assert.equal(schoolLinks.official.attributes["aria-label"], "Second School IESA page");
    assert.equal(schoolLinks.note.textContent,
        "Checked directly with IESA: 2026-12-08 14:00. Live result is for this browser session only.");

    const nfhs = { schools: { somonauk: [
        { key: "gam9c7cf83120", url: "https://example.test/gam9c7cf83120", label: "Somonauk MS vs. Leland", start: "2026-10-27T21:30:00Z" },
        { key: "gam751d8f5ad8", url: "https://example.test/gam751d8f5ad8", label: "Somonauk MS vs. Leland", start: "2026-10-30T21:30:00Z" }
    ] } };
    for (const grade of ["7th", "8th"]) {
        const cache = { teams: { Somonauk: { record: { wins: 1, losses: 1 }, games: [
            { opponent: "Somonauk def. Leland", score: "19-16" },
            { opponent: "Leland def. Somonauk", score: "19-10" }
        ] } } };
        const result = await openTeam(cache, { "nfhs-events.json": nfhs, "hudl-events.json": { schools: {} } }, "Somonauk", grade);
        const leland = result.tbody.children.filter(row => row.textContent.includes("Leland"));
        assert.equal(leland.length, 2);
        assert.deepEqual(leland.map(row => descendants(row, "a")[0].href.split("/").pop()), ["gam9c7cf83120", "gam751d8f5ad8"]);
        assert.ok(leland.every(row => descendants(row, "a")[0].title.includes("estimated matchup")));
        assert.equal(descendants(result.section, "a").length, 0);
    }

    const cache = { teams: { Alpha: { record: { wins: 1, losses: 0 }, games: [
        { opponent: "Alpha def. Beta", score: "10-5" },
        { opponent: "Alpha vs. Gamma", score: "PENDING" },
        { opponent: "Alpha def. Gamma", score: "12-8" }
    ] } } };
    const streams = { "nfhs-events.json": { schools: { alpha: [
        { key: "one", url: "https://example.test/one", label: "Alpha vs. Beta", start: "2026-10-01T22:00:00Z" },
        { key: "two", url: "https://example.test/two", label: "Alpha vs. Gamma", start: "2026-10-02T22:00:00Z" },
        { key: "three", url: "https://example.test/three", label: "7th Grade Basketball \u00e2\u20ac\u201d Alpha vs. Delta", start: "2026-10-03T22:00:00Z" }
    ] } }, "hudl-events.json": { schools: { Alpha: [
        { key: "tournament", url: "https://example.test/tournament", label: "7th Grade GBB Tournament", team: "Alpha", start: "2026-10-04T22:00:00Z" },
        { key: "zeta", url: "https://example.test/zeta", label: "Alpha vs. Zeta", team: "Alpha", start: "2026-10-05T22:00:00Z" }
    ] } } };
    const result = await openTeam(cache, streams, "Alpha");
    assert.equal(descendants(result.tbody, "a").length, 1);
    assert.equal(descendants(result.tbody, "a")[0].href, "https://example.test/one");
    assert.deepEqual(descendants(result.section, "a").map(link => link.href), ["https://example.test/two", "https://example.test/three", "https://example.test/tournament", "https://example.test/zeta"]);
    assert.match(result.section.textContent, /Oct 2, 2026/);
    assert.equal(descendants(result.section, "a")[0].textContent, "Gamma (Oct 2, 2026)");
    assert.equal(descendants(result.section, "a")[1].textContent, "Delta (Oct 3, 2026)");
    assert.equal(descendants(result.section, "a")[2].textContent, "7th Grade GBB Tournament (Oct 4, 2026)");
    assert.equal(descendants(result.section, "a")[3].textContent, "Zeta (Oct 5, 2026)");
    assert.equal(descendants(result.section, "a")[3].title, "Watch on Hudl");

    const noScores = await openTeam({ teams: {} }, streams, "Alpha");
    assert.equal(descendants(noScores.section, "a").length, 5);
    const otherTeam = await openTeam({ teams: {} }, streams, "Omega");
    assert.equal(descendants(otherTeam.section, "a").length, 0);

    const vandalia = { teams: { Vandalia: { record: { wins: 1, losses: 1 }, games: [
        { opponent: "Vandalia def. Effingham JHS", score: "17-13" },
        { opponent: "Effingham Sacred Heart def. Vandalia", score: "11-9" }
    ] } } };
    const ejhs = { "hudl-events.json": { schools: { Vandalia: [
        { key: "ejhs", url: "https://example.test/ejhs", label: "Vandalia vs. Effingham JHS", start: "2026-10-05T22:00:00Z" }
    ] } }, "nfhs-events.json": { schools: {} } };
    const exact = await openTeam(vandalia, ejhs, "Vandalia");
    assert.equal(descendants(exact.tbody.children[0], "a")[0].href, "https://example.test/ejhs");
    assert.equal(descendants(exact.tbody.children[1], "a").length, 0);
    assert.equal(descendants(exact.section, "a").length, 0);
    const multiple = await openTeam(vandalia, ejhs, "Vandalia", "7th", { Vandalia: {
        nfhs: ["https://example.test/high", "https://example.test/junior"]
    } });
    const visible = multiple.streamLinks.filter(link => !link.hidden);
    assert.deepEqual(visible.map(link => link.href), ["https://example.test/high", "https://example.test/junior"]);
    assert.match(visible[0].attributes["aria-label"], /1 of 2/);
    assert.match(visible[1].attributes["aria-label"], /2 of 2/);
    multiple.selectTeam("Other");
    assert.equal(multiple.streamLinks.filter(link => !link.hidden).length, 0);
    multiple.selectTeam("Vandalia");
    assert.deepEqual(multiple.streamLinks.filter(link => !link.hidden).map(link => link.href),
        ["https://example.test/high", "https://example.test/junior"]);
    const named = await openTeam(vandalia, ejhs, "Vandalia", "7th", { Vandalia: {
        nfhs: ["https://www.nfhsnetwork.com/schools/vandalia-high-school-vandalia-il/basketball/girls/middle-school",
            "https://www.nfhsnetwork.com/schools/vandalia-junior-high-school-vandalia-il"]
    } });
    const namedLinks = named.streamLinks.filter(link => !link.hidden);
    assert.match(namedLinks[0].attributes["aria-label"], /High School/);
    assert.match(namedLinks[1].attributes["aria-label"], /Junior High/);
    const gradeStreams = { "nfhs-events.json": { schools: { "pleasant-plains": [
        { key: "williamsville-7th", url: "https://example.test/7th", label: "7th Grade Boys Basketball — Pleasant Plains Middle School vs. Williamsville Junior High", start: "2026-11-30T23:45:00Z" },
        { key: "williamsville-8th", url: "https://example.test/8th", label: "8th Grade Boys Basketball — Pleasant Plains Middle School vs. Williamsville Junior High", start: "2026-12-01T01:15:00Z" }
    ] } }, "hudl-events.json": { schools: {} } };
    const williamsville = { teams: { Williamsville: { record: { wins: 0, losses: 0 }, games: [
        { opponent: "Pleasant Plains vs. Williamsville", score: "PENDING" }
    ] } } };
    for (const [grade, expectedUrl] of [
        ["7th", "https://example.test/7th"],
        ["8th", "https://example.test/8th"]
    ]) {
        const result = await openTeam(williamsville, gradeStreams, "Williamsville", grade);
        assert.equal(descendants(result.tbody.children[0], "a")[0].href, expectedUrl);
        assert.equal(descendants(result.section, "a").length, 0);
    }
    const newBerlinStreams = { "nfhs-events.json": { schools: { "new-berlin": [
        { key: "gam666fbfef89", url: "https://www.nfhsnetwork.com/events/new-berlin-elementary-school-new-berlin-il/gam666fbfef89",
            label: "Williamsville vs. New Berlin Elem", start: "2026-11-17T23:55:00Z" },
        { key: "gam9c42756d94", url: "https://www.nfhsnetwork.com/events/new-berlin-elementary-school-new-berlin-il/gam9c42756d94",
            label: "Pleasant Plains vs. New Berlin Elem", start: "2027-01-11T23:55:00Z" }
    ] } }, "hudl-events.json": { schools: {} } };
    const newBerlinWilliamsville = await openTeam({ teams: { Williamsville: { record: { wins: 1, losses: 0 }, games: [
        { opponent: "Williamsville def. New Berlin JHS", score: "36-34" }
    ] } } }, newBerlinStreams, "Williamsville", "8th");
    assert.equal(descendants(newBerlinWilliamsville.tbody.children[0], "a")[0].href,
        "https://www.nfhsnetwork.com/events/new-berlin-elementary-school-new-berlin-il/gam666fbfef89");
    assert.equal(descendants(newBerlinWilliamsville.section, "a").length, 0);
    const newBerlinPleasantPlains = await openTeam({ teams: { "Pleasant Plains": { record: { wins: 0, losses: 0 }, games: [
        { opponent: "Pleasant Plains vs. New Berlin JHS", score: "PENDING" }
    ] } } }, newBerlinStreams, "Pleasant Plains", "8th");
    assert.equal(descendants(newBerlinPleasantPlains.tbody.children[0], "a")[0].href,
        "https://www.nfhsnetwork.com/events/new-berlin-elementary-school-new-berlin-il/gam9c42756d94");
    assert.equal(descendants(newBerlinPleasantPlains.section, "a").length, 0);
    const warrensburg = await openTeam({ teams: { "Warrensburg-Latham": { record: { wins: 1, losses: 0 }, games: [
        { opponent: "Warrensburg-Latham def. New Berlin JHS", score: "37-34" }
    ] } } }, { "nfhs-events.json": { schools: { warrensburglatham: [
        { key: "gam458df38c7a", url: "https://www.nfhsnetwork.com/events/new-berlin-high-school-new-berlin-il/gam458df38c7a",
            label: "W'burg-Latham vs. New Berlin", start: "2026-11-02T23:55:00Z" }
    ] } }, "hudl-events.json": { schools: {} } }, "Warrensburg-Latham", "8th");
    assert.equal(descendants(warrensburg.tbody.children[0], "a")[0].href,
        "https://www.nfhsnetwork.com/events/new-berlin-high-school-new-berlin-il/gam458df38c7a");
    assert.equal(descendants(warrensburg.section, "a").length, 0);
    const washingtonStreams = {
        "nfhs-events.json": { schools: { tremont: [
            { key: "washington", url: "https://www.nfhsnetwork.com/events/tremont-high-school-tremont-il/gam2b61beca35",
                label: "Washington Middle School vs. Tremont", start: "2026-10-06T22:25:00Z" },
            { key: "riverdale", url: "https://example.test/riverdale",
                label: "Riverdale Washington vs. Tremont", start: "2026-10-07T22:25:00Z" }
        ] } },
        "hudl-events.json": { schools: { tremont: [
            { key: "hudl-washington", url: "https://example.test/hudl-washington",
                label: "Washington MS vs Tremont", start: "2026-10-08T22:25:00Z" }
        ] } }
    };
    for (const grade of ["7th", "8th"]) {
        const riverdale = await openTeam({ teams: {} }, washingtonStreams, "Riverdale Washington", grade);
        assert.deepEqual(descendants(riverdale.section, "a").map(link => link.href), ["https://example.test/riverdale"]);
        const washington = await openTeam({ teams: {} }, washingtonStreams, "Washington MS", grade);
        assert.deepEqual(descendants(washington.section, "a").map(link => link.href), [
            "https://www.nfhsnetwork.com/events/tremont-high-school-tremont-il/gam2b61beca35",
            "https://example.test/hudl-washington"
        ]);
        const washingtonGame = await openTeam({ teams: { "Washington MS": { record: { wins: 1, losses: 0 }, games: [
            { opponent: "Washington MS def. Tremont", score: "30-20" }
        ] } } }, { "nfhs-events.json": { schools: { tremont: [washingtonStreams["nfhs-events.json"].schools.tremont[0]] } },
            "hudl-events.json": { schools: {} } }, "Washington MS", grade);
        assert.equal(descendants(washingtonGame.tbody, "a")[0].href,
            "https://www.nfhsnetwork.com/events/tremont-high-school-tremont-il/gam2b61beca35");
        const riverdaleGame = await openTeam({ teams: { "Riverdale Washington": { record: { wins: 1, losses: 0 }, games: [
            { opponent: "Riverdale Washington def. Tremont", score: "30-20" }
        ] } } }, { "nfhs-events.json": { schools: { tremont: [washingtonStreams["nfhs-events.json"].schools.tremont[0]] } },
            "hudl-events.json": { schools: {} } }, "Riverdale Washington", grade);
        assert.equal(descendants(riverdaleGame.tbody, "a").length, 0);
        assert.equal(descendants(riverdaleGame.section, "a").length, 0);
        const tremontGame = await openTeam({ teams: { Tremont: { record: { wins: 1, losses: 0 }, games: [
            { opponent: "Tremont def. Riverdale Washington", score: "30-20" }
        ] } } }, { "nfhs-events.json": { schools: { tremont: [washingtonStreams["nfhs-events.json"].schools.tremont[0]] } },
            "hudl-events.json": { schools: {} } }, "Tremont", grade);
        assert.equal(descendants(tremontGame.tbody, "a").length, 0);
        assert.equal(descendants(tremontGame.section, "a")[0].href,
            "https://www.nfhsnetwork.com/events/tremont-high-school-tremont-il/gam2b61beca35");
    }
    const single = await openTeam(vandalia, ejhs, "Vandalia", "7th", { Vandalia: {
        nfhs: "https://example.test/school"
    } });
    assert.deepEqual(single.streamLinks.filter(link => !link.hidden).map(link => link.href), ["https://example.test/school"]);
    const sixthGrade = await openTeam(vandalia, { "nfhs-events.json": { schools: { x: [
        { key: "sixth", url: "https://example.test/sixth", label: "6th Grade Girls Basketball — Vandalia vs. Effingham", start: "2026-10-05" }
    ] } }, "hudl-events.json": { schools: {} } }, "Vandalia");
    assert.equal(descendants(sixthGrade.tbody, "a").length, 0);
    assert.equal(descendants(sixthGrade.section, "a").length, 0);
    const standalone = await openTeam(vandalia, { "nfhs-events.json": { schools: {} }, "hudl-events.json": { schools: { Vandalia: [
        { key: "altamont", url: "https://example.test/altamont", label: "vs Altamont", team: "Vandalia", start: "2026-10-02T22:00:00Z" }
    ] } } }, "Vandalia");
    assert.equal(descendants(standalone.section, "a")[0].textContent, "Altamont (Oct 2, 2026)");

    const config = { window: {} };
    vm.runInNewContext(fs.readFileSync(path.join(season, "team-links.js"), "utf8"), config);
    const overrides = config.window.iesaNfhsGameOverrides;
    const blessedGames = [
        { opponent: "Morrisonville JHS def. Springfield Blessed Sacrament", score: "31-18" },
        { opponent: "Morrisonville JHS def. Springfield Blessed Sacrament", score: "31-19" }
    ];
    const portaGames = [
        { opponent: "Springfield Christian def. Petersburg PORTA JHS", score: "15-7" },
        { opponent: "Springfield Christian def. Petersburg PORTA JHS", score: "32-30" }
    ];
    const christTheKingGames = [
        { opponent: "Springfield Blessed Sacrament def. Springfield Christ the King", score: "29-15" },
        { opponent: "Springfield Blessed Sacrament def. Springfield Christ the King", score: "29-25" }
    ];
    const championship = { opponent: "Springfield Christian vs.Morrisonville JHS", score: "PENDING" };
    const calvary = { opponent: "Morrisonville JHS def. Springfield Calvary", score: "44-14" };
    const southFork = { opponent: "Morrisonville JHS def. Kincaid South Fork", score: "36-8" };
    const team = games => ({ record: { wins: 0, losses: 0 }, games });
    const localScores = { teams: {
        "Morrisonville JHS (Co-op)": team([calvary, ...blessedGames, southFork, championship]),
        "Springfield Blessed Sacrament": team([...blessedGames, ...christTheKingGames]),
        "Springfield Christ the King": team(christTheKingGames),
        "Springfield Christian": team([...portaGames, championship]),
        "Petersburg PORTA JHS": team(portaGames)
    } };
    const localNfhs = { schools: { morrisonville: overrides[2026].map(game => ({
        key: game.key, url: game.url, label: "Middle School Girls Basketball", start: game.start
    })) } };
    const localStreams = { "nfhs-events.json": localNfhs, "hudl-events.json": { schools: {} } };
    const morrisonvilleLinks = await openTeam(localScores, localStreams, "Morrisonville JHS (Co-op)", "8th",
        config.window.iesaTeamLinks, overrides);
    const schools = morrisonvilleLinks.streamLinks.filter(link => !link.hidden);
    assert.equal(schools.length, 2);
    assert.match(schools[0].attributes["aria-label"], /Morrisonville High School/);
    assert.match(schools[1].attributes["aria-label"], /Lincolnwood High School/);
    assert.match(schools[1].href, /lincolnwood-high-school-raymond-il/);
    for (const [team, matchup, score, key] of [
        ["Morrisonville JHS (Co-op)", "Springfield Blessed Sacrament", "31-19", "gam7e6a7bdd65"],
        ["Springfield Blessed Sacrament", "Morrisonville JHS", "31-19", "gam7e6a7bdd65"],
        ["Springfield Blessed Sacrament", "Springfield Christ the King", "29-25", "gam46e423b511"],
        ["Springfield Christ the King", "Springfield Blessed Sacrament", "29-25", "gam46e423b511"],
        ["Morrisonville JHS (Co-op)", "Kincaid South Fork", "36-8", "gam7a9f5fd47d"],
        ["Springfield Christian", "Morrisonville JHS", "PENDING", "game1e1c2b453"],
        ["Morrisonville JHS (Co-op)", "Springfield Christian", "PENDING", "game1e1c2b453"]
    ]) {
        const result = await openTeam(localScores, localStreams, team, "8th", {}, overrides);
        const row = result.tbody.children.find(entry => entry.textContent.includes(matchup) && entry.textContent.includes(score));
        assert.ok(row, `${team}: missing ${matchup} ${score}`);
        assert.ok(descendants(row, "a").some(link => link.href.endsWith("/" + key)), `${team}: missing ${key}`);
        assert.ok(!descendants(result.section, "a").some(link => link.href.endsWith("/" + key)));
        if (score === "31-19" || score === "29-25") {
            const earlier = result.tbody.children.find(entry => entry.textContent.includes(matchup) && entry !== row);
            assert.ok(earlier && !descendants(earlier, "a").some(link => link.href.endsWith("/" + key)));
        }
    }
    for (const teamName of ["Springfield Christian", "Petersburg PORTA JHS"]) {
        const porta = await openTeam(localScores, localStreams, teamName, "8th", {}, overrides);
        assert.ok(!descendants(porta.tbody, "a").some(link => /gam46e423b511|gam7e6a7bdd65/.test(link.href)));
        assert.ok(!descendants(porta.section, "a").some(link => /gam46e423b511|gam7e6a7bdd65/.test(link.href)));
    }
    const knoxvilleSemi = { opponent: "Knoxville JHS def. Brimfield", score: "36-16" };
    const illiniSemi = { opponent: "Glasford Illini Bluffs def. Williamsfield", score: "34-22" };
    const knoxvilleFinal = { opponent: "Glasford Illini Bluffs vs.Knoxville JHS", score: "PENDING" };
    const bartonville = { opponent: "Glasford Illini Bluffs def. Bartonville GS", score: "41-3" };
    const elmwoodEarlier = { opponent: "Williamsfield def. Elmwood", score: "21-16" };
    const elmwoodRegional = { opponent: "Williamsfield def. Elmwood", score: "26-15" };
    const valleyEarlier = { opponent: "Brimfield def. London Mills Valley", score: "15-13" };
    const valleyRegional = { opponent: "Brimfield def. London Mills Valley", score: "29-27" };
    const knoxvilleScores = { teams: {
        "Knoxville JHS": team([knoxvilleSemi, knoxvilleFinal]),
        Brimfield: team([valleyEarlier, valleyRegional, knoxvilleSemi]),
        "Glasford Illini Bluffs": team([bartonville, illiniSemi, knoxvilleFinal]),
        "Bartonville GS": team([bartonville]),
        "Williamsfield (Co-op)": team([elmwoodEarlier, elmwoodRegional, illiniSemi]),
        Elmwood: team([elmwoodEarlier, elmwoodRegional]),
        "London Mills Valley (Co-op)": team([valleyEarlier, valleyRegional])
    } };
    for (const [teamName, matchup, score, key] of [
        ["Knoxville JHS", "Brimfield", "36-16", "gamc2e5a168f6"],
        ["Brimfield", "Knoxville JHS", "36-16", "gamc2e5a168f6"],
        ["Glasford Illini Bluffs", "Williamsfield", "34-22", "gamc2e5a168f6"],
        ["Williamsfield (Co-op)", "Glasford Illini Bluffs", "34-22", "gamc2e5a168f6"],
        ["Glasford Illini Bluffs", "Knoxville JHS", "PENDING", "gam338e33c3a8"],
        ["Knoxville JHS", "Glasford Illini Bluffs", "PENDING", "gam338e33c3a8"],
        ["Glasford Illini Bluffs", "Bartonville GS", "41-3", "gamf3afd8fbee"],
        ["Bartonville GS", "Glasford Illini Bluffs", "41-3", "gamf3afd8fbee"],
        ["Williamsfield (Co-op)", "Elmwood", "26-15", "gamf3afd8fbee"],
        ["Elmwood", "Williamsfield", "26-15", "gamf3afd8fbee"],
        ["Brimfield", "London Mills Valley", "29-27", "gamf3afd8fbee"],
        ["London Mills Valley (Co-op)", "Brimfield", "29-27", "gamf3afd8fbee"]
    ]) {
        const result = await openTeam(knoxvilleScores, localStreams, teamName, "8th", {}, overrides);
        const row = result.tbody.children.find(entry => entry.textContent.includes(matchup) && entry.textContent.includes(score));
        assert.ok(row && descendants(row, "a").some(link => link.href.endsWith("/" + key)), `${teamName}: missing ${key}`);
        assert.ok(!descendants(result.section, "a").some(link => link.href.endsWith("/" + key)));
        if (score === "26-15" || score === "29-27") {
            const earlier = result.tbody.children.find(entry => entry.textContent.includes(matchup) && entry !== row);
            assert.ok(earlier && !descendants(earlier, "a").some(link => link.href.endsWith("/" + key)));
        }
        const seventhResult = await openTeam(knoxvilleScores, localStreams, teamName, "7th", {}, overrides);
        assert.ok(!descendants(seventhResult.tbody, "a").some(link => link.href.endsWith("/" + key)));
        assert.ok(!descendants(seventhResult.section, "a").some(link => link.href.endsWith("/" + key)));
    }
    const pendingValley = await openTeam({ teams: { "London Mills Valley (Co-op)": team([
        valleyEarlier, { opponent: "London Mills Valley vs.Brimfield", score: "PENDING" }
    ]) } }, localStreams, "London Mills Valley (Co-op)", "8th", {}, overrides);
    assert.ok(!descendants(pendingValley.tbody, "a").some(link => link.href.endsWith("/gamf3afd8fbee")));
    const seventh = await openTeam(localScores, localStreams, "Springfield Blessed Sacrament", "7th", {}, overrides);
    assert.ok(!descendants(seventh.tbody, "a").some(link => link.href.includes("gam46e423b511")));
    assert.ok(!descendants(seventh.section, "a").some(link => link.href.includes("gam46e423b511")));
    const genericCard = { "nfhs-events.json": { schools: { morrisonville: [{
        key: "gam7e6a7bdd65", url: "https://example.test/gam7e6a7bdd65",
        label: "Morrisonville vs. Springfield Blessed Sacrament", start: "2026-12-01T23:55:00Z"
    }] } }, "hudl-events.json": { schools: {} } };
    const seventhGeneric = await openTeam(localScores, genericCard, "Morrisonville JHS (Co-op)", "7th", {}, overrides);
    assert.ok(!descendants(seventhGeneric.tbody, "a").some(link => link.href.includes("gam7e6a7bdd65")));
    assert.ok(!descendants(seventhGeneric.section, "a").some(link => link.href.includes("gam7e6a7bdd65")));
    const anotherSeason = await openTeam(localScores, { "nfhs-events.json": { schools: {} }, "hudl-events.json": { schools: {} } },
        "Morrisonville JHS (Co-op)", "8th", {}, overrides, 2027);
    assert.ok(!descendants(anotherSeason.tbody, "a").some(link => link.href.includes("gam7e6a7bdd65")));
    assert.ok(!descendants(anotherSeason.section, "a").some(link => link.href.includes("gam7e6a7bdd65")));
    genericCard["nfhs-events.json"].schools.morrisonville.push({
        key: "another", url: "https://example.test/another",
        label: "Morrisonville vs. Springfield Blessed Sacrament", start: "2026-10-01T22:00:00Z"
    });
    const competing = await openTeam(localScores, genericCard, "Morrisonville JHS (Co-op)", "8th", {}, overrides);
    const regional = competing.tbody.children.find(row => row.textContent.includes("Blessed Sacrament") && row.textContent.includes("31-19"));
    const earlier = competing.tbody.children.find(row => row.textContent.includes("Blessed Sacrament") && row.textContent.includes("31-18"));
    assert.ok(descendants(regional, "a").some(link => link.href.endsWith("/gam7e6a7bdd65")));
    assert.equal(descendants(earlier, "a").length, 0);
    assert.ok(descendants(competing.section, "a").some(link => link.href.endsWith("/another")));
    for (const grade of ["7th", "8th"]) {
        const scores = grade === "8th" ? localScores : { teams: {
            "Morrisonville JHS (Co-op)": team([{ opponent: calvary.opponent, score: "18-15" }])
        } };
        const result = await openTeam(scores, localStreams, "Morrisonville JHS (Co-op)", grade, {}, overrides);
        const row = result.tbody.children.find(entry => entry.textContent.includes("Springfield Calvary"));
        assert.ok(descendants(row, "a").some(link => link.href.endsWith("/gam8eb9f7e9d7")));
        assert.ok(!descendants(result.section, "a").some(link => link.href.endsWith("/gam8eb9f7e9d7")));
    }
    const updatedScores = JSON.parse(JSON.stringify(localScores));
    const final = updatedScores.teams["Springfield Christian"].games.find(game =>
        game.opponent === "Springfield Christian vs.Morrisonville JHS");
    final.opponent = "Springfield Christian def. Morrisonville JHS";
    final.score = "33-22";
    const afterFinal = await openTeam(updatedScores, { "nfhs-events.json": { schools: {} }, "hudl-events.json": { schools: {} } },
        "Springfield Christian", "8th", {}, overrides);
    const finalRow = afterFinal.tbody.children.find(row => row.textContent.includes("Morrisonville") && row.textContent.includes("33-22"));
    assert.ok(descendants(finalRow, "a").some(link => link.href.endsWith("/game1e1c2b453")));
    console.log("Stream link tests passed.");
}

main().catch(error => { console.error(error); process.exitCode = 1; });
