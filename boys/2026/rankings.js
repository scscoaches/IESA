(function () {
    "use strict";
    // Unofficial team rankings for the live season: each class and grade's
    // regular-season results (scores-<grade>.json) with the weekly strength of
    // schedule (strength-<grade>.json), both already published beside the pages.
    var data = window.tournamentData;
    var team = window.iesaMyTeam;
    var tools = document.querySelector(".topbar .tools");
    if (!document.body.classList.contains("live") || !data || !team || !tools ||
        ["7th", "8th"].indexOf(data.grade) < 0) { return; }
    var year = data.year || 2026;
    var iconUrl = new URL("rankings-icon.svg", document.currentScript.src).href;
    var mapDataRoot = new URL("../../", document.currentScript.src).href;
    var classRoot = new URL("../", window.location.href).href;
    var files = {};
    var classRoots = null;

    // Each column's sort: the fields compared in turn and whether higher is
    // better. Clicking a column sorts it best-first; clicking again reverses it.
    var COLUMNS = [
        { id: "rank", label: "#" },
        { id: "team", label: "Team", sort: [["team", false]] },
        { id: "power", label: "Power", title: "Power rating (0-100): 40% win % (pulled toward .500 for few games), 30% scoring margin, 30% strength of schedule", sort: [["power", true], ["pct", true]] },
        { id: "record", label: "W-L", sort: [["wins", true], ["losses", false], ["pct", true]] },
        { id: "pct", label: "Win %", sort: [["pct", true], ["wins", true], ["diff", true]] },
        { id: "pf", label: "PF", title: "Points scored per game", sort: [["pf", true]] },
        { id: "pa", label: "PA", title: "Points allowed per game", sort: [["pa", false]] },
        { id: "diff", label: "Margin", title: "Average scoring margin per game", sort: [["diff", true], ["pct", true]] },
        { id: "close", label: "Close", title: "Record in games decided by 5 points or fewer", sort: [["closeWins", true], ["closeLosses", false]] },
        { id: "big", label: "Big W", title: "Wins by 15 or more points", sort: [["bigWins", true], ["pct", true]] },
        { id: "sos", label: "SoS", title: "Strength of schedule (unofficial, weekly)", sort: [["sos", true], ["pct", true]] },
        { id: "opp", label: "Opp %", title: "Opponents' win %", sort: [["oppPct", true], ["pct", true]] },
        { id: "quality", label: "QW", title: "Quality wins: wins over teams above .500", sort: [["qualityWins", true], ["pct", true]] },
        { id: "regional", label: "Reg.", title: "Regional", sort: [["regional", false], ["pct", true], ["wins", true]] }
    ];
    var state = {
        className: null,
        grade: data.grade,
        sort: "power",
        reversed: false,
        remaining: true,
        view: "table",
        regionalColors: true,
        sectionalOverlay: false,
        playedTeam: null,
        schoolMap: false,
        otherClasses: { "1A": false, "2A": false, "3A": false, "4A": false },
        selectedTeam: null
    };

    function element(tag, className, text) {
        var node = document.createElement(tag);
        if (className) { node.className = className; }
        if (text !== undefined) { node.textContent = text; }
        return node;
    }

    function json(url) {
        if (!files[url]) {
            files[url] = fetch(url, { cache: "no-store" }).then(function (response) {
                if (!response.ok) { throw new Error(url + " returned HTTP " + response.status); }
                return response.json();
            });
        }
        return files[url];
    }

    // Each class's folder for this season; the page's own class is the folder above this grade.
    function loadClasses() {
        if (classRoots) { return Promise.resolve(classRoots); }
        return team.load("seasons.json").then(function (seasons) {
            var season = seasons.filter(function (entry) { return entry.year === year; })[0];
            if (!season) { throw new Error("The " + year + " season is not in seasons.json."); }
            var classes = Array.isArray(season.classes) && season.classes.length ? season.classes : [season.className];
            classRoots = {};
            classes.forEach(function (className) {
                classRoots[className] = new URL("../", team.pageUrl(season, className, data.grade)).href;
            });
            state.className = classes.filter(function (className) {
                return classRoots[className] === classRoot;
            })[0] || season.className;
            return classRoots;
        });
    }

    var CLOSE_MARGIN = 5, BIG_MARGIN = 15;

    // IESA lists each result as "Winner def. Loser" with the winner's score first.
    function points(name, games) {
        var own = team.key(name), scored = 0, allowed = 0, counted = 0;
        var closeWins = 0, closeLosses = 0, bigWins = 0;
        (games || []).forEach(function (game) {
            var result = /^(.*) def\. (.*)$/.exec(game.opponent || "");
            var score = /^(\d+)-(\d+)$/.exec(game.score || "");
            if (!result || !score) { return; }
            var won = team.key(result[1]) === own;
            if (!won && team.key(result[2]) !== own) { return; }
            var gap = Number(score[1]) - Number(score[2]);
            scored += Number(won ? score[1] : score[2]);
            allowed += Number(won ? score[2] : score[1]);
            counted++;
            if (gap <= CLOSE_MARGIN) { if (won) { closeWins++; } else { closeLosses++; } }
            if (won && gap >= BIG_MARGIN) { bigWins++; }
        });
        return {
            pf: counted ? scored / counted : null,
            pa: counted ? allowed / counted : null,
            closeWins: closeWins, closeLosses: closeLosses, bigWins: bigWins
        };
    }

    function clamp(value) { return Math.max(0, Math.min(1, value)); }

    // Power rating, 0-100. Win % gets two phantom wins and losses, and margin the
    // same four phantom 0-point games, so a 6-1 start does not outrank a 17-0
    // season; margin is capped at +/-30; the strength of schedule rating (about
    // .23-.80 across classes) maps .20-.80 onto 0-1, and a team without one is
    // treated as average.
    function power(row, games) {
        if (!games) { return null; }
        var winScore = (row.wins + 2) / (games + 4);
        var shrunkMargin = row.diff === null ? 0 : row.diff * games / (games + 4);
        var marginScore = clamp((shrunkMargin + 30) / 60);
        var scheduleScore = row.sos === null ? 0.5 : clamp((row.sos - 0.2) / 0.6);
        return 100 * (0.4 * winScore + 0.3 * marginScore + 0.3 * scheduleScore);
    }

    function rows(scores, strength) {
        var ratings = (strength && strength.teams) || {};
        return Object.keys(scores.teams || {}).map(function (name) {
            var entry = scores.teams[name];
            var record = entry.record || {};
            var completed = record.completed || 0;
            var rating = ratings[name];
            var scoring = points(name, entry.games);
            var source = entry.sourceUrl && /[?&]SchoolID=(\d+)/.exec(entry.sourceUrl);
            var row = {
                team: name,
                schoolId: source ? Number(source[1]) : null,
                wins: record.wins || 0,
                losses: record.losses || 0,
                pct: completed ? (record.wins || 0) / completed : null,
                pf: scoring.pf,
                pa: scoring.pa,
                diff: scoring.pf === null ? null : scoring.pf - scoring.pa,
                closeWins: scoring.closeWins,
                closeLosses: scoring.closeLosses,
                bigWins: scoring.bigWins,
                sos: rating && typeof rating.rating === "number" ? rating.rating : null,
                oppPct: rating && typeof rating.opponentsWinPct === "number" ? rating.opponentsWinPct : null,
                qualityWins: rating && typeof rating.qualityWins === "number" ? rating.qualityWins : null,
                regional: rating && rating.regional ? rating.regional : null
            };
            row.power = power(row, completed);
            return row;
        });
    }

    function column(id) { return COLUMNS.filter(function (entry) { return entry.id === id; })[0]; }

    // Missing values (no games, no rating) always sort last.
    function compare(a, b, field, higherFirst) {
        var x = a[field], y = b[field];
        if (x === null || y === null) { return x === y ? 0 : x === null ? 1 : -1; }
        var order = typeof x === "string" ? x.localeCompare(y) : x - y;
        return higherFirst ? -order : order;
    }

    function sorted(list) {
        var fields = column(state.sort).sort;
        return list.slice().sort(function (a, b) {
            for (var i = 0; i < fields.length; i++) {
                var higherFirst = i === 0 && state.reversed ? !fields[i][1] : fields[i][1];
                var result = compare(a, b, fields[i][0], higherFirst);
                if (result) { return result; }
            }
            return a.team.localeCompare(b.team);
        });
    }

    function rankKey(row) {
        return column(state.sort).sort.map(function (field) { return row[field[0]]; }).join("|");
    }

    function decimal(value) { return value === null ? "\u2014" : value.toFixed(3).replace(/^0/, ""); }
    function average(value) { return value === null ? "\u2014" : value.toFixed(1); }
    function margin(value) { return value === null ? "\u2014" : (value > 0 ? "+" : "") + value.toFixed(1); }

    var dialog, rankingsTitle, rankingsControls, classPicker, gradePicker, viewPicker, remainingControl, remainingButton;
    var remainingNote, table, scroll, body, headers = {};
    var mapPanel, mapSvg, mapLegend, mapDetails, mapNote, mapTools, regionalButton, sectionalButton;
    var otherClassButtons = {};
    var mapDataPromise = null;
    var mapEnrollmentById = {};
    var mapPlayedOpponents = new Set();
    var mapViewport = { x: 0, y: 0, width: 440, height: 660 };
    var renderedMapKey = null;

    // Exclude only teams with published tournament losses. A semifinal loser
    // still plays for third place, so it remains until that game is decided.
    function tournamentStatus(seedCache, bracketCache) {
        var eliminated = new Set();
        var conflictingRegionals = new Set();
        function same(a, b) { return a && b && team.key(a) === team.key(b); }
        function decided(game) {
            if (!game || !Array.isArray(game.teams) || game.teams.length !== 2 ||
                !game.teams[0] || !game.teams[1] || same(game.teams[0], game.teams[1]) ||
                !Array.isArray(game.scores) || game.scores.length !== 2 ||
                !game.scores.every(function (score) { return Number.isInteger(score) && score >= 0; }) ||
                game.scores[0] === game.scores[1]) { return false; }
            var winnerIndex = game.scores[0] > game.scores[1] ? 0 : 1;
            return same(game.winner, game.teams[winnerIndex]);
        }
        function addLoser(winner, loser) {
            if (winner && loser && !same(winner, loser)) { eliminated.add(team.key(loser)); }
        }
        var regionals = bracketCache.regionals || {};
        Object.keys(seedCache.regionalBrackets || {}).forEach(function (id) {
            var bracket = seedCache.regionalBrackets[id], qualifier = regionals[id];
            var final = bracket.rounds && bracket.rounds[2] && bracket.rounds[2][0];
            var finalWinner = decided(final) ? final.winner : null;
            var qualified = qualifier && qualifier.winner && (qualifier.loser || qualifier.qualifierOnly) ? qualifier.winner : null;
            if (finalWinner && qualified && !same(finalWinner, qualified)) {
                console.error("Conflicting regional winners in rankings for Regional " + id);
                conflictingRegionals.add(id);
                return;
            }
            (bracket.rounds || []).forEach(function (round) {
                (round || []).forEach(function (game) {
                    if (decided(game)) {
                        addLoser(game.winner, game.teams[same(game.winner, game.teams[0]) ? 1 : 0]);
                    }
                });
            });
            var winner = finalWinner || qualified;
            var seeds = bracket.seeds || [];
            if (winner && seeds.filter(function (seed) { return same(seed.team, winner); }).length === 1) {
                seeds.forEach(function (seed) { if (!same(seed.team, winner)) { addLoser(winner, seed.team); } });
            }
        });
        [regionals, bracketCache.sectionals || {}].forEach(function (games) {
            Object.keys(games).forEach(function (id) {
                if (games === regionals && conflictingRegionals.has(id)) { return; }
                addLoser(games[id].winner, games[id].loser);
            });
        });
        var games = bracketCache.games || {};
        ["1", "2", "3", "4"].forEach(function (id) {
            var game = games[id];
            if (decided(game)) { addLoser(game.winner, game.teams[same(game.winner, game.teams[0]) ? 1 : 0]); }
        });
        if (decided(games["7"])) {
            games["7"].teams.forEach(function (name) { eliminated.add(team.key(name)); });
        }
        return { eliminated: eliminated, complete: decided(games["8"]) };
    }

    function picker(label) {
        var group = element("div", "updates-window");
        group.setAttribute("role", "group");
        group.setAttribute("aria-label", label);
        return group;
    }

    function pickerButton(group, text, active, onClick) {
        var button = element("button", active ? "active" : "", text);
        button.type = "button";
        button.setAttribute("aria-pressed", String(active));
        button.addEventListener("click", onClick);
        group.appendChild(button);
    }

    function closeDialog() {
        var returnToSchedule = state.schoolMap;
        dialog.close();
        if (returnToSchedule) {
            var recordDialog = document.getElementById("record-dialog");
            if (recordDialog && !recordDialog.open) { recordDialog.showModal(); }
        }
    }

    function renderPickers() {
        classPicker.replaceChildren();
        ["All"].concat(Object.keys(classRoots)).forEach(function (className) {
            pickerButton(classPicker, className, className === state.className, function () {
                state.className = className;
                render();
            });
        });
        classPicker.hidden = Object.keys(classRoots).length < 2;
        gradePicker.replaceChildren();
        ["7th", "8th"].forEach(function (grade) {
            pickerButton(gradePicker, grade, grade === state.grade, function () {
                state.grade = grade;
                if (state.view === "map") { state.selectedTeam = null; }
                renderPreferredClass();
            });
        });
        viewPicker.replaceChildren();
        pickerButton(viewPicker, state.view === "table" ? "Map" : "Table", false, function () {
            state.view = state.view === "table" ? "map" : "table";
            if (state.view === "map") { state.selectedTeam = null; }
            renderPreferredClass();
        });
    }

    function svgNode(tag, attributes, text) {
        var node = document.createElementNS("http://www.w3.org/2000/svg", tag);
        Object.keys(attributes || {}).forEach(function (name) { node.setAttribute(name, attributes[name]); });
        if (text !== undefined) { node.textContent = text; }
        return node;
    }

    function starPoints(x, y, radius) {
        var points = [], angle;
        for (var index = 0; index < 10; index++) {
            angle = -Math.PI / 2 + index * Math.PI / 5;
            var length = index % 2 ? radius * 0.42 : radius;
            points.push((x + Math.cos(angle) * length).toFixed(1) + "," + (y + Math.sin(angle) * length).toFixed(1));
        }
        return points.join(" ");
    }

    function updateMapViewport() {
        mapViewport.width = Math.max(110, Math.min(440, mapViewport.width));
        mapViewport.height = mapViewport.width * 1.5;
        mapViewport.x = Math.max(0, Math.min(440 - mapViewport.width, mapViewport.x));
        mapViewport.y = Math.max(0, Math.min(660 - mapViewport.height, mapViewport.y));
        mapSvg.setAttribute("viewBox", mapViewport.x + " " + mapViewport.y + " " +
            mapViewport.width + " " + mapViewport.height);
    }

    function zoomMap(factor, x, y) {
        var width = Math.max(110, Math.min(440, mapViewport.width * factor));
        var changed = width / mapViewport.width;
        var height = width * 1.5;
        var anchorX = x === undefined ? mapViewport.x + mapViewport.width / 2 : x;
        var anchorY = y === undefined ? mapViewport.y + mapViewport.height / 2 : y;
        mapViewport.x = anchorX - (anchorX - mapViewport.x) * changed;
        mapViewport.y = anchorY - (anchorY - mapViewport.y) * changed;
        mapViewport.width = width;
        mapViewport.height = height;
        updateMapViewport();
    }

    function resetMapZoom() {
        mapViewport = { x: 0, y: 0, width: 440, height: 660 };
        updateMapViewport();
    }

    function regionalAssignments(seedCache, strength) {
        var found = {};
        Object.keys(seedCache.regionalBrackets || {}).forEach(function (regional) {
            (seedCache.regionalBrackets[regional].seeds || []).forEach(function (seed) {
                found[team.key(seed.team)] = Number(regional);
            });
        });
        Object.keys((strength && strength.teams) || {}).forEach(function (name) {
            var regional = strength.teams[name].regional;
            if (regional) { found[team.key(name)] = Number(regional); }
        });
        return found;
    }

    function playedOpponents(scores, sourceTeam) {
        var played = new Set();
        played.names = {};
        var mine = Object.keys((scores && scores.teams) || {}).filter(function (name) {
            return sourceTeam ? team.key(name) === team.key(sourceTeam) : team.matches(name);
        })[0];
        if (!mine) { return played; }
        (scores.teams[mine].games || []).forEach(function (game) {
            var score = /^(\d+)-(\d+)$/.exec(game.score || "");
            var result = /^(.*) def\. (.*)$/.exec(game.opponent || "") ||
                /^(.*) vs\. (.*)$/.exec(game.opponent || "");
            if (!score || !result) { return; }
            if (team.key(result[1]) === team.key(mine)) {
                played.add(team.key(result[2]));
                played.names[team.key(result[2])] = result[2];
            }
            if (team.key(result[2]) === team.key(mine)) {
                played.add(team.key(result[1]));
                played.names[team.key(result[1])] = result[1];
            }
        });
        return played;
    }

    function mergeScoreCaches(caches) {
        var merged = { teams: {} };
        caches.forEach(function (cache) {
            if (!cache) { return; }
            Object.keys(cache.teams || {}).forEach(function (name) { merged.teams[name] = cache.teams[name]; });
        });
        return merged;
    }

    function mergeScheduleCaches(caches) {
        var merged = { teams: {} };
        caches.forEach(function (cache) {
            if (!cache) { return; }
            Object.keys(cache.teams || {}).forEach(function (name) {
                if (!merged.teams[name]) {
                    merged.teams[name] = Object.assign({}, cache.teams[name], {
                        games: (cache.teams[name].games || []).slice()
                    });
                    return;
                }
                merged.teams[name].games = merged.teams[name].games.concat(cache.teams[name].games || []);
            });
        });
        return merged;
    }

    function mergeStrengthCaches(caches) {
        var merged = { teams: {} }, found = false;
        caches.forEach(function (cache) {
            if (!cache) { return; }
            found = true;
            Object.keys(cache.teams || {}).forEach(function (name) { merged.teams[name] = cache.teams[name]; });
        });
        return found ? merged : null;
    }

    function mergeRegionalCaches(groups) {
        var regionals = {};
        groups.forEach(function (group) {
            if (!group || !group[0]) { return; }
            Object.keys(group[0].regionalBrackets || {}).forEach(function (regional) {
                if (!regionals[regional]) { regionals[regional] = { seeds: [] }; }
                (group[0].regionalBrackets[regional].seeds || []).forEach(function (seed) {
                    if (!regionals[regional].seeds.some(function (item) { return team.key(item.team) === team.key(seed.team); })) {
                        regionals[regional].seeds.push(seed);
                    }
                });
            });
        });
        return { year: year, grade: state.grade, regionalBrackets: regionals };
    }

    function combinedTournamentStatus(groups) {
        var statuses = groups.map(function (group) {
            return group ? tournamentStatus(group[0], group[1]) : null;
        });
        if (statuses.some(function (status) { return !status; })) { return null; }
        var eliminated = new Set();
        statuses.forEach(function (status) {
            status.eliminated.forEach(function (name) { eliminated.add(name); });
        });
        return {
            eliminated: eliminated,
            complete: statuses.every(function (status) { return status.complete; })
        };
    }

    function regionalColor(regional) {
        var hue = ((Number(regional) * 137.508) + 205) % 360;
        return "hsl(" + Math.round(hue) + " 65% 48%)";
    }

    function classColor(className) {
        return {
            "1A": "#22c55e",
            "2A": "#3b82f6",
            "3A": "#f59e0b",
            "4A": "#ec4899"
        }[className] || "#94a3b8";
    }

    function renderPreferredClass() {
        if (state.view !== "map") { render(); return; }
        team.classFor(year, state.grade).then(function (className) {
            if (className && classRoots[className]) { state.className = className; }
            render();
        }).catch(function () { render(); });
    }

    function haversineMiles(a, b) {
        var radians = Math.PI / 180;
        var lat = (b.lat - a.lat) * radians;
        var lon = (b.lon - a.lon) * radians;
        var left = Math.sin(lat / 2) * Math.sin(lat / 2) +
            Math.cos(a.lat * radians) * Math.cos(b.lat * radians) *
            Math.sin(lon / 2) * Math.sin(lon / 2);
        return 3958.8 * 2 * Math.atan2(Math.sqrt(left), Math.sqrt(1 - left));
    }

    function estimatedDriveTime(miles) {
        var minutes = Math.round(miles / 45 * 60);
        if (minutes < 60) { return minutes + " min"; }
        var hours = Math.floor(minutes / 60);
        var remainder = minutes % 60;
        return hours + " hr" + (remainder ? " " + remainder + " min" : "");
    }

    function convexHull(points) {
        var sorted = points.slice().sort(function (a, b) { return a.x === b.x ? a.y - b.y : a.x - b.x; });
        if (sorted.length < 3) { return sorted; }
        var cross = function (o, a, b) { return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x); };
        var lower = [], upper = [], i;
        for (i = 0; i < sorted.length; i++) {
            while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], sorted[i]) <= 0) { lower.pop(); }
            lower.push(sorted[i]);
        }
        for (i = sorted.length - 1; i >= 0; i--) {
            while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], sorted[i]) <= 0) { upper.pop(); }
            upper.push(sorted[i]);
        }
        lower.pop();
        upper.pop();
        return lower.concat(upper);
    }

    function markerRadius(power) {
        return 4.1 + Math.max(0, Math.min(100, power || 0)) / 30;
    }

    function isFocalSchool(name) {
        return state.playedTeam ? team.key(name) === team.key(state.playedTeam) : team.matches(name);
    }

    function separateMarkers(plotted, project) {
        var placed = [];
        return plotted.map(function (point) {
            var base = project(point.location);
            var radius = markerRadius(point.entry.power);
            if (isFocalSchool(point.entry.team)) { radius = Math.max(radius, 8.5); }
            var position = { x: base.x, y: base.y, base: base, radius: radius, point: point };
            var collides = function (candidate) {
                return placed.some(function (other) {
                    var dx = candidate.x - other.x, dy = candidate.y - other.y;
                    var minimum = radius + other.radius + 2;
                    return dx * dx + dy * dy < minimum * minimum;
                });
            };
            if (collides(position)) {
                for (var attempt = 1; attempt <= 160; attempt++) {
                    var angle = attempt * 2.399963;
                    var spread = 5.5 * Math.sqrt(attempt);
                    var candidate = {
                        x: Math.max(8, Math.min(432, base.x + Math.cos(angle) * spread)),
                        y: Math.max(8, Math.min(652, base.y + Math.sin(angle) * spread)),
                        base: base, radius: radius, point: point
                    };
                    if (!collides(candidate)) { position = candidate; break; }
                }
            }
            placed.push(position);
            return position;
        });
    }

    function mapData() {
        if (!mapDataPromise) {
            mapDataPromise = Promise.all([
                json(mapDataRoot + "school-locations.json"),
                json(mapDataRoot + "illinois-boundary.json"),
                json(mapDataRoot + "school-enrollments.json").catch(function () { return null; })
            ]);
        }
        return mapDataPromise;
    }

    function appendMapDetail(label, value, optional) {
        var row = element("div", "rankings-map-detail-row");
        if (optional) { row.classList.add("rankings-map-detail-optional"); }
        row.appendChild(element("span", "", label));
        row.appendChild(element("strong", "", value));
        mapDetails.appendChild(row);
    }

    function appendMapLink(label, text, url) {
        if (!url) { return; }
        var row = element("div", "rankings-map-detail-row");
        row.appendChild(element("span", "", label));
        var link = element("a", "", text);
        link.href = url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        row.appendChild(link);
        mapDetails.appendChild(row);
    }

    function showMapSelection(selected, plotted) {
        mapDetails.replaceChildren();
        if (!selected) {
            mapDetails.appendChild(element("p", "rankings-map-help", "Select a school to see its details."));
            return;
        }
        state.selectedTeam = selected.entry.team;
        if (!state.schoolMap || !isFocalSchool(selected.entry.team)) {
            mapDetails.appendChild(element("h3", "", selected.entry.team));
        }
        appendMapDetail("Power", average(selected.entry.power));
        if (selected.className) { appendMapDetail("Class", "Class " + selected.className); }
        if (selected.regional !== null) {
            appendMapDetail("Regional", "Regional " + selected.regional);
        }
        if (Number.isInteger(selected.entry.wins) && Number.isInteger(selected.entry.losses)) {
            appendMapDetail("Record", selected.entry.wins + "-" + selected.entry.losses);
        }
        if (mapPlayedOpponents.has(team.key(selected.entry.team))) {
            appendMapDetail("Schedule", "Played");
        }
        if (state.schoolMap && isFocalSchool(selected.entry.team)) {
            var playedPoints = plotted.filter(function (point) {
                return mapPlayedOpponents.has(team.key(point.entry.team));
            });
            appendMapDetail("Played opponents", String(playedPoints.length));
        }
        var member = mapEnrollmentById[selected.entry.schoolId];
        if (member) {
            appendMapDetail("7th-8th enrollment", String(member.enrollment));
            if (member.nickname) { appendMapDetail("Nickname", member.nickname, true); }
            if (member.colors) { appendMapDetail("Colors", member.colors, true); }
            if (member.conference) { appendMapDetail("Conference", member.conference, true); }
            if (member.county) { appendMapDetail("County", member.county, true); }
            if (member.website) { appendMapLink("Website", "School site", member.website); }
            var coach = member[state.grade === "7th" ? "coach7th" : "coach8th"];
            if (coach && /\/girls(?:\/|$)/i.test(window.location.pathname)) {
                appendMapDetail(state.grade + " coach", coach, true);
            }
        }
        var mySchool = plotted.filter(function (point) { return team.matches(point.entry.team); })[0];
        if (mySchool) {
            var drivingEstimate = Math.round(haversineMiles(mySchool.location, selected.location) * 1.2);
            appendMapDetail("Approx. drive", "\u2248 " + drivingEstimate + " mi · \u2248 " +
                estimatedDriveTime(drivingEstimate));
        }

    }

    function renderMap(list, seedCache, strength, locations, boundary, scoresData, enrollmentData,
        playedScores, playedStrength, classByKey, scheduleScores) {
        classByKey = classByKey || {};
        mapPlayedOpponents = state.playedTeam ? playedOpponents(scheduleScores || playedScores || scoresData, state.playedTeam) :
            new Set();
        var allRowsByKey = {};
        rows(playedScores || scoresData, playedStrength || strength).forEach(function (entry) {
            allRowsByKey[team.key(entry.team)] = entry;
        });
        mapEnrollmentById = {};
        if (enrollmentData && enrollmentData.years) {
            var years = Object.keys(enrollmentData.years).sort().reverse();
            var schools = years.length ? enrollmentData.years[years[0]].schools || [] : [];
            schools.forEach(function (school) { mapEnrollmentById[school.schoolId] = school; });
        }
        var mapKey = state.className + "|" + state.grade;
        if (mapKey !== renderedMapKey) {
            resetMapZoom();
            renderedMapKey = mapKey;
        } else {
            updateMapViewport();
        }
        mapSvg.replaceChildren();
        mapLegend.replaceChildren();
        var ring = boundary.rings && boundary.rings[0] || [];
        if (!ring.length) {
            mapDetails.textContent = "The Illinois map is unavailable.";
            return;
        }
        var pointsByRegional = {}, plotted = [], missing = [];
        var regionalMap = regionalAssignments(seedCache, strength);
        var locationsByKey = {};
        Object.keys(locations).forEach(function (name) { locationsByKey[team.key(name)] = { name: name, location: locations[name] }; });
        list.forEach(function (entry) {
            var regional = regionalMap[team.key(entry.team)];
            var location = locations[entry.team];
            if (!regional) { return; }
            if (!location || !Number.isFinite(location.lat) || !Number.isFinite(location.lon)) {
                missing.push(entry.team);
                return;
            }
            plotted.push({
                entry: entry, regional: regional, location: location,
                className: classByKey[team.key(entry.team)] || null
            });
            var regionalKey = (classByKey[team.key(entry.team)] || state.className) + "|" + regional;
            (pointsByRegional[regionalKey] || (pointsByRegional[regionalKey] = [])).push({
                entry: entry, location: location
            });
        });
        if (state.playedTeam) {
            var plottedKeys = new Set(plotted.map(function (point) { return team.key(point.entry.team); }));
            mapPlayedOpponents.forEach(function (key) {
                var found = locationsByKey[key];
                if (plottedKeys.has(key) || !found) { return; }
                var ranked = allRowsByKey[key] || {
                    team: mapPlayedOpponents.names[key], power: null, schoolId: null,
                    wins: null, losses: null, regional: null
                };
                plotted.push({
                    entry: Object.assign({ outsideClass: true }, ranked),
                    regional: ranked.regional === undefined ? null : ranked.regional,
                    location: found.location,
                    className: classByKey[key] || null
                });
                plottedKeys.add(key);
            });
        }
        if (state.schoolMap) {
            plotted = plotted.filter(function (point) {
                return isFocalSchool(point.entry.team) ||
                    mapPlayedOpponents.has(team.key(point.entry.team)) ||
                    !!state.otherClasses[point.className];
            });
        }

        var minLon = Math.min.apply(Math, ring.map(function (point) { return point[0]; }));
        var maxLon = Math.max.apply(Math, ring.map(function (point) { return point[0]; }));
        var minLat = Math.min.apply(Math, ring.map(function (point) { return point[1]; }));
        var maxLat = Math.max.apply(Math, ring.map(function (point) { return point[1]; }));
        var project = function (location) {
            return {
                x: 24 + (location.lon - minLon) / (maxLon - minLon) * 392,
                y: 4 + (maxLat - location.lat) / (maxLat - minLat) * 638
            };
        };
        var path = ring.map(function (point, index) {
            var mapped = project({ lon: point[0], lat: point[1] });
            return (index ? "L" : "M") + mapped.x.toFixed(1) + " " + mapped.y.toFixed(1);
        }).join(" ") + " Z";
        mapSvg.appendChild(svgNode("path", { d: path, "class": "rankings-illinois" }));

        if (!state.schoolMap && state.regionalColors) {
            Object.keys(pointsByRegional).sort(function (a, b) {
                var aParts = a.split("|"), bParts = b.split("|");
                return aParts[0].localeCompare(bParts[0]) || Number(aParts[1]) - Number(bParts[1]);
            }).forEach(function (key) {
                var parts = key.split("|"), className = parts[0], regional = Number(parts[1]);
                var hull = convexHull(pointsByRegional[key].map(function (point) { return project(point.location); }));
                if (hull.length < 2) { return; }
                mapSvg.appendChild(svgNode(hull.length === 2 ? "polyline" : "polygon", {
                    points: hull.map(function (point) { return point.x.toFixed(1) + "," + point.y.toFixed(1); }).join(" "),
                    "class": "rankings-regional",
                    fill: regionalColor(regional),
                    stroke: regionalColor(regional),
                    "data-regional": regional,
                    "aria-label": "Class " + className + " Regional " + regional
                }));
            });
        }

        if (!state.schoolMap && state.sectionalOverlay) {
            Object.keys(pointsByRegional).sort(function (a, b) {
                var aParts = a.split("|"), bParts = b.split("|");
                return aParts[0].localeCompare(bParts[0]) || Number(aParts[1]) - Number(bParts[1]);
            }).forEach(function (key) {
                var parts = key.split("|"), className = parts[0], regional = Number(parts[1]);
                var sectionalRegional = Math.ceil(Number(regional) / 2);
                if (Number(regional) % 2) { return; }
                var previousKey = className + "|" + (Number(regional) - 1);
                var regionalPoints = (pointsByRegional[previousKey] || []).concat(pointsByRegional[key] || []);
                var hull = convexHull(regionalPoints.map(function (point) { return project(point.location); }));
                if (hull.length < 2) { return; }
                mapSvg.appendChild(svgNode(hull.length === 2 ? "polyline" : "polygon", {
                    points: hull.map(function (point) { return point.x.toFixed(1) + "," + point.y.toFixed(1); }).join(" "),
                    "class": "rankings-sectional",
                    fill: regionalColor(regional),
                    stroke: regionalColor(regional),
                    "data-sectional": sectionalRegional,
                    "aria-label": "Class " + className + " Sectional " + sectionalRegional
                }));
            });
        }

        separateMarkers(plotted, project).forEach(function (position) {
            var point = position.point;
            var mapped = position.base;
            var group = svgNode("g", {
                "class": "rankings-map-school",
                tabindex: "0",
                role: "button",
                "aria-label": point.entry.outsideClass ?
                    point.entry.team + ", Class " + (point.className || "unknown") +
                        ", played My team, power " + average(point.entry.power) :
                    point.entry.team + ", Class " + (point.className || "unknown") +
                        ", Regional " + point.regional + ", power " + average(point.entry.power)
            });
            if (state.selectedTeam && team.key(point.entry.team) === team.key(state.selectedTeam)) {
                group.classList.add("selected");
            }
            group.style.setProperty("--marker-class-color", classColor(point.className));
            if (state.schoolMap && state.otherClasses[point.className] &&
                !isFocalSchool(point.entry.team) &&
                !mapPlayedOpponents.has(team.key(point.entry.team))) {
                group.classList.add("unplayed-opponent");
            }
            if (mapPlayedOpponents.has(team.key(point.entry.team))) {
                group.classList.add("played-opponent");
            }
            var markerX = position.x;
            var markerY = position.y;
            var radius = position.radius;
            var offsetX = markerX - mapped.x, offsetY = markerY - mapped.y;
            if (!state.schoolMap && (state.regionalColors || state.sectionalOverlay) &&
                offsetX * offsetX + offsetY * offsetY > 4) {
                group.appendChild(svgNode("line", {
                    x1: mapped.x.toFixed(1), y1: mapped.y.toFixed(1),
                    x2: markerX.toFixed(1), y2: markerY.toFixed(1),
                    "class": "rankings-marker-link"
                }));
            }
            group.appendChild(svgNode("circle", {
                cx: markerX.toFixed(1),
                cy: markerY.toFixed(1),
                r: radius.toFixed(1),
                fill: state.playedTeam ? classColor(point.className) : regionalColor(point.regional),
                "data-precision": point.location.level
            }));
            if (mapPlayedOpponents.has(team.key(point.entry.team))) {
                group.appendChild(svgNode("circle", {
                    cx: markerX.toFixed(1),
                    cy: markerY.toFixed(1),
                    r: Math.max(1.6, radius * 0.28).toFixed(1),
                    "class": "rankings-played-dot"
                }));
            }
            if (isFocalSchool(point.entry.team)) {
                group.classList.add("my-school");
                group.appendChild(svgNode("polygon", {
                    points: starPoints(markerX, markerY, radius),
                    "class": "rankings-my-school-star"
                }));
            }
            group.appendChild(svgNode("title", {}, point.entry.outsideClass ?
                point.entry.team + " · Class " + (point.className || "unknown") +
                    " · Power " + average(point.entry.power) :
                point.entry.team + " · Class " + (point.className || "unknown") +
                    " · Regional " + point.regional + " · Power " + average(point.entry.power)));
            var select = function () {
                Array.prototype.forEach.call(mapSvg.querySelectorAll(".selected"), function (node) { node.classList.remove("selected"); });
                group.classList.add("selected");
                showMapSelection(point, plotted);
            };
            group.addEventListener("click", select);
            group.addEventListener("keydown", function (event) {
                if (event.key === "Enter" || event.key === " ") { event.preventDefault(); select(); }
            });
            mapSvg.appendChild(group);
        });

        if (state.playedTeam) {
            ["1A", "2A", "3A", "4A"].forEach(function (className) {
                var item = element("span", "rankings-map-legend-item");
                var swatch = element("i", "rankings-map-swatch");
                swatch.style.background = classColor(className);
                item.appendChild(swatch);
                item.appendChild(document.createTextNode(className));
                mapLegend.appendChild(item);
            });
        }
        if (!state.schoolMap) {
            for (var regional = 1; regional <= 16; regional++) {
                var regionalItem = element("span", "rankings-map-legend-item");
                var regionalSwatch = element("i", "rankings-map-swatch");
                regionalSwatch.style.background = regionalColor(regional);
                regionalItem.appendChild(regionalSwatch);
                regionalItem.appendChild(document.createTextNode("R" + regional));
                mapLegend.appendChild(regionalItem);
            }
        }
        mapNote.textContent = missing.length ? missing.length + " team" + (missing.length === 1 ? "" : "s") +
            " could not be mapped." : "";
        var initialSelection = plotted.filter(function (point) {
                return state.selectedTeam && team.key(point.entry.team) === team.key(state.selectedTeam);
            })[0] ||
            plotted.filter(function (point) { return team.matches(point.entry.team); })[0] ||
            plotted.slice().sort(function (a, b) { return compare(a.entry, b.entry, "power", true); })[0];
        showMapSelection(initialSelection, plotted);
    }

    function renderHeaders() {
        Object.keys(headers).forEach(function (id) {
            if (id !== state.sort) { headers[id].removeAttribute("aria-sort"); return; }
            var ascending = column(id).sort[0][1] === state.reversed;
            headers[id].setAttribute("aria-sort", ascending ? "ascending" : "descending");
        });
    }

    function message(text) {
        var cell = element("td", "rankings-empty", text);
        cell.colSpan = COLUMNS.length;
        var row = element("tr");
        row.appendChild(cell);
        body.replaceChildren(row);
    }

    var request = 0;
    var headWatcher = null;
    function render() {
        var current = ++request;
        renderPickers();
        renderHeaders();
        rankingsTitle.textContent = state.schoolMap ?
            (state.playedTeam || "School") : "Team rankings";
        rankingsControls.hidden = state.schoolMap;
        remainingNote.hidden = state.schoolMap;
        mapTools.hidden = false;
        regionalButton.hidden = state.schoolMap;
        sectionalButton.hidden = state.schoolMap;
        ["1A", "2A", "3A", "4A"].forEach(function (className) {
            var button = otherClassButtons[className];
            button.hidden = !state.schoolMap;
            button.classList.toggle("active", state.otherClasses[className]);
            button.setAttribute("aria-pressed", String(state.otherClasses[className]));
        });
        var selectedRoots = state.className === "All" ?
            Object.keys(classRoots).map(function (className) { return classRoots[className]; }) :
            [classRoots[state.className]];
        dialog.classList.toggle("map-view", state.view === "map");
        dialog.classList.toggle("school-map-view", state.schoolMap);
        scroll.hidden = state.view !== "table";
        mapPanel.hidden = state.view !== "map";
        remainingControl.hidden = state.view === "map";
        regionalButton.classList.toggle("active", state.regionalColors);
        regionalButton.setAttribute("aria-pressed", String(state.regionalColors));
        sectionalButton.classList.toggle("active", state.sectionalOverlay);
        sectionalButton.setAttribute("aria-pressed", String(state.sectionalOverlay));
        message("Loading rankings\u2026");
        Promise.all([
            Promise.all(selectedRoots.map(function (root) {
                return json(root + "scores-" + state.grade + ".json");
            })),
            Promise.all(selectedRoots.map(function (root) {
                return json(root + "strength-" + state.grade + ".json").catch(function () { return null; });
            })),
            Promise.all(selectedRoots.map(function (root) {
                return Promise.all([
                    json(root + "regional-seeds-" + state.grade + ".json"),
                    json(root + "bracket-" + state.grade + ".json")
                ]).catch(function (error) {
                    console.error("Unable to load tournament results for rankings:", error);
                    return null;
                });
            })),
            state.view === "map" ? mapData() : Promise.resolve(null)
            ,
            state.view === "map" ?
                Promise.all(Object.keys(classRoots).map(function (className) {
                    var root = classRoots[className];
                    return Promise.all([
                        json(root + "scores-" + state.grade + ".json"),
                        json(root + "strength-" + state.grade + ".json").catch(function () { return null; }),
                        state.schoolMap ? Promise.all(["7th", "8th"].map(function (scheduleGrade) {
                            return json(root + "scores-" + scheduleGrade + ".json");
                        })) : Promise.resolve(null)
                    ]);
                })) : Promise.resolve(null)
        ]).then(function (results) {
            if (current !== request) { return; }
            var scores = mergeScoreCaches(results[0]);
            var strength = mergeStrengthCaches(results[1]);
            var tournamentGroups = results[2];
            var list = sorted(rows(scores, strength));
            var valid = tournamentGroups.length === selectedRoots.length &&
                tournamentGroups.every(function (tournament) {
                return tournament && tournament.every(function (cache) {
                    return cache.year === year && cache.grade === state.grade;
                });
            });
            if (state.view === "map") {
                if (!valid || !results[3]) {
                    mapDetails.textContent = "Map assignments are unavailable for this class and grade.";
                    return;
                }
                var playedScores = scores, playedStrength = strength;
                var classByKey = {};
                if (results[4]) {
                    Object.keys(classRoots).forEach(function (className, index) {
                        Object.keys(results[4][index][0].teams || {}).forEach(function (name) {
                            classByKey[team.key(name)] = className;
                        });
                    });
                }
                if (results[4]) {
                    playedScores = mergeScoreCaches(results[4].map(function (cache) { return cache[0]; }));
                    playedStrength = mergeStrengthCaches(results[4].map(function (cache) { return cache[1]; }));
                }
                var scheduleScores = state.schoolMap && results[4] ?
                    mergeScheduleCaches([].concat.apply([], results[4].map(function (cache) { return cache[2]; }))) :
                    playedScores;
                renderMap(list, mergeRegionalCaches(tournamentGroups), strength,
                    results[3][0].locations || {}, results[3][1], scores, results[3][2],
                    playedScores, playedStrength, classByKey, scheduleScores);
                return;
            }
            var status = valid ? combinedTournamentStatus(tournamentGroups) : null;
            remainingControl.hidden = !!(status && status.complete);
            remainingButton.classList.toggle("active", state.remaining);
            remainingButton.setAttribute("aria-pressed", String(state.remaining));
            var filtering = state.remaining && !(status && status.complete);
            remainingNote.textContent = filtering && !status ? "Tournament results are unavailable; all teams are shown." :
                filtering ? "Only confirmed tournament eliminations are excluded." : "";
            if (!list.length) { message("No records are available yet."); return; }
            var rank = 0, previous = null, mine = null;
            var shown = 0;
            body.replaceChildren();
            list.forEach(function (entry, index) {
                var key = rankKey(entry);
                if (key !== previous) { rank = index + 1; previous = key; }
                if (filtering && status && status.eliminated.has(team.key(entry.team))) { return; }
                shown++;
                var row = element("tr");
                if (team.matches(entry.team)) { row.className = "my-team-row"; mine = mine || row; }
                [String(rank), entry.team, average(entry.power), entry.wins + "-" + entry.losses, decimal(entry.pct),
                    average(entry.pf), average(entry.pa), margin(entry.diff),
                    entry.closeWins + "-" + entry.closeLosses, String(entry.bigWins),
                    decimal(entry.sos), decimal(entry.oppPct),
                    entry.qualityWins === null ? "\u2014" : String(entry.qualityWins),
                    entry.regional === null ? "\u2014" : String(entry.regional)]
                    .forEach(function (text) { row.appendChild(element("td", "", text)); });
                body.appendChild(row);
            });
            if (!shown) { message("No remaining teams are available."); }
            // The team's row is sticky: pinned to the bottom while it is below the
            // visible rows and under the header once scrolled past. The header can
            // grow after this (web fonts, wrapping), so keep its exact height in step;
            // a stale height leaves the row half behind the header.
            if (mine) {
                var pin = function () {
                    var headHeight = table.tHead.getBoundingClientRect().height + "px";
                    Array.prototype.forEach.call(mine.cells, function (cell) { cell.style.top = headHeight; });
                };
                pin();
                if (window.ResizeObserver) {
                    if (headWatcher) { headWatcher.disconnect(); }
                    headWatcher = new ResizeObserver(pin);
                    headWatcher.observe(table.tHead);
                }
            }
            scroll.scrollTop = 0;
        }).catch(function (error) {
            if (current !== request) { return; }
            console.error("Unable to load rankings:", error);
            if (state.view === "map") {
                mapDetails.textContent = "The map is unavailable for Class " + state.className + " " + state.grade + " grade.";
            } else {
                message("Rankings are unavailable for Class " + state.className + " " + state.grade + " grade.");
            }
        });
    }

    function buildDialog() {
        dialog = element("dialog");
        dialog.id = "rankings-dialog";
        var head = element("div", "dialog-head");
        rankingsTitle = element("strong", "", "Team rankings");
        head.appendChild(rankingsTitle);
        var close = element("button", "", "\u00d7");
        close.type = "button";
        close.setAttribute("aria-label", "Close");
        close.addEventListener("click", closeDialog);
        head.appendChild(close);
        dialog.appendChild(head);
        rankingsControls = element("div", "rankings-controls");
        classPicker = picker("Class");
        gradePicker = picker("Grade");
        viewPicker = picker("Rankings view");
        rankingsControls.appendChild(classPicker);
        rankingsControls.appendChild(viewPicker);
        var gradeControls = element("div", "rankings-grade-controls");
        remainingControl = element("div", "updates-window rankings-remaining");
        remainingButton = element("button", "", "Active");
        remainingButton.type = "button";
        remainingButton.setAttribute("aria-label", "Show active tournament teams");
        remainingButton.addEventListener("click", function () {
            state.remaining = !state.remaining;
            render();
        });
        remainingControl.appendChild(remainingButton);
        gradeControls.appendChild(remainingControl);
        gradeControls.appendChild(gradePicker);
        rankingsControls.appendChild(gradeControls);
        dialog.appendChild(rankingsControls);
        remainingNote = element("p", "rankings-remaining-note");
        remainingNote.setAttribute("role", "status");
        dialog.appendChild(remainingNote);
        scroll = element("div", "rankings-scroll");
        table = element("table");
        table.id = "rankings-table";
        table.setAttribute("aria-label", "Team rankings");
        var headRow = element("tr");
        COLUMNS.forEach(function (entry) {
            var cell = element("th");
            cell.scope = "col";
            if (entry.title) { cell.title = entry.title; }
            if (!entry.sort) {
                cell.textContent = entry.label;
            } else {
                var sortButton = element("button", "", entry.label);
                sortButton.type = "button";
                sortButton.addEventListener("click", function () {
                    state.reversed = state.sort === entry.id ? !state.reversed : false;
                    state.sort = entry.id;
                    render();
                });
                cell.appendChild(sortButton);
                headers[entry.id] = cell;
            }
            headRow.appendChild(cell);
        });
        var thead = element("thead");
        thead.appendChild(headRow);
        table.appendChild(thead);
        body = element("tbody");
        table.appendChild(body);
        scroll.appendChild(table);
        dialog.appendChild(scroll);
        mapPanel = element("section", "rankings-map-panel");
        mapPanel.hidden = true;
        mapTools = element("div", "rankings-map-tools");
        regionalButton = element("button", "", "Regionals");
        regionalButton.type = "button";
        regionalButton.addEventListener("click", function () {
            state.regionalColors = !state.regionalColors;
            render();
        });
        sectionalButton = element("button", "", "Sectionals");
        sectionalButton.type = "button";
        sectionalButton.addEventListener("click", function () {
            state.sectionalOverlay = !state.sectionalOverlay;
            render();
        });
        ["1A", "2A", "3A", "4A"].forEach(function (className) {
            var button = element("button", "", className);
            button.type = "button";
            button.hidden = true;
            button.addEventListener("click", function () {
                state.otherClasses[className] = !state.otherClasses[className];
                render();
            });
            otherClassButtons[className] = button;
            mapTools.appendChild(button);
        });
        mapTools.appendChild(regionalButton);
        mapTools.appendChild(sectionalButton);
        var mapLayout = element("div", "rankings-map-layout");
        var mapFigure = element("div", "rankings-map-figure");
        mapFigure.appendChild(mapTools);
        mapSvg = svgNode("svg", {
            viewBox: "0 0 440 660",
            role: "img",
            tabindex: "0",
            "aria-label": "Illinois schools grouped by regional"
        });
        mapFigure.appendChild(mapSvg);
        mapSvg.addEventListener("wheel", function (event) {
            event.preventDefault();
            var bounds = mapSvg.getBoundingClientRect();
            var x = mapViewport.x + (event.clientX - bounds.left) / bounds.width * mapViewport.width;
            var y = mapViewport.y + (event.clientY - bounds.top) / bounds.height * mapViewport.height;
            zoomMap(event.deltaY < 0 ? 0.8 : 1.25, x, y);
        }, { passive: false });
        var drag = null, pointers = {}, pinch = null;
        mapSvg.addEventListener("pointerdown", function (event) {
            if (event.button !== 0) { return; }
            if (event.target.closest && event.target.closest(".rankings-map-school")) { return; }
            mapSvg.setPointerCapture(event.pointerId);
            pointers[event.pointerId] = { x: event.clientX, y: event.clientY };
            var active = Object.keys(pointers);
            if (active.length === 2) {
                var first = pointers[active[0]], second = pointers[active[1]];
                pinch = {
                    distance: Math.hypot(second.x - first.x, second.y - first.y),
                    width: mapViewport.width,
                    x: mapViewport.x + mapViewport.width / 2,
                    y: mapViewport.y + mapViewport.height / 2
                };
                drag = null;
            } else {
                drag = { x: event.clientX, y: event.clientY, left: mapViewport.x, top: mapViewport.y, moved: false };
            }
        });
        mapSvg.addEventListener("pointermove", function (event) {
            if (pointers[event.pointerId]) {
                pointers[event.pointerId] = { x: event.clientX, y: event.clientY };
            }
            var active = Object.keys(pointers);
            if (pinch && active.length === 2) {
                var first = pointers[active[0]], second = pointers[active[1]];
                var distance = Math.hypot(second.x - first.x, second.y - first.y);
                var nextWidth = pinch.width * pinch.distance / Math.max(1, distance);
                mapViewport.width = Math.max(110, Math.min(440, nextWidth));
                mapViewport.height = mapViewport.width * 1.5;
                mapViewport.x = pinch.x - mapViewport.width / 2;
                mapViewport.y = pinch.y - mapViewport.height / 2;
                updateMapViewport();
                event.preventDefault();
                return;
            }
            if (!drag) { return; }
            var bounds = mapSvg.getBoundingClientRect();
            var dx = event.clientX - drag.x, dy = event.clientY - drag.y;
            if (Math.abs(dx) + Math.abs(dy) > 4) { drag.moved = true; }
            mapViewport.x = drag.left - dx / bounds.width * mapViewport.width;
            mapViewport.y = drag.top - dy / bounds.height * mapViewport.height;
            updateMapViewport();
        });
        mapSvg.addEventListener("pointerup", function (event) {
            if (drag && drag.moved) { event.preventDefault(); }
            delete pointers[event.pointerId];
            var remaining = Object.keys(pointers);
            pinch = null;
            if (remaining.length === 1) {
                var point = pointers[remaining[0]];
                drag = { x: point.x, y: point.y, left: mapViewport.x, top: mapViewport.y, moved: true };
            } else {
                drag = null;
            }
            if (mapSvg.hasPointerCapture(event.pointerId)) { mapSvg.releasePointerCapture(event.pointerId); }
        });
        mapSvg.addEventListener("pointercancel", function (event) {
            delete pointers[event.pointerId];
            pinch = null;
            drag = null;
        });
        mapSvg.addEventListener("keydown", function (event) {
            if (event.key === "+" || event.key === "=") { event.preventDefault(); zoomMap(0.8); }
            if (event.key === "-") { event.preventDefault(); zoomMap(1.25); }
            if (event.key === "0") { event.preventDefault(); resetMapZoom(); }
        });
        mapLegend = element("div", "rankings-map-legend");
        mapFigure.appendChild(mapLegend);
        mapNote = element("p", "rankings-map-note");
        mapFigure.appendChild(mapNote);
        mapLayout.appendChild(mapFigure);
        mapDetails = element("aside", "rankings-map-details");
        mapLayout.appendChild(mapDetails);
        mapPanel.appendChild(mapLayout);
        dialog.appendChild(mapPanel);
        dialog.addEventListener("cancel", function (event) {
            event.preventDefault();
            closeDialog();
        });
        dialog.addEventListener("click", function (event) {
            if (event.target !== dialog) { return; }
            var bounds = dialog.getBoundingClientRect();
            if (event.clientX < bounds.left || event.clientX > bounds.right ||
                event.clientY < bounds.top || event.clientY > bounds.bottom) {
                closeDialog();
            }
        });
        document.body.appendChild(dialog);
    }

    function open() {
        loadClasses().then(function () {
            if (!dialog) { buildDialog(); }
            dialog.showModal();
            state.schoolMap = false;
            state.otherClasses = { "1A": false, "2A": false, "3A": false, "4A": false };
            state.view = "table";
            state.selectedTeam = null;
            state.playedTeam = null;
            renderPreferredClass();
        }).catch(function (error) {
            console.error("Unable to open rankings:", error);
            window.alert("Team rankings are unavailable right now.");
        });
    }

    var button = element("button");
    button.id = "rankings-button";
    button.type = "button";
    button.title = "Team rankings";
    button.setAttribute("aria-label", "Team rankings");
    var icon = element("img");
    icon.src = iconUrl;
    icon.alt = "";
    icon.setAttribute("aria-hidden", "true");
    button.appendChild(icon);
    button.addEventListener("click", open);
    var find = document.getElementById("find-button");
    tools.insertBefore(button, find ? find.nextSibling : tools.firstChild);

    window.iesaOpenTeamMap = function (school) {
        loadClasses().then(function () {
            if (!dialog) { buildDialog(); }
            var recordDialog = document.getElementById("record-dialog");
            if (recordDialog && recordDialog.open) { recordDialog.close(); }
            if (dialog.open) { dialog.close(); }
            state.view = "map";
            state.className = "All";
            state.schoolMap = true;
            state.otherClasses = { "1A": false, "2A": false, "3A": false, "4A": false };
            state.selectedTeam = school;
            state.playedTeam = school;
            dialog.classList.add("map-view");
            dialog.showModal();
            render();
        }).catch(function (error) {
            console.error("Unable to open team map:", error);
            window.alert("The team map is unavailable right now.");
        });
    };
}());
