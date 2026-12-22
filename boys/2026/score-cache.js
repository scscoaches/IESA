(function () {
    "use strict";

    var grade = window.tournamentData.grade === "7th" ? "7th" : "8th";
    // Per-class files sit beside the page's class folder; shared 2026 assets
    // (icons, stream links, the live lookup) are found from this script's URL,
    // so pages for other classes (2026/<class>/<grade>/) work too.
    var shared = new URL(".", document.currentScript.src);
    // The live season's folder (/<year>/, also under a GitHub Pages prefix) holds
    // the season-wide stream-link files.
    var seasonBase = new URL((window.location.pathname.match(/^(.*?\/\d{4}\/)/) || [null, "../"])[1], window.location.href);
    // Strength of schedule (Update-Strength.ps1) exists once a class has been rated.
    var strengthAvailable = true;
    // "Bigger" opponents are the classes above this page's class.
    var biggerLabel = { "1A": "vs 2A-4A", "2A": "vs 3A/4A", "3A": "vs 4A", "4A": "" }[window.tournamentData.className || "2A"];
    var cacheUrl = "../scores-" + grade + ".json";
    var dialog = document.getElementById("record-dialog");
    var name = document.getElementById("team-name");
    var record = document.getElementById("team-record");
    var body = document.querySelector("#score-history tbody");
    var note = document.getElementById("record-note");
    var official = document.getElementById("official-scores");
    var refresh = document.getElementById("refresh-scores");
    var cache = window.iesaScoreCache || { teams: {} };
    var cacheLoaded = Boolean(window.iesaScoreCache);
    var selected;
    var strength = null;
    var strengthNote = document.createElement("div");
    strengthNote.className = "strength-note";
    strengthNote.hidden = true;
    // The school's all-time stats sit right-aligned on the record line.
    var recordLine = document.createElement("div");
    recordLine.className = "record-line";
    record.parentNode.insertBefore(recordLine, record);
    recordLine.appendChild(record);
    var allTime = document.createElement("button");
    allTime.type = "button";
    allTime.className = "team-all-time";
    allTime.textContent = "\uD83C\uDFC6 School history";
    allTime.hidden = true;
    allTime.addEventListener("click", function () {
        if (selected && window.iesaMyTeam) { window.iesaMyTeam.openHistory(selected); }
    });
    recordLine.appendChild(allTime);
    var teamMap = document.createElement("button");
    teamMap.type = "button";
    teamMap.className = "team-all-time team-map";
    teamMap.textContent = "Map";
    teamMap.hidden = true;
    teamMap.addEventListener("click", function () {
        if (selected && window.iesaOpenTeamMap) { window.iesaOpenTeamMap(selected); }
    });
    recordLine.appendChild(teamMap);
    recordLine.insertAdjacentElement("afterend", strengthNote);
    // Only the schedule scrolls; the team name, strength card, close button and Update stay visible.
    var scrollArea = document.createElement("div");
    scrollArea.className = "record-scroll";
    strengthNote.insertAdjacentElement("afterend", scrollArea);
    scrollArea.appendChild(document.getElementById("score-history"));
    var otherBroadcasts = document.createElement("section");
    otherBroadcasts.setAttribute("aria-label", "Other broadcasts");
    scrollArea.appendChild(otherBroadcasts);

    official.onclick = null;

    // Each link is inserted directly after the IESA link, so build them in reverse.
    var streamLabels = { nfhs: "NFHS Network", youtube: "YouTube", hudl: "Hudl" };
    function createStreamLink(kind) {
        var link = document.createElement("a");
        link.className = "stream-link";
        link.target = "_blank";
        link.rel = "noopener";
        link.hidden = true;
        var label = streamLabels[kind];
        var icon = document.createElement("img");
        icon.src = new URL("icons/" + kind + ".svg", shared).href;
        icon.alt = "";
        link.title = label;
        link.appendChild(icon);
        return link;
    }
    var streamLinks = ["hudl", "youtube", "nfhs"].map(function (kind) {
        var link = createStreamLink(kind);
        official.insertAdjacentElement("afterend", link);
        return { kind: kind, label: streamLabels[kind], links: [link] };
    });

    function schoolLinkInfo(url) {
        var slug = String(url).match(/\/schools\/([^/?#]+)/);
        if (!slug) { return null; }
        var parts = slug[1].match(/^(.*?)-(junior-high|jr-high|middle-school|high-school)(?:-|$)/);
        if (!parts) { return null; }
        var type = /^(junior-high|jr-high)$/.test(parts[2]) ? "Junior High" :
            parts[2] === "middle-school" ? "Middle School" : "High School";
        var school = parts[1].split("-").map(function (word) {
            return word.charAt(0).toUpperCase() + word.slice(1);
        }).join(" ");
        return { type: type, name: school + " " + type };
    }

    function showStreamLinks() {
        var links = (window.iesaTeamLinks || {})[selected] || {};
        streamLinks.forEach(function (entry) {
            var urls = [].concat(links[entry.kind] || []).filter(Boolean);
            var schools = urls.map(schoolLinkInfo);
            while (entry.links.length < urls.length) {
                var link = createStreamLink(entry.kind);
                entry.links[entry.links.length - 1].insertAdjacentElement("afterend", link);
                entry.links.push(link);
            }
            entry.links.forEach(function (link, index) {
                link.hidden = !urls[index];
                link.href = urls[index] || "#";
                var label = entry.label;
                if (urls.length > 1) {
                    var school = schools[index];
                    var description = school && (schools.filter(function (other) {
                        return other && other.type === school.type;
                    }).length > 1 ? school.name : school.type);
                    label += " (" + (description || ((index + 1) + " of " + urls.length)) + ")";
                }
                link.title = label;
                link.setAttribute("aria-label", selected + " on " + label);
            });
        });
    }

    function isPending(game) {
        return !game.score || String(game.score).toUpperCase() === "PENDING";
    }

    // NFHS game cards use short school names ("Sangamon Valley vs. Morrisonville"),
    // so a card matches a score row when each card side's words appear in one team.
    // Hudl games are published in the same shape, labelled with the bracket name.
    var streamKinds = [
        { kind: "nfhs", label: "NFHS Network", file: new URL("nfhs-events.json", seasonBase).href },
        { kind: "hudl", label: "Hudl", file: new URL("hudl-events.json", seasonBase).href }
    ];
    var streamGames = {};
    var genericWords = /\b(?:middle|school|schools|jr|junior|high|jhs|ms|gs|hs|grade|co ?op|elem|elementary|the|and)\b/g;

    function nameWords(text) {
        return String(text).toLowerCase().replace(/\bw['’]burg\b/g, "warrensburg").replace(/[^a-z0-9]+/g, " ")
            .replace(genericWords, " ").split(" ").filter(Boolean);
    }

    function sideMatches(side, words) {
        // Washington MS and Riverdale Washington are different schools.
        if (side.length === 1 && side[0] === "washington" && words.indexOf("riverdale") >= 0) { return false; }
        return side.length > 0 && side.every(function (word) { return words.indexOf(word) >= 0; });
    }

    async function loadStreamGames(source) {
        try {
            var response = await fetch(source.file + "?v=" + Date.now(), { cache: "no-store" });
            if (!response.ok) { throw new Error("HTTP " + response.status); }
            var loaded = await response.json();
            var seen = {};
            var games = [];
            var season = seasonBase.pathname.match(/\/(\d{4})\/$/);
            var overrides = source.kind === "nfhs" && season && window.iesaNfhsGameOverrides
                ? (window.iesaNfhsGameOverrides[season[1]] || []) : [];
            var collections = [overrides].concat(Object.keys(loaded.schools || {}).map(function (school) {
                return loaded.schools[school] || [];
            }));
            collections.forEach(function (collection, collectionIndex) {
                [].concat(collection).forEach(function (game) {
                    if (!game || !game.key || !game.url || (collectionIndex !== 0 && seen[game.key])) { return; }
                    if (collectionIndex === 0) { seen[game.key] = true; }
                    if (/\b6th\b/i.test(game.label) && !/\b(?:7th|8th)\b/i.test(game.label)) { return; }
                    var eventGrades = String(game.label).match(/\b(?:7th|8th)\b/gi) || [];
                    if (eventGrades.length && !eventGrades.some(function (eventGrade) {
                        return eventGrade.toLowerCase() === grade.toLowerCase();
                    })) { return; }
                    // Tournament streams prefix the matchup: "2026 ... Championship — A vs. B".
                    var sides = String(game.label).split(/\s+(?:[\u2014\u2013]|\u00e2\u20ac[\u201c\u201d]|\u00e2\u0080[\u0093\u0094])\s+/).pop().split(/\s+vs\.?\s+/i);
                    if (sides.length !== 2 && !game.team) { return; }
                    seen[game.key] = true;
                    games.push({ url: game.url, label: game.label, start: game.start, team: game.team, matchScore: game.matchScore, names: sides,
                        sides: sides.length === 2 ? sides.map(nameWords) : [] });
                });
            });
            streamGames[source.kind] = games;
            if (selected && dialog.open) { showSelectedTeam(); }
        } catch (error) {
            delete streamGames[source.kind];
            console.warn("Could not load " + source.label + " broadcasts:", error);
        }
    }

    function opponentName(matchup, ownWords) {
        var sides = matchupSides(matchup, ownWords);
        return sides ? sides.opponent : null;
    }

    function matchupSides(matchup, ownWords) {
        var text = String(matchup);
        var parts = text.split(/\s+(?:def\.|vs\.)\s*/i);
        if (parts.length !== 2) { return null; }
        var own = selected.replace(/\s+\(Co-?op\)$/i, "").trim().toLowerCase();
        var index = parts.findIndex(function (part) { return part.trim().toLowerCase() === own; });
        if (index < 0) {
            index = parts.findIndex(function (part) { return sideMatches(nameWords(part), ownWords); });
        }
        if (index < 0) { return null; }
        return { ownFirst: index === 0, decided: /\sdef\.\s/i.test(text), opponent: parts[1 - index].trim() };
    }

    // "def. Ramsey" / "lost to Westville JHS" / "vs. Litchfield" for narrow screens.
    function shortMatchup(matchup) {
        var sides = matchupSides(matchup, nameWords(selected));
        if (!sides) { return matchup; }
        if (!sides.decided) { return "vs. " + sides.opponent; }
        return (sides.ownFirst ? "def. " : "lost to ") + sides.opponent;
    }

    // Weekly, unofficial strength of schedule from Update-Strength.ps1.
    async function loadStrength() {
        if (!strengthAvailable) { return; }
        try {
            var response = await fetch("../strength-" + grade + ".json?v=" + Date.now(), { cache: "no-store" });
            if (!response.ok) { return; }
            strength = await response.json();
            if (selected && dialog.open) { showSelectedTeam(); }
        } catch (error) {
            strength = null;
        }
    }

    function ordinal(n) {
        var suffixes = ["th", "st", "nd", "rd"];
        var v = n % 100;
        return n + (suffixes[(v - 20) % 10] || suffixes[v] || suffixes[0]);
    }

    function showStrength() {
        var entry = strength && strength.teams && strength.teams[selected];
        strengthNote.hidden = !entry;
        if (!entry) { return; }
        strengthNote.innerHTML = "";

        var head = el("div", "sos-head");
        head.appendChild(el("span", "sos-title", "Strength of schedule"));
        var rank = el("span", "sos-rank", ordinal(entry.rank) + " of " + entry.of);
        rank.title = "Rank among regional teams (1st = toughest)";
        head.appendChild(rank);
        strengthNote.appendChild(head);
        if (entry.ratedGames < 4) {
            strengthNote.appendChild(el("div", "sos-sub", "Early season, few games rated"));
        }

        var hasOwp = entry.opponentsWinPct !== null && entry.opponentsWinPct !== undefined;
        var bigger = entry.vsBigger.wins + entry.vsBigger.losses;
        var stats = el("div", "sos-stats");
        stats.appendChild(stat(hasOwp ? entry.opponentsWinPct.toFixed(3).replace(/^0/, "") : "—",
            "Opp. win %", entry.ratedGames + (entry.ratedGames === 1 ? " game" : " games")));
        if (biggerLabel) {
            stats.appendChild(stat(bigger ? entry.vsBigger.wins + "-" + entry.vsBigger.losses : "—",
                biggerLabel, bigger ? "" : "none played"));
        }
        stats.appendChild(stat(String(entry.qualityWins || 0), "Quality wins", "over .500 teams"));
        strengthNote.appendChild(stats);

        var classes = ["1A", "2A", "3A", "4A", "other"];
        var total = classes.reduce(function (sum, c) { return sum + (entry.mix[c] || 0); }, 0);
        if (total) {
            var bar = el("div", "sos-bar");
            bar.setAttribute("role", "img");
            var labels = [];
            classes.forEach(function (c) {
                var n = entry.mix[c] || 0;
                if (!n) { return; }
                var label = c === "other" ? "Other" : c;
                var seg = el("span", "sos-seg sos-" + c.toLowerCase(), label + "-" + n);
                seg.style.flexGrow = n;
                seg.title = label + ": " + n + (n === 1 ? " game" : " games");
                bar.appendChild(seg);
                labels.push(label + " " + n);
            });
            bar.setAttribute("aria-label", "Schedule by class: " + labels.join(", "));
            strengthNote.appendChild(el("div", "sos-label", total + (total === 1 ? " game" : " games")));
            strengthNote.appendChild(bar);
        }
    }

    function el(tag, className, text) {
        var node = document.createElement(tag);
        if (className) { node.className = className; }
        if (text !== undefined) { node.textContent = text; }
        return node;
    }

    function stat(value, label, note) {
        var box = el("div", "sos-stat");
        box.appendChild(el("b", "", value));
        box.appendChild(el("span", "", label));
        if (note) { box.appendChild(el("small", "", note)); }
        return box;
    }

    function opponentTag(game) {
        if (!strength || !strength.opponents) { return ""; }
        var name = opponentName(game.opponent, nameWords(selected));
        var info = name && strength.opponents[name.replace(/\((?:Host Info|Host|Co-?op|NON-COMPETITOR)\)/gi, "").replace(/\s+/g, " ").trim().toLowerCase()];
        if (!info) { return ""; }
        var bits = [];
        if (info.class) { bits.push(info.class); }
        if (info.wins !== undefined && info.wins !== null) { bits.push(info.wins + "-" + info.losses); }
        return bits.join(" · ");
    }

    function streamLinksFor(games) {
        var links = new Map();
        var ownWords = nameWords(selected);
        var opponentNames = games.map(function (game) { return opponentName(game.opponent, ownWords); });
        var opponents = opponentNames.map(function (name) { return name === null ? null : nameWords(name); });
        streamKinds.forEach(function (source) {
            var cards = streamGames[source.kind];
            if (!cards || !cards.length) { return; }
            var candidates = opponents.map(function (opponent, index) {
                if (!opponent || !opponent.length) { return []; }
                return cards.filter(function (card) {
                    if (card.matchScore && card.matchScore !== String(games[index].score || "").trim()) { return false; }
                    if (card.sides.length !== 2) { return false; }
                    return (sideMatches(card.sides[0], ownWords) && sideMatches(card.sides[1], opponent)) ||
                        (sideMatches(card.sides[1], ownWords) && sideMatches(card.sides[0], opponent));
                });
            });
            candidates.forEach(function (list, index) {
                list.filter(function (card) { return card.matchScore; }).forEach(function (card) {
                    if (candidates.filter(function (other) { return other.indexOf(card) >= 0; }).length !== 1) { return; }
                    if (!links.has(games[index])) { links.set(games[index], []); }
                    links.get(games[index]).push({ url: card.url, source: source });
                });
            });
            candidates = candidates.map(function (list) {
                return list.filter(function (card) { return !card.matchScore; });
            });
            function exactName(name) {
                return String(name).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
            }
            function exactOpponent(card, name) {
                return name && ((sideMatches(card.sides[0], ownWords) && exactName(card.names[1]) === exactName(name)) ||
                    (sideMatches(card.sides[1], ownWords) && exactName(card.names[0]) === exactName(name)));
            }
            var exactCards = new Set();
            candidates.forEach(function (list, index) {
                list.forEach(function (card) {
                    if (exactOpponent(card, opponentNames[index])) { exactCards.add(card); }
                });
            });
            candidates = candidates.map(function (list, index) {
                return list.filter(function (card) {
                    return !exactCards.has(card) || exactOpponent(card, opponentNames[index]);
                });
            });
            candidates.forEach(function (list, index) {
                if (list.length !== 1) { return; }
                if (candidates.filter(function (other) { return other.indexOf(list[0]) >= 0; }).length !== 1) { return; }
                if (!links.has(games[index])) { links.set(games[index], []); }
                links.get(games[index]).push({ url: list[0].url, source: source });
            });
            candidates.forEach(function (list, index) {
                if (!list.length) { return; }
                var matchingRows = [];
                var overlappingRows = [];
                candidates.forEach(function (other, otherIndex) {
                    if (other.some(function (card) { return list.indexOf(card) >= 0; })) {
                        overlappingRows.push(otherIndex);
                        if (other.length === list.length && other.every(function (card) { return list.indexOf(card) >= 0; })) {
                            matchingRows.push(otherIndex);
                        }
                    }
                });
                if (matchingRows.length < 2 || matchingRows[0] !== index ||
                    matchingRows.length !== overlappingRows.length || matchingRows.length !== list.length ||
                    list.some(function (card) { return !card.start || isNaN(new Date(card.start).getTime()); })) { return; }
                var sorted = list.slice().sort(function (a, b) { return new Date(a.start) - new Date(b.start); });
                matchingRows.forEach(function (row, position) {
                    if (!links.has(games[row])) { links.set(games[row], []); }
                    links.get(games[row]).push({ url: sorted[position].url, source: source, estimated: true });
                });
            });
        });
        return links;
    }

    function showOtherBroadcasts(watchLinks) {
        otherBroadcasts.textContent = "";
        var linked = new Set();
        watchLinks.forEach(function (entries) {
            entries.forEach(function (entry) { linked.add(entry.url); });
        });
        var ownWords = nameWords(selected);
        var broadcasts = [];
        streamKinds.forEach(function (source) {
            (streamGames[source.kind] || []).forEach(function (game) {
                if (!linked.has(game.url) && (game.team === selected ||
                    game.sides.some(function (side) { return sideMatches(side, ownWords); }))) {
                    broadcasts.push({ game: game, source: source });
                }
            });
        });
        if (!broadcasts.length) { return; }
        broadcasts.sort(function (a, b) { return String(a.game.start || "").localeCompare(String(b.game.start || "")); });
        otherBroadcasts.appendChild(el("p", "", "Other broadcasts (not matched to a score):"));
        var list = document.createElement("ul");
        broadcasts.forEach(function (entry) {
            var item = document.createElement("li");
            var link = document.createElement("a");
            var date = new Date(entry.game.start);
            var when = isNaN(date.getTime()) ? "Date unavailable" : date.toLocaleDateString("en-US", {
                year: "numeric", month: "short", day: "numeric", timeZone: "America/Chicago"
            });
            link.href = entry.game.url;
            link.target = "_blank";
            link.rel = "noopener";
            var title = entry.game.label;
            if (entry.game.sides.length === 2) {
                var ownSide = entry.game.sides.findIndex(function (side) { return sideMatches(side, ownWords); });
                if (ownSide >= 0) { title = entry.game.names[1 - ownSide].trim(); }
            }
            link.textContent = title.replace(/^vs\.?\s+/i, "") + " (" + when + ")";
            link.title = "Watch on " + entry.source.label;
            link.setAttribute("aria-label", link.textContent + " on " + entry.source.label);
            item.appendChild(link);
            list.appendChild(item);
        });
        otherBroadcasts.appendChild(list);
    }

    // Show the most recently posted scores first. Only games whose score changed
    // since tracking began carry a timestamp, so games without one keep IESA's
    // schedule order below them, and unplayed games stay at the bottom.
    function orderGames(games) {
        if (!games || !games.length) {
            return [{ opponent: "No IESA contests posted", score: "PENDING" }];
        }
        var changes = window.iesaScoreChanges;
        return games.map(function (game, index) {
            var postedAt = changes && !isPending(game)
                ? changes.postedAt(selected, game.opponent)
                : null;
            return { game: game, index: index, postedAt: postedAt };
        }).map(function (entry) {
            // 0 = scored before change tracking began, so oldest of all;
            // 1 = scored during tracking, ordered by its own timestamp;
            // 2 = not yet played.
            entry.tier = isPending(entry.game) ? 2 : (entry.postedAt === null ? 0 : 1);
            return entry;
        }).sort(function (a, b) {
            if (a.tier !== b.tier) { return a.tier - b.tier; }
            if (a.tier === 1) { return a.postedAt - b.postedAt || a.index - b.index; }
            return a.index - b.index;
        }).map(function (entry) {
            return entry.game;
        });
    }

    // The link to the school's history; my-team.js owns that dialog.
    function showAllTime() {
        allTime.hidden = !(window.iesaMyTeam && window.iesaMyTeam.openHistory && selected);
        teamMap.hidden = !(window.iesaOpenTeamMap && selected);
    }

    function showSelectedTeam() {
        var team = cache.teams[selected];
        name.textContent = selected;
        showAllTime();
        body.innerHTML = "";
        otherBroadcasts.textContent = "";
        showStreamLinks();
        showStrength();
        if (!cacheLoaded) {
            record.textContent = "Loading latest IESA score cache...";
            note.textContent = "Retrieving the most recent overnight IESA update.";
            official.hidden = true;
            showOtherBroadcasts(new Map());
            return;
        }
        if (!team) {
            record.textContent = "IESA record unavailable";
            note.textContent = "No official IESA school match is available in the latest nightly score cache.";
            official.hidden = true;
            showOtherBroadcasts(new Map());
            return;
        }

        record.textContent = "IESA record: " + team.record.wins + "-" + team.record.losses;
        var ordered = orderGames(team.games);
        var watchLinks = streamLinksFor(team.games || []);
        showOtherBroadcasts(watchLinks);
        ordered.forEach(function (game) {
            var row = document.createElement("tr");
            var opponent = document.createElement("td");
            var score = document.createElement("td");
            var matchup = document.createElement("span");
            matchup.className = "matchup";
            var full = document.createElement("span");
            full.className = "matchup-full";
            full.textContent = game.opponent;
            var brief = document.createElement("span");
            brief.className = "matchup-short";
            brief.textContent = shortMatchup(game.opponent);
            matchup.appendChild(full);
            matchup.appendChild(brief);
            opponent.appendChild(matchup);
            var tagText = opponentTag(game);
            if (tagText) {
                opponent.classList.add("has-tag");
                var tag = document.createElement("span");
                tag.className = "opponent-tag";
                tag.title = "Opponent's IESA class and record (weekly)";
                tag.textContent = tagText;
                opponent.appendChild(tag);
            }
            score.textContent = game.score;
            score.className = "score-cell";
            var changes = window.iesaScoreChanges;
            if (changes && changes.isRecent(selected, game.opponent, 24)) {
                row.className = "recent-score";
            }
            row.appendChild(opponent);
            row.appendChild(score);
            if (watchLinks.size) {
                var watch = document.createElement("td");
                watch.className = "stream-cell";
                (watchLinks.get(game) || []).forEach(function (entry) {
                    var link = document.createElement("a");
                    link.href = entry.url;
                    link.target = "_blank";
                    link.rel = "noopener";
                    var estimate = entry.estimated ? " (estimated matchup)" : "";
                    link.title = "Watch on " + entry.source.label + estimate;
                    link.setAttribute("aria-label", "Watch " + game.opponent + " on " + entry.source.label + estimate);
                    var icon = document.createElement("img");
                    icon.src = new URL("icons/" + entry.source.kind + ".svg", shared).href;
                    icon.alt = "";
                    link.appendChild(icon);
                    watch.appendChild(link);
                });
                row.appendChild(watch);
            }
            body.appendChild(row);
        });
        note.textContent = team.updatedAt
            ? "Checked directly with IESA: " + team.updatedAt +
              ". Live result is for this browser session only."
            : "Updated from IESA: " + cache.updatedAt;
        official.hidden = !team.sourceUrl;
        official.href = team.sourceUrl || "#";
        official.textContent = "IESA page";
        official.setAttribute("aria-label", selected + " IESA page");
    }

    async function loadCache() {
        try {
            var response = await fetch(cacheUrl + "?v=" + Date.now(), { cache: "no-store" });
            if (!response.ok) { throw new Error("HTTP " + response.status); }
            var loaded = await response.json();
            if (!loaded || !loaded.teams || !loaded.updatedAt) {
                throw new Error("Invalid nightly score cache");
            }
            if (cacheLoaded) { return; }
            cache = loaded;
            cacheLoaded = true;
            window.iesaScoreCache = cache;
            document.dispatchEvent(new CustomEvent("iesaScoresLoaded", { detail: cache }));
            if (selected) { showSelectedTeam(); }
        } catch (error) {
            if (selected) { note.textContent = "The nightly score cache could not be loaded: " + error.message; }
        }
    }

    async function fetchLiveTeam(requestedTeam) {
        var response = await fetch(new URL("team-scores.ashx", shared).href, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({ grade: grade, team: requestedTeam })
        });
        var body = await response.text();
        var result = null;
        try { result = JSON.parse(body); } catch (parseError) { result = null; }
        if (!result || typeof result !== "object") {
            throw new Error("The site's score service returned an unexpected response (HTTP " +
                response.status + "). Please try again in a moment.");
        }
        if (!response.ok) { throw new Error(result.error || "HTTP " + response.status); }
        if (result.team !== requestedTeam || !result.record ||
            !Array.isArray(result.games) || !result.updatedAt || !result.sourceUrl) {
            throw new Error("IESA returned an invalid score response.");
        }
        cache.teams[requestedTeam] = result;
        cacheLoaded = true;
        window.iesaScoreCache = cache;
        document.dispatchEvent(new CustomEvent("iesaScoresLoaded", { detail: cache }));
        if (selected === requestedTeam && dialog.open) { showSelectedTeam(); }
        return result;
    }
    // GitHub Pages serves static files only, so the ASP.NET live lookup exists only under IIS,
    // and it validates schools against the score cache beside it in this shared folder: only
    // pages in <shared>/<grade>/ (the girls' hand-maintained Class 2A pages) can use it.
    var liveLookupAvailable = !/\.github\.io$/i.test(location.hostname) && new URL("../", location.href).href === shared.href;
    refresh.hidden = !liveLookupAvailable;
    if (liveLookupAvailable) { window.iesaFetchLiveTeam = fetchLiveTeam; }

    refresh.addEventListener("click", async function () {
        if (!selected) { return; }
        var requestedTeam = selected;
        refresh.disabled = true;
        note.textContent = "Checking " + requestedTeam + "'s scores directly with IESA...";
        try {
            await fetchLiveTeam(requestedTeam);
        } catch (error) {
            if (selected === requestedTeam) {
                note.textContent = "Live score check failed: " + error.message +
                    (/[.!?]$/.test(error.message) ? "" : ".") +
                    " The displayed scores have not been changed.";
            }
        } finally {
            refresh.disabled = false;
        }
    });

    document.addEventListener("click", function (event) {
        var entry = event.target.closest(".regional > .entry, .match .entry[data-team]");
        if (!entry) { return; }
        event.stopImmediatePropagation();
        selected = entry.dataset.team || entry.childNodes[0].nodeValue.trim();
        if (!dialog.open) { dialog.showModal(); }
        showSelectedTeam();
    }, true);

    if (cacheLoaded) {
        document.dispatchEvent(new CustomEvent("iesaScoresLoaded", { detail: cache }));
    } else {
        loadCache();
    }
    streamKinds.forEach(loadStreamGames);
    loadStrength();
}());
