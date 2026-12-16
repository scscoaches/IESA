(function () {
    "use strict";
    // All-time stats popup: every school's state finishes and postseason record
    // from all-time.json (Build-IesaAllTime.ps1) at the sport's site root.
    // header-menu.js loads this on demand; elements with data-all-time open it too.
    var script = document.currentScript;
    var dataUrl = new URL("../all-time.json", script.src).href;
    var team = window.iesaMyTeam;
    var dialog, table, head, body, scroll, picker, search, data = null, loading = null, headWatcher = null;
    var playerView, schoolControls, schoolScroll, schoolButton, playerButton, playerData, playerLoading;
    if (!document.querySelector('link[href*="all-time.css"]')) {
        var styles = document.createElement("link");
        styles.rel = "stylesheet";
        styles.href = new URL("all-time.css", script.src).href + (new URL(script.src).search || "");
        document.head.appendChild(styles);
    }

    // Columns of all-time.json, per school and grade.
    var T = 0, SECOND = 1, THIRD = 2, FOURTH = 3, TRIPS = 4, SW = 5, SL = 6, SECT = 7, REG = 8, PW = 9, PL = 10, LAST = 11, FIRST = 12;
    function pct(w, l) { return w + l ? w / (w + l) : -1; }
    function record(w, l) { return w + "-" + l; }
    function topFour(s) { return s[T] + s[SECOND] + s[THIRD] + s[FOURTH]; }
    var COLUMNS = [
        { label: "#" },
        { label: "School", text: true },
        { label: "Titles", title: "State championships", value: function (s) { return s[T]; } },
        { label: "2nd", title: "State runner-up", value: function (s) { return s[SECOND]; } },
        { label: "3rd", title: "State third place", value: function (s) { return s[THIRD]; } },
        { label: "4th", title: "State fourth place", value: function (s) { return s[FOURTH]; } },
        { label: "Top 4", title: "Top-four state finishes", value: topFour },
        { label: "Trips", title: "State tournament appearances", value: function (s) { return s[TRIPS]; } },
        { label: "State W-L", title: "State tournament games won and lost", value: function (s) { return s[SW] * 1000 - s[SL]; }, show: function (s) { return record(s[SW], s[SL]); } },
        { label: "State %", title: "State tournament winning percentage", value: function (s) { return pct(s[SW], s[SL]); }, show: function (s) { var p = pct(s[SW], s[SL]); return p < 0 ? "\u2014" : p.toFixed(3).replace(/^0/, ""); } },
        { label: "Sect.", title: "Sectional titles", value: function (s) { return s[SECT]; } },
        { label: "Reg.", title: "Regional titles", value: function (s) { return s[REG]; } },
        { label: "Playoff W-L", title: "Regional, sectional and state games won and lost", value: function (s) { return s[PW] * 1000 - s[PL]; }, show: function (s) { return record(s[PW], s[PL]); } },
        { label: "Last title", title: "Most recent state championship", value: function (s) { return s[LAST]; }, show: function (s) { return s[LAST] || "\u2014"; } },
        { label: "First trip", title: "First state tournament appearance", value: function (s) { return s[FIRST] ? -s[FIRST] : -9999; }, show: function (s) { return s[FIRST] || "\u2014"; } }
    ];
    var state = { sort: 2, ascending: false, grade: "all" };

    function element(tag, className, text) {
        var node = document.createElement(tag);
        if (className) { node.className = className; }
        if (text !== undefined) { node.textContent = text; }
        return node;
    }

    // Sums one school's counters for the chosen grade ("all": every grade).
    function totals(school) {
        var sum = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
        Object.keys(school.g).forEach(function (g) {
            if (state.grade !== "all" && g !== state.grade) { return; }
            var counts = school.g[g];
            for (var i = 0; i <= PL; i++) { sum[i] += counts[i]; }
            if (counts[LAST] > sum[LAST]) { sum[LAST] = counts[LAST]; }
            if (counts[FIRST] && (!sum[FIRST] || counts[FIRST] < sum[FIRST])) { sum[FIRST] = counts[FIRST]; }
        });
        return sum;
    }

    function mine(name) { return !!(team && team.matches(name)); }

    function renderPicker() {
        // Ungraded results (girls' combined 1979-1985, boys' weight divisions) count under All.
        var options = [["all", "All"], ["7th", "7th"], ["8th", "8th"]];
        picker.replaceChildren();
        options.forEach(function (option) {
            var button = element("button", option[0] === state.grade ? "active" : "", option[1]);
            button.type = "button";
            if (option[2]) { button.title = option[2]; }
            button.setAttribute("aria-pressed", String(option[0] === state.grade));
            button.addEventListener("click", function () { state.grade = option[0]; renderPicker(); render(); });
            picker.appendChild(button);
        });
    }

    function message(text) {
        var row = element("tr");
        var cell = element("td", "all-time-empty", text);
        cell.colSpan = COLUMNS.length;
        row.appendChild(cell);
        body.replaceChildren(row);
    }

    function render() {
        var query = search.value.trim().toLowerCase();
        var column = COLUMNS[state.sort];
        // Every school with a postseason result (state trip, regional or sectional game).
        var rows = data.schools.map(function (school) { return { name: school.name, s: totals(school) }; })
            .filter(function (row) { return row.s.some(function (v, i) { return i <= PL && v; }); });
        rows.sort(function (a, b) {
            var order = column.text ? a.name.localeCompare(b.name) : column.value(a.s) - column.value(b.s);
            if (!state.ascending) { order = -order; }
            // Ties: more titles, more top-four finishes, more trips, then name.
            return order || b.s[T] - a.s[T] || topFour(b.s) - topFour(a.s) || b.s[TRIPS] - a.s[TRIPS] || a.name.localeCompare(b.name);
        });
        Array.prototype.forEach.call(head.rows[0].cells, function (th, index) {
            if (index === state.sort) { th.setAttribute("aria-sort", state.ascending ? "ascending" : "descending"); }
            else { th.removeAttribute("aria-sort"); }
        });
        body.replaceChildren();
        var myRow = null;
        rows.forEach(function (row, index) {
            var rank = String(index + 1);
            if (query && row.name.toLowerCase().indexOf(query) < 0) { return; }
            var tr = element("tr");
            if (mine(row.name)) { tr.className = "my-team-row"; myRow = myRow || tr; }
            COLUMNS.forEach(function (c, index) {
                var text = index === 0 ? rank : c.text ? row.name : c.show ? String(c.show(row.s)) : String(c.value(row.s));
                tr.appendChild(element("td", text === "0" || text === "0-0" ? "zero" : "", text));
            });
            body.appendChild(tr);
        });
        if (!body.rows.length) { message("No school matches \u201c" + search.value.trim() + "\u201d."); }
        // Like the rankings, the team's row sticks to the bottom (or under the header).
        if (myRow) {
            var pin = function () {
                var height = head.getBoundingClientRect().height + "px";
                Array.prototype.forEach.call(myRow.cells, function (cell) { cell.style.top = height; });
            };
            pin();
            if (window.ResizeObserver) {
                if (headWatcher) { headWatcher.disconnect(); }
                headWatcher = new ResizeObserver(pin);
                headWatcher.observe(head);
            }
        }
    }

    function buildPlayerView() {
        var view = element("section", "player-stats");
        view.hidden = true;
        var controls = element("div", "player-stats-controls");
        var input = element("input");
        input.type = "search";
        input.placeholder = "Find a player or school";
        input.setAttribute("aria-label", "Find a player or school");
        controls.appendChild(input);
        function buttonGroup(label, options) {
            var group = element("div", "updates-window player-filter");
            group.setAttribute("role", "group");
            group.setAttribute("aria-label", label);
            var control = { value: "all" };
            options.forEach(function (option) {
                var button = element("button", option[0] === control.value ? "active" : "", option[1]);
                button.type = "button";
                button.setAttribute("aria-pressed", option[0] === control.value ? "true" : "false");
                button.addEventListener("click", function () {
                    control.value = option[0];
                    Array.prototype.forEach.call(group.querySelectorAll("button"), function (item) {
                        var selected = item === button;
                        item.classList.toggle("active", selected);
                        item.setAttribute("aria-pressed", selected ? "true" : "false");
                    });
                    if (playerData) { renderPlayers(); }
                });
                group.appendChild(button);
            });
            controls.appendChild(group);
            return control;
        }
        var grade = buttonGroup("Player grade", [["all", "All"], ["7th", "7th"], ["8th", "8th"]]);
        var division = buttonGroup("Player class", [["all", "All"], ["1A", "1A"], ["2A", "2A"], ["3A", "3A"], ["4A", "4A"], ["A", "A"], ["AA", "AA"]]);
        view.appendChild(controls);
        var partialNotice = element("p", "player-stats-note");
        partialNotice.hidden = true;
        partialNotice.setAttribute("aria-live", "polite");
        view.appendChild(partialNotice);
        var playerScroll = element("div", "all-time-scroll player-stats-scroll");
        var playerTable = element("table");
        playerTable.id = "player-stats-table";
        playerTable.setAttribute("aria-label", "State finals player stats");
        var header = element("thead"), row = element("tr");
        var sortKey = "points", ascending = false, expandedPlayers = new Set();
        var playerColumns = [
            { label: "#" }, { label: "Player", key: "name", text: true }, { label: "School", key: "school", text: true },
            { label: "Year", key: "year" }, { label: "Grade", key: "grade", text: true }, { label: "Class", key: "division", text: true },
            { label: "Points", key: "points", title: "State finals points" },
            { label: "Best game", key: "best", title: "Most points in a game" },
            { label: "FG", key: "fg", title: "State finals field goals" },
            { label: "Best FG", key: "bestFg", title: "Most field goals in a game" },
            { label: "3PT", key: "three", title: "State finals three-point field goals made" },
            { label: "Best 3PT", key: "bestThree", title: "Most three-point field goals made in a game" },
            { label: "FT-FTA", key: "ft", title: "State finals free throws made and attempted" },
            { label: "Best FT", key: "bestFt", title: "Most free throws made in a game" }
        ];
        playerColumns.forEach(function (column) {
            var th = element("th");
            th.scope = "col";
            if (column.title) { th.title = column.title; }
            if (column.key) {
                var button = element("button", "", column.label);
                button.type = "button";
                button.addEventListener("click", function () {
                    ascending = sortKey === column.key ? !ascending : !!column.text;
                    sortKey = column.key;
                    if (playerData) { renderPlayers(); }
                });
                th.appendChild(button);
            } else { th.textContent = column.label; }
            row.appendChild(th);
        });
        header.appendChild(row);
        playerTable.appendChild(header);
        var rows = element("tbody");
        playerTable.appendChild(rows);
        playerScroll.appendChild(playerTable);
        view.appendChild(playerScroll);

        function messagePlayer(text) {
            var tr = element("tr"), td = element("td", "all-time-empty", text);
            td.colSpan = playerColumns.length;
            tr.appendChild(td);
            rows.replaceChildren(tr);
        }
        function combinePlayers(entries) {
            var identities = new Map(), careers = [];
            function confirmedCareer(p) {
                if (team.sport.sport === "boys") {
                    return p.school === "Harvey Brooks" && p.name === "Dennis Crisler" &&
                        p.year === 2006 && p.grade === "8th" && p.division === "AA" &&
                        ["1", "15"].indexOf(p.number) >= 0;
                }
                if (team.sport.sport !== "girls") { return false; }
                if (p.school === "Edwardsville Liberty" && p.name === "Cierra Gaines" &&
                    p.year === 2005 && p.grade === "7th" && p.division === "AA") {
                    return ["10", "24"].indexOf(p.number) >= 0;
                }
                if (p.school === "Chatham Glenwood" && p.name === "Alexa Frank" &&
                    p.year === 2005 && p.grade === "8th" && p.division === "AA") {
                    return ["40", "44"].indexOf(p.number) >= 0;
                }
                if (p.school === "Lincoln West Lincoln-Broadwell" &&
                    p.name === "Kloe Froebe" && p.number === "5" && p.division === "1A" &&
                    p.year >= 2016 && p.year <= 2019) { return true; }
                var entry = [p.year, p.grade, p.number].join("|");
                if (p.school === "Springfield Christian" && p.name === "Mel Bremhorst" && p.division === "1A") {
                    return ["2007|7th|35", "2008|7th|34", "2008|8th|4", "2009|8th|21"].indexOf(entry) >= 0;
                }
                if (p.school === "Springfield Christian" && p.name === "Kate Varner" && p.division === "1A") {
                    return ["2007|7th|25", "2008|7th|15", "2008|8th|25", "2009|8th|15"].indexOf(entry) >= 0;
                }
                if (p.school === "Teutopolis" && p.name === "Katie Kremer" && p.division === "3A") {
                    return ["2017|7th|4", "2017|7th|40", "2018|8th|40"].indexOf(entry) >= 0;
                }
                if (p.school === "Mt. Sterling Brown County" && p.division === "2A") {
                    if (p.name === "Madison Kassing") {
                        return ["2024|7th|2", "2025|7th|24", "2025|8th|24"].indexOf(entry) >= 0;
                    }
                    if (p.name === "Madison Ebbing") {
                        return ["2024|7th|4", "2025|7th|04", "2025|8th|04"].indexOf(entry) >= 0;
                    }
                    if (p.name === "Aurie Lichtsinn") {
                        return ["2024|7th|20", "2025|7th|35", "2025|8th|35"].indexOf(entry) >= 0;
                    }
                }
                return false;
            }
            entries.forEach(function (player) {
                var key = JSON.stringify([player.school.toLowerCase(), player.name.toLowerCase(), confirmedCareer(player)]);
                if (!identities.has(key)) { identities.set(key, []); }
                identities.get(key).push(player);
            });
            function addGroup(group) {
                var years = new Set(group.map(function (p) { return p.year; }));
                var compatibleGrades = Array.from(years).every(function (year) {
                    var sameYear = group.filter(function (p) { return p.year === year; });
                    return sameYear.length === 1 || (sameYear.length === 2 &&
                        sameYear[0].grade !== sameYear[1].grade &&
                        ["7th", "8th"].indexOf(sameYear[0].grade) >= 0 &&
                        ["7th", "8th"].indexOf(sameYear[1].grade) >= 0 &&
                        sameYear[0].division === sameYear[1].division);
                });
                if (group[group.length - 1].year - group[0].year > 3 || (!compatibleGrades && !confirmedCareer(group[0]))) {
                    group.forEach(function (p) { addGroup([p]); });
                    return;
                }
                var selected = group.filter(function (p) {
                    return (grade.value === "all" || p.grade === grade.value) &&
                        (division.value === "all" || p.division === division.value);
                });
                if (!selected.length) { return; }
                var result = addTotals(selected), breakdown = new Map();
                selected.forEach(function (p) {
                    var key = JSON.stringify([p.year, p.grade]);
                    if (!breakdown.has(key)) { breakdown.set(key, []); }
                    breakdown.get(key).push(p);
                });
                result.breakdown = breakdown.size > 1 ? Array.from(breakdown.values()).map(addTotals).sort(function (a, b) {
                    return a.year - b.year || a.grade.localeCompare(b.grade);
                }) : [];
                result.careerKey = JSON.stringify([result.school, result.name, group.map(function (p) {
                    return [p.year, p.grade, p.division, p.number];
                })]);
                careers.push(result);
            }
            function addTotals(selected) {
                var result = Object.assign({}, selected[0]);
                selected.slice(1).forEach(function (p) {
                    ["points", "two", "three", "fg", "ft"].forEach(function (key) { result[key] += p[key]; });
                    result.fta = result.fta === null || p.fta === null ? null : result.fta + p.fta;
                    [["best", "url"], ["bestFg", "fgUrl"], ["bestThree", "threeUrl"], ["bestFt", "ftUrl"]].forEach(function (pair) {
                        if (p[pair[0]] > result[pair[0]]) { result[pair[0]] = p[pair[0]]; result[pair[1]] = p[pair[1]]; }
                    });
                });
                var lastYear = selected[selected.length - 1].year;
                result.yearLabel = result.year === lastYear ? String(result.year) : result.year + "-" + lastYear;
                result.grade = Array.from(new Set(selected.map(function (p) { return p.grade; }))).sort().join(", ");
                result.division = Array.from(new Set(selected.map(function (p) { return p.division; }))).sort().join(", ");
                result.alias = selected.map(function (p) { return p.alias || ""; }).join(" ");
                return result;
            }
            identities.forEach(function (items) {
                items.sort(function (a, b) { return a.year - b.year; });
                var group = [];
                items.forEach(function (p) {
                    if (group.length && p.year - group[group.length - 1].year > 3) {
                        addGroup(group);
                        group = [];
                    }
                    group.push(p);
                });
                if (group.length) { addGroup(group); }
            });
            return careers;
        }
        function applyConfirmedNameAlias(school, game, p, item) {
            if (team.sport.sport !== "girls") { return; }
            if (school.name !== "Mt. Sterling Brown County" || game.className !== "2A") { return; }
            var entry = [game.year, game.grade, p.name, p.number].join("|");
            if (["2024|7th|Madi Kassing|2", "2025|7th|Madison Kassing|24", "2025|8th|Madison Kassing|24"].indexOf(entry) >= 0) {
                item.name = "Madison Kassing";
                item.alias = "Madi Kassing";
            } else if (["2024|7th|Maddie Ebbing|4", "2025|7th|Madison Ebbing|04", "2025|8th|Madison Ebbing|04"].indexOf(entry) >= 0) {
                item.name = "Madison Ebbing";
                item.alias = "Maddie Ebbing";
            } else if (["2024|7th|Aurie Lichstinn|20", "2025|7th|Aurie Lichtsinn|35", "2025|8th|Aurie Lichtsinn|35"].indexOf(entry) >= 0) {
                item.name = "Aurie Lichtsinn";
                item.alias = "Aurie Lichstinn";
            }
        }
        function renderPlayers() {
            if (!playerData.games.length) {
                messagePlayer("No state finals player stats are available yet.");
                return;
            }
            var players = new Map();
            playerData.games.forEach(function (game) {
                game.teams.forEach(function (school) {
                    school.players.forEach(function (p) {
                        var key = JSON.stringify([game.year, game.grade, game.className, school.name, p.number, p.name]);
                        var item = players.get(key);
                        if (!item) {
                            item = { name: p.name, school: school.name, number: p.number, year: game.year, grade: game.grade, division: game.className,
                                points: 0, two: 0, three: 0, fg: 0, ft: 0, fta: 0, best: -1,
                                bestFg: -1, bestThree: -1, bestFt: -1, url: "", fgUrl: "", threeUrl: "", ftUrl: "" };
                            if (team.sport.sport === "girls" && school.name === "Springfield Christian" && p.number === "35" && game.className === "2A") {
                                if (game.year === 2024 && game.grade === "7th" && p.name === "Rosetta Maurer") {
                                    item.name = "Rosie Maurer";
                                    item.alias = "Rosetta Maurer";
                                }
                                if (game.year === 2025 && game.grade === "8th" && p.name === "Rosie Maurer") { item.alias = "Rosetta Maurer"; }
                            }
                            if (team.sport.sport === "girls" && school.name === "Ottawa Wallace" && game.className === "1A" &&
                                ((game.year === 2022 && game.grade === "7th" && p.number === "34" && p.name === "Kayjah Frolich") ||
                                 (game.year === 2023 && game.grade === "8th" && p.number === "15" && p.name === "Kayjah Frohlich"))) {
                                item.name = "Kayjah Frolich";
                                item.alias = "Kayjah Frohlich";
                            }
                            applyConfirmedNameAlias(school, game, p, item);
                            players.set(key, item);
                        }
                        item.points += p.points;
                        item.two += p.two;
                        item.three += p.three;
                        item.fg += p.two + p.three;
                        item.ft += p.ft;
                        item.fta = item.fta === null || p.fta === null ? null : item.fta + p.fta;
                        if (p.points > item.best) { item.best = p.points; item.url = game.url; }
                        if (p.two + p.three > item.bestFg) { item.bestFg = p.two + p.three; item.fgUrl = game.url; }
                        if (p.three > item.bestThree) { item.bestThree = p.three; item.threeUrl = game.url; }
                        if (p.ft > item.bestFt) { item.bestFt = p.ft; item.ftUrl = game.url; }
                    });
                });
            });
            var query = input.value.trim().toLowerCase();
            var list = combinePlayers(Array.from(players.values())).filter(function (p) {
                return p.two || p.three || p.fta || p.points;
            }).sort(function (a, b) {
                var order = typeof a[sortKey] === "string" ? a[sortKey].localeCompare(b[sortKey]) : a[sortKey] - b[sortKey];
                return (ascending ? order : -order) || b.points - a.points || a.name.localeCompare(b.name) || a.school.localeCompare(b.school);
            });
            Array.prototype.forEach.call(row.cells, function (th, index) {
                if (playerColumns[index].key === sortKey) { th.setAttribute("aria-sort", ascending ? "ascending" : "descending"); }
                else { th.removeAttribute("aria-sort"); }
            });
            rows.replaceChildren();
            function appendPlayer(p, rank, isYear) {
                var tr = element("tr");
                if (isYear) { tr.className = "player-year-row"; }
                [rank, p.name, p.school, p.yearLabel, p.grade, p.division, p.points].forEach(function (value, column) {
                    var cell = element("td");
                    if (column === 1 && p.breakdown && p.breakdown.length) {
                        var expanded = expandedPlayers.has(p.careerKey);
                        var toggle = element("button", "player-year-toggle", p.name);
                        toggle.type = "button";
                        toggle.setAttribute("aria-expanded", String(expanded));
                        toggle.setAttribute("aria-label", (expanded ? "Hide" : "Show") + " stats by year and grade for " + p.name);
                        toggle.dataset.careerKey = p.careerKey;
                        toggle.addEventListener("click", function () {
                            var top = playerScroll.scrollTop;
                            if (expandedPlayers.has(p.careerKey)) { expandedPlayers.delete(p.careerKey); }
                            else { expandedPlayers.add(p.careerKey); }
                            renderPlayers();
                            Array.prototype.forEach.call(rows.querySelectorAll(".player-year-toggle"), function (button) {
                                if (button.dataset.careerKey === p.careerKey) { button.focus(); }
                            });
                            playerScroll.scrollTop = top;
                        });
                        cell.appendChild(toggle);
                    } else { cell.textContent = String(value); }
                    tr.appendChild(cell);
                });
                function gameCell(value, url, label) {
                    var cell = element("td"), link = element("a", "", String(value));
                    link.href = url;
                    link.target = "_blank";
                    link.rel = "noopener noreferrer";
                    link.setAttribute("aria-label", p.name + ": " + value + " " + label + ", view IESA box score");
                    cell.appendChild(link);
                    tr.appendChild(cell);
                }
                gameCell(p.best, p.url, "points");
                tr.appendChild(element("td", "", String(p.fg)));
                gameCell(p.bestFg, p.fgUrl, "field goals");
                tr.appendChild(element("td", "", String(p.three)));
                gameCell(p.bestThree, p.threeUrl, "three-point field goals");
                var freeThrows = element("td", "", p.ft + "-" + (p.fta === null ? "?" : p.fta));
                if (p.fta === null) { freeThrows.title = "Free throw attempts are unavailable for at least one game"; }
                tr.appendChild(freeThrows);
                gameCell(p.bestFt, p.ftUrl, "free throws");
                rows.appendChild(tr);
            }
            list.forEach(function (p, index) {
                if (query && (p.name + " " + p.school + " " + (p.alias || "")).toLowerCase().indexOf(query) < 0) { return; }
                appendPlayer(p, index + 1, false);
                if (p.breakdown && expandedPlayers.has(p.careerKey)) {
                    p.breakdown.forEach(function (entry) { appendPlayer(entry, "", true); });
                }
            });
            if (!rows.rows.length) { messagePlayer("No players match the selected filters."); }
            playerScroll.scrollTop = 0;
        }
        input.addEventListener("input", function () {
            if (playerData) { renderPlayers(); }
        });
        view.load = function () {
            if (playerData) { renderPlayers(); return; }
            messagePlayer("Loading player stats\u2026");
            if (!playerLoading) {
                var indexUrl = new URL("../player-stats-index.json", script.src).href;
                playerLoading = fetch(indexUrl, { cache: "no-store" }).then(function (response) {
                    if (!response.ok) { throw new Error("player-stats-index.json returned HTTP " + response.status); }
                    return response.json();
                }).then(function (index) {
                    if (!Array.isArray(index.years) || index.years.some(function (year) {
                        return !Number.isInteger(year) || year < 1900 || year > 2100;
                    }) || new Set(index.years).size !== index.years.length) {
                        throw new Error("Invalid player statistics index.");
                    }
                    return Promise.all(index.years.map(function (year) {
                        var url = new URL("../player-stats-" + year + ".json", script.src).href;
                        return fetch(url, { cache: "no-store" }).then(function (response) {
                            if (!response.ok) { throw new Error("player-stats-" + year + ".json returned HTTP " + response.status); }
                            return response.json();
                        }).then(function (loaded) {
                            if (loaded.year !== year || loaded.sport !== team.sport.sport || !Array.isArray(loaded.games) ||
                                (Object.prototype.hasOwnProperty.call(loaded, "complete") && typeof loaded.complete !== "boolean")) {
                                throw new Error("Invalid " + year + " player statistics.");
                            }
                            return { games: loaded.games.map(function (game) { return Object.assign({}, game, { year: year }); }),
                                incompleteYear: loaded.complete === false ? year : null };
                        });
                    }));
                }).then(function (seasons) {
                    return { games: [].concat.apply([], seasons.map(function (season) { return season.games; })),
                        incompleteYears: seasons.map(function (season) { return season.incompleteYear; }).filter(function (year) { return year !== null; }) };
                });
            }
            playerLoading.then(function (loaded) {
                playerData = loaded;
                partialNotice.hidden = !loaded.incompleteYears.length;
                partialNotice.textContent = loaded.incompleteYears.join(", ") + " state finals player stats are incomplete.";
                renderPlayers();
            }).catch(function (error) {
                playerLoading = null;
                console.error("Unable to load player stats:", error);
                messagePlayer("Player stats are unavailable right now.");
            });
        };
        return view;
    }

    function build() {
        dialog = element("dialog");
        dialog.id = "all-time-dialog";
        var title = element("div", "dialog-head");
        title.appendChild(element("strong", "", "All-time stats"));
        var close = element("button", "", "\u00d7");
        close.type = "button";
        close.setAttribute("aria-label", "Close");
        close.addEventListener("click", function () { dialog.close(); });
        title.appendChild(close);
        dialog.appendChild(title);
        if (team && team.sport && (team.sport.sport === "girls" || team.sport.sport === "boys")) {
            var sections = element("div", "updates-window all-time-sections");
            sections.setAttribute("role", "group");
            sections.setAttribute("aria-label", "Stats section");
            schoolButton = element("button", "active", "Schools");
            playerButton = element("button", "", "Players");
            schoolButton.setAttribute("aria-pressed", "true");
            playerButton.setAttribute("aria-pressed", "false");
            [schoolButton, playerButton].forEach(function (button) { button.type = "button"; sections.appendChild(button); });
            var official = element("a", "all-time-records-link", "IESA individual records");
            official.href = "https://www.iesa.org/activities/" + team.sport.code + "/records_Individual.asp";
            official.target = "_blank";
            official.rel = "noopener noreferrer";
            sections.appendChild(official);
            dialog.appendChild(sections);
            schoolButton.addEventListener("click", function () {
                schoolControls.hidden = false; schoolScroll.hidden = false; playerView.hidden = true;
                schoolButton.classList.add("active"); playerButton.classList.remove("active");
                schoolButton.setAttribute("aria-pressed", "true"); playerButton.setAttribute("aria-pressed", "false");
            });
            playerButton.addEventListener("click", function () {
                schoolControls.hidden = true; schoolScroll.hidden = true; playerView.hidden = false;
                playerButton.classList.add("active"); schoolButton.classList.remove("active");
                playerButton.setAttribute("aria-pressed", "true"); schoolButton.setAttribute("aria-pressed", "false");
                playerView.load();
            });
        }
        var controls = element("div", "all-time-controls");
        schoolControls = controls;
        search = element("input");
        search.type = "search";
        search.placeholder = "Find a school";
        search.setAttribute("aria-label", "Find a school");
        search.autocomplete = "off";
        search.addEventListener("input", function () { if (data) { render(); scroll.scrollTop = 0; } });
        controls.appendChild(search);
        picker = element("div", "updates-window");
        picker.setAttribute("role", "group");
        picker.setAttribute("aria-label", "Grade");
        controls.appendChild(picker);
        dialog.appendChild(controls);
        scroll = element("div", "all-time-scroll");
        schoolScroll = scroll;
        table = element("table");
        table.id = "all-time-table";
        table.setAttribute("aria-label", "All-time stats by school");
        head = element("thead");
        var headRow = element("tr");
        COLUMNS.forEach(function (column, index) {
            var th = element("th");
            th.scope = "col";
            if (column.title) { th.title = column.title; }
            if (index === 0) { th.textContent = column.label; headRow.appendChild(th); return; }
            var button = element("button", "", column.label);
            button.type = "button";
            button.addEventListener("click", function () {
                state.ascending = state.sort === index ? !state.ascending : !!column.text;
                state.sort = index;
                render();
                scroll.scrollTop = 0;
            });
            th.appendChild(button);
            headRow.appendChild(th);
        });
        head.appendChild(headRow);
        table.appendChild(head);
        body = element("tbody");
        table.appendChild(body);
        scroll.appendChild(table);
        dialog.appendChild(scroll);
        if (playerButton) {
            playerView = buildPlayerView();
            dialog.appendChild(playerView);
        }
        document.body.appendChild(dialog);
    }

    function load() {
        if (!loading) {
            loading = fetch(dataUrl, { cache: "no-store" }).then(function (response) {
                if (!response.ok) { throw new Error("all-time.json returned HTTP " + response.status); }
                return response.json();
            });
            loading.catch(function () { loading = null; });
        }
        return loading;
    }

    function open() {
        if (!dialog) { build(); }
        if (!dialog.open) { dialog.showModal(); }
        if (data) { render(); return; }
        message("Loading all-time stats\u2026");
        load().then(function (loaded) {
            data = loaded;
            renderPicker();
            render();
        }).catch(function (error) {
            console.error("Unable to load all-time stats:", error);
            message("All-time stats are unavailable right now.");
        });
    }

    window.iesaAllTime = { open: open };
    Array.prototype.forEach.call(document.querySelectorAll("[data-all-time]"), function (link) {
        link.addEventListener("click", function (event) { event.preventDefault(); open(); });
    });
}());
