(function () {
    "use strict";
    // The visitor's own team: highlighted in every bracket and marked with a
    // trophy in the year menu for a top-four state finish (a medal for other
    // state trips, a bronze medal for a regional title).
    // Saved per browser; Springfield Christian until a visitor picks another.
    var root = new URL("../", document.currentScript.src);
    // Each sport is its own copy of the site (girls/, boys/) running this same
    // script, so the sport comes from the address. Girls keep the original keys.
    var SPORTS = {
        girls: { sport: "girls", name: "Girls Basketball", code: "gbk", activityCode: "GBK", storagePrefix: "iesa-" },
        boys: { sport: "boys", name: "Boys Basketball", code: "bbk", activityCode: "BBK", storagePrefix: "iesa-boys-" }
    };
    var sport = /\/boys\/$/i.test(root.pathname) ? SPORTS.boys : SPORTS.girls;
    var STORAGE_KEY = sport.storagePrefix + "my-team";
    var DEFAULT_PAGE_KEY = "iesa-default-page";
    var WORKFLOW_KEY = "iesa-score-workflow-shortcut";
    var workflowShortcut = false;
    var workflowPageUrl = new URL(window.location.href);
    var workflowRequest = workflowPageUrl.searchParams.get("scoreActions");
    try {
        if (workflowRequest === "1") {
            window.localStorage.setItem(WORKFLOW_KEY, "1");
        } else if (workflowRequest === "0") {
            window.localStorage.removeItem(WORKFLOW_KEY);
        }
        workflowShortcut = window.localStorage.getItem(WORKFLOW_KEY) === "1";
    } catch (error) {
        console.warn("Unable to save the score workflow shortcut:", error);
        if (workflowRequest === "1" || workflowRequest === "0") {
            window.alert("The score workflow shortcut could not be saved. Check your browser storage settings.");
        }
    }
    if (workflowRequest === "1" || workflowRequest === "0") {
        workflowPageUrl.searchParams.delete("scoreActions");
        try {
            window.history.replaceState(window.history.state, "", workflowPageUrl.href);
        } catch (error) {
            console.warn("Unable to remove the score workflow option from the address:", error);
        }
    }
    // Every name the chosen school appears under (IESA sometimes drops or adds
    // the town), saved with the choice so highlighting needs no extra request.
    var KEYS_KEY = sport.storagePrefix + "my-team-keys";
    var DEFAULT_TEAM = "Springfield Christian";
    var PLACES = ["state champion", "state runner-up", "third place", "fourth place"];
    var ORDINALS = ["1st", "2nd", "3rd", "4th"];
    // The furthest a team went when it did not finish in the state top four,
    // by honors.json level (1 regional runner-up ... 4 state tournament).
    var FURTHEST = [null, "Regional runner-up", "Regional champion", "Sectional runner-up", "Sectional champion"];
    var FURTHEST_MARKS = [null, "\uD83D\uDD39", "\uD83E\uDD49", "\uD83E\uDD49", "\uD83C\uDFC5"];
    var files = {};

    // Must match Get-TeamKey in Build-IesaTeamIndex.ps1: records, "(Co-op)",
    // possessive 's, periods and hyphens do not distinguish schools.
    function key(name) {
        return String(name || "").replace(/\s*\(\d+-\d+\)\s*$/, "").replace(/\s*\(co-?op\)\s*$/i, "")
            .toLowerCase().replace(/['\u2019]s\b/g, "").replace(/\./g, "").replace(/-/g, " ")
            .replace(/\s+/g, " ").trim();
    }

    function stored() {
        try {
            var value = window.localStorage.getItem(STORAGE_KEY);
            return value === null ? DEFAULT_TEAM : value;
        } catch (error) {
            return DEFAULT_TEAM;
        }
    }

    // Shared team links also make their sport the visitor's default home page.
    var linkedTeam = new URLSearchParams(window.location.search).get("team");
    var linkedGender = new URLSearchParams(window.location.search).get("gender");
    var linkedSport = linkedGender === "girls" || linkedGender === "boys" ? linkedGender : sport.sport;
    if (linkedTeam !== null && linkedTeam.trim()) {
        try {
            window.localStorage.setItem(DEFAULT_PAGE_KEY, linkedSport);
        } catch (error) {
            console.warn("Unable to save the default page from this shared link:", error);
        }
    }
    if (linkedTeam !== null && linkedTeam.trim() && linkedTeam.trim() !== stored()) {
        try {
            window.localStorage.setItem(STORAGE_KEY, linkedTeam.trim());
            window.localStorage.removeItem(KEYS_KEY);
        } catch (error) { /* private browsing: use it for this page only */ }
    }

    var name = linkedTeam !== null && linkedTeam.trim() ? linkedTeam.trim() : stored();
    var myKey = key(name);
    var myKeys = [myKey];
    try {
        var savedKeys = JSON.parse(window.localStorage.getItem(KEYS_KEY) || "null");
        if (Array.isArray(savedKeys) && savedKeys.indexOf(myKey) >= 0) { myKeys = savedKeys; }
    } catch (error) { /* keep the single key */ }

    function matches(team) { return !!myKey && myKeys.indexOf(key(team)) >= 0; }

    // The index of a school in teams.json, following known name aliases.
    function indexOf(teams, schoolKey) {
        var aliases = teams.aliases || {};
        if (Object.prototype.hasOwnProperty.call(aliases, schoolKey)) { return aliases[schoolKey]; }
        return (teams.names || []).findIndex(function (school) { return key(school) === schoolKey; });
    }

    function keysFor(teams, schoolKey) {
        var index = indexOf(teams, schoolKey);
        if (index < 0) { return [schoolKey]; }
        var keys = [key(teams.names[index])];
        Object.keys(teams.aliases || {}).forEach(function (alias) {
            if (teams.aliases[alias] === index) { keys.push(alias); }
        });
        if (keys.indexOf(schoolKey) < 0) { keys.push(schoolKey); }
        return keys;
    }

    function saveKeys(keys) {
        try { window.localStorage.setItem(KEYS_KEY, JSON.stringify(keys)); } catch (error) { /* best effort */ }
    }

    function sportRoot(selectedSport) {
        return selectedSport && selectedSport !== sport.sport ? new URL("../" + selectedSport + "/", root) : root;
    }

    function load(file, selectedSport) {
        var url = new URL(file, sportRoot(selectedSport)).href;
        if (!files[url]) {
            files[url] = fetch(url, { cache: "no-store" }).then(function (response) {
                if (!response.ok) { throw new Error(file + " returned HTTP " + response.status); }
                return response.json();
            });
        }
        return files[url];
    }

    // Every top-four state finish of the chosen team, newest first.
    function finishes(selectedSport, school) {
        if (!(school || myKey)) { return Promise.resolve([]); }
        var teamKeys = school ? [key(school)] : myKeys.slice();
        return Promise.all([load("placements.json", selectedSport), load("teams.json", selectedSport)]).then(function (loaded) {
            var placements = loaded[0];
            var teams = loaded[1];
            teamKeys.slice().forEach(function (teamKey) {
                keysFor(teams, teamKey).forEach(function (alias) {
                    if (teamKeys.indexOf(alias) < 0) { teamKeys.push(alias); }
                });
            });
            var found = [];
            (placements.results || []).forEach(function (result) {
                (result.places || []).forEach(function (school, index) {
                    if (teamKeys.indexOf(key(school)) >= 0) {
                        found.push({ year: result.year, grade: result.grade, className: result.className,
                            title: result.title, place: index + 1, source: result.source });
                    }
                });
            });
            return found;
        });
    }

    // The team's highest postseason honor by year and grade (see honors.json:
    // 1 regional runner-up, 2 regional champion, 3 sectional runner-up,
    // 4 state tournament, 5 top four).
    function honors(selectedSport, school) {
        if (!(school || myKey)) { return Promise.resolve({}); }
        var teamKeys = school ? [key(school)] : myKeys.slice();
        return Promise.all([load("honors.json", selectedSport), load("teams.json", selectedSport)]).then(function (loaded) {
            teamKeys.slice().forEach(function (teamKey) {
                keysFor(loaded[1], teamKey).forEach(function (alias) {
                    if (teamKeys.indexOf(alias) < 0) { teamKeys.push(alias); }
                });
            });
            var found = {};
            teamKeys.forEach(function (teamKey) {
                var years = (loaded[0].honors || {})[teamKey] || {};
                Object.keys(years).forEach(function (year) {
                    found[year] = found[year] || {};
                    Object.keys(years[year]).forEach(function (grade) {
                        found[year][grade] = Math.max(found[year][grade] || 0, years[year][grade]);
                    });
                });
            });
            return found;
        });
    }

    // The class the chosen team played in that season and grade, if known.
    function classFor(year, grade) {
        if (!myKey) { return Promise.resolve(null); }
        return load("teams.json").then(function (teams) {
            var index = indexOf(teams, myKey);
            var classes = teams.seasons && teams.seasons[year] && teams.seasons[year][grade];
            if (index < 0 || !classes) { return null; }
            var match = Object.keys(classes).filter(function (className) {
                return classes[className].indexOf(index) >= 0;
            })[0];
            return match && match !== "-" ? match : null;
        });
    }

    // The page for a season, class and grade. The first class archived for a
    // year keeps <year>/<grade>; other classes live in <year>/<class>/<grade>.
    function pageUrl(season, className, grade, selectedSport) {
        var folder = !className || className === season.className ? String(season.year) :
            season.year + "/" + className;
        return new URL(folder + "/" + grade + "/index.html", sportRoot(selectedSport)).href;
    }

    // The season, class and grade of the bracket page being viewed, read from its
    // address (<year>/<grade>/ or <year>/<class>/<grade>/), or null elsewhere.
    // The address is used because this script runs before the page's data.js.
    function currentPage() {
        var path = window.location.pathname;
        if (path.indexOf(root.pathname) !== 0) { return null; }
        var match = /^(\d{4})\/(?:([^\/]+)\/)?(7th|8th|combined)\/(?:index\.html)?$/.exec(path.slice(root.pathname.length));
        return match ? { year: Number(match[1]), className: match[2] ? decodeURIComponent(match[2]) : null, grade: match[3] } : null;
    }

    // The page of the class the chosen team played in for the season and grade
    // being viewed, or null when that is this page or the class is unknown.
    function teamClassPage() {
        var page = currentPage();
        if (!page || !myKey) { return Promise.resolve(null); }
        return Promise.all([classFor(page.year, page.grade), load("seasons.json")]).then(function (loaded) {
            var teamClass = loaded[0];
            var season = (loaded[1] || []).filter(function (entry) { return entry.year === page.year; })[0];
            if (!season || !teamClass) { return null; }
            var classes = season.classes || [season.className];
            var pageClass = page.className || season.className;
            return classes.indexOf(teamClass) >= 0 && teamClass !== pageClass ?
                pageUrl(season, teamClass, page.grade) : null;
        });
    }

    function describe(finish) {
        return PLACES[finish.place - 1] + (finish.title ? " (" + finish.title + ")" :
            finish.className ? " (Class " + finish.className + ")" : "");
    }

    // Choosing a team keeps the dialog open so its state finishes can be read;
    // closing the dialog reloads the page to re-highlight brackets and menus.
    var changed = false;
    var renderDialog = null;
    function choose(team, keys) {
        try {
            window.localStorage.setItem(STORAGE_KEY, team);
            window.localStorage.setItem(KEYS_KEY, JSON.stringify(keys || [key(team)]));
        } catch (error) {
            window.alert("Your browser is not allowing this site to save your team.");
            return;
        }
        name = team;
        myKey = key(team);
        myKeys = keys || [myKey];
        changed = true;
        if (renderDialog) { renderDialog(); }
    }

    function element(tag, className, text) {
        var node = document.createElement(tag);
        if (className) { node.className = className; }
        if (text !== undefined) { node.textContent = text; }
        return node;
    }

    function buildDialog() {
        var dialog = element("dialog");
        dialog.id = "my-team-dialog";
        var head = element("div", "dialog-head");
        head.appendChild(element("strong", "", "Settings"));
        var close = element("button", "", "\u00d7");
        close.type = "button";
        close.setAttribute("aria-label", "Close");
        close.addEventListener("click", function () { dialog.close(); });
        head.appendChild(close);
        dialog.appendChild(head);

        var current = element("div", "my-team-current");
        dialog.appendChild(current);

        var picker = element("div");
        dialog.appendChild(picker);
        var label = element("label", "", "Choose a team");
        label.htmlFor = "my-team-search";
        picker.appendChild(label);
        var input = element("input");
        input.id = "my-team-search";
        input.type = "search";
        input.autocomplete = "off";
        input.placeholder = "Search all schools";
        picker.appendChild(input);
        var results = element("div", "my-team-results");
        results.setAttribute("role", "list");
        picker.appendChild(results);

        // The history has its own dialog, opened from the team popup.
        var history = element("div", "my-team-history");
        var historyDialog = element("dialog");
        historyDialog.id = "school-history-dialog";
        var historyHead = element("div", "dialog-head");
        var historyTitle = element("strong", "", "School history");
        historyHead.appendChild(historyTitle);
        var historyClose = element("button", "", "\u00d7");
        historyClose.type = "button";
        historyClose.setAttribute("aria-label", "Close");
        historyClose.addEventListener("click", function () { historyDialog.close(); });
        historyHead.appendChild(historyClose);
        historyDialog.appendChild(historyHead);
        historyDialog.appendChild(history);
        document.body.appendChild(historyDialog);
        var historyToken = 0;

        var names = [];
        var teamsData = { names: [] };
        load("teams.json").then(function (teams) { teamsData = teams; names = teams.names || []; }).catch(function (error) {
            results.textContent = "The team list could not be loaded.";
            console.warn("Unable to load teams:", error);
        });
        input.addEventListener("input", function () {
            var query = key(input.value);
            results.replaceChildren();
            if (query.length < 2) { return; }
            // Older names find the school under its current name.
            var found = {};
            names.forEach(function (school) { if (key(school).indexOf(query) >= 0) { found[school] = true; } });
            Object.keys(teamsData.aliases || {}).forEach(function (alias) {
                if (alias.indexOf(query) >= 0) { found[names[teamsData.aliases[alias]]] = true; }
            });
            var matches = Object.keys(found);
            matches.sort(function (a, b) {
                return (key(a).indexOf(query) === 0 ? 0 : 1) - (key(b).indexOf(query) === 0 ? 0 : 1) ||
                    a.localeCompare(b);
            });
            matches.slice(0, 25).forEach(function (school) {
                var option = element("button", "my-team-option", school);
                option.type = "button";
                option.setAttribute("role", "listitem");
                option.addEventListener("click", function () { choose(school, keysFor(teamsData, key(school))); });
                results.appendChild(option);
            });
            if (!matches.length) { results.appendChild(element("p", "my-team-empty", "No schools match.")); }
        });

        var rendering = 0;
        function render() {
            var token = ++rendering;
            current.replaceChildren(element("h3", "my-team-heading", "My team"),
                element(name ? "strong" : "span", name ? "" : "my-team-empty", name || "None"));
            if (name) {
                var clear = element("button", "my-team-clear", "Clear");
                clear.type = "button";
                clear.addEventListener("click", function () { choose(""); });
                // Copy a link with this team and the selected default sport.
                // Each platform's familiar share symbol: Apple's box and arrow, otherwise
                // Android's three connected dots.
                var apple = /iPhone|iPad|iPod|Macintosh|Mac OS X/.test(navigator.userAgent);
                var shareIcon = apple
                    ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V3M8 7l4-4 4 4M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg>'
                    : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8.2 10.9l7.6-4.4M8.2 13.1l7.6 4.4"/><circle cx="18" cy="5" r="2.8" fill="currentColor" stroke="none"/><circle cx="6" cy="12" r="2.8" fill="currentColor" stroke="none"/><circle cx="18" cy="19" r="2.8" fill="currentColor" stroke="none"/></svg>';
                var copiedIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12l5 5 9-10"/></svg>';
                var share = element("button", "my-team-clear my-team-share", "");
                share.type = "button";
                share.innerHTML = shareIcon;
                share.title = "Copy a link that opens with " + name;
                share.setAttribute("aria-label", share.title);
                var shareStatus = element("span", "my-team-share-status", "");
                shareStatus.setAttribute("role", "status");
                var shareTimer = 0;
                // On a bracket page the link opens the class this team played in for
                // the year and grade being viewed, not the class the sharer is reading.
                // Resolved now so the copy stays inside the click's user gesture.
                var shareHref = window.location.href;
                teamClassPage().then(function (href) {
                    if (href && token === rendering) { shareHref = href; }
                }).catch(function () { /* keep the current page */ });
                share.addEventListener("click", function () {
                    var url = defaultPage === sport.sport ? new URL(shareHref) :
                        new URL("index.html", sportRoot(defaultPage));
                    url.searchParams.delete("v");
                    url.searchParams.set("team", name);
                    url.searchParams.set("gender", defaultPage);
                    var report = function (copied) {
                        share.innerHTML = copied ? copiedIcon : shareIcon;
                        shareStatus.textContent = copied ? "Link copied" : "Copy failed";
                        clearTimeout(shareTimer);
                        shareTimer = setTimeout(function () {
                            share.innerHTML = shareIcon;
                            shareStatus.textContent = "";
                        }, 2500);
                    };
                    var fallback = function () {
                        var field = document.createElement("textarea");
                        field.value = url.href;
                        field.setAttribute("readonly", "");
                        field.style.position = "fixed";
                        field.style.opacity = "0";
                        dialog.appendChild(field);
                        field.select();
                        var copied = false;
                        try { copied = document.execCommand("copy"); } catch (error) { copied = false; }
                        field.remove();
                        report(copied);
                    };
                    if (navigator.clipboard && window.isSecureContext) {
                        navigator.clipboard.writeText(url.href).then(function () { report(true); }, fallback);
                    } else {
                        fallback();
                    }
                });
                var shareWrap = element("span", "my-team-share-wrap", "");
                shareWrap.appendChild(share);
                shareWrap.appendChild(shareStatus);
                current.appendChild(shareWrap);
                current.appendChild(clear);
            }
            picker.hidden = Boolean(name);
            input.value = "";
            results.replaceChildren();
            if (dialog.open) { (name ? clear : input).focus(); }
            if (!name) { historyTitle.textContent = "School history"; history.replaceChildren(); }
        }

        function fillHistory(school) {
            var token = ++historyToken;
            history.replaceChildren();
            historyTitle.textContent = school + " history";
            ["girls", "boys"].forEach(function (historySport) {
                var section = element("section", "finish-" + historySport);
                section.appendChild(element("strong", "", historySport === "girls" ? "Girls" : "Boys"));
                history.appendChild(section);
                Promise.all([finishes(historySport, school), load("seasons.json", historySport),
                    honors(historySport, school).catch(function () { return {}; })]).then(function (loaded) {
                    if (token !== historyToken) { return; }
                    var list = loaded[0];
                    var seasons = loaded[1];
                    var entries = [];
                    list.forEach(function (finish) {
                        var item = element("li");
                        var season = seasons.filter(function (entry) { return entry.year === finish.year; })[0];
                        var text = finish.year + " " + (finish.title ? finish.title :
                            (finish.grade === "combined" ? "Combined" : finish.grade) +
                            " \u2013 " + ORDINALS[finish.place - 1] + (finish.className ? ", Class " + finish.className : ""));
                        if (finish.title) { text += " \u2013 " + ORDINALS[finish.place - 1]; }
                        var classes = season ? (season.classes || [season.className]) : [];
                        if (season && (!finish.className || classes.indexOf(finish.className) >= 0)) {
                            var link = element("a", "", text);
                            var url = new URL(pageUrl(season, finish.className, finish.grade, historySport));
                            if (historySport !== sport.sport || school !== name) {
                                url.searchParams.set("team", school);
                                url.searchParams.set("gender", historySport);
                            }
                            link.href = url.href;
                            item.appendChild(link);
                        } else {
                            item.textContent = text;
                        }
                        item.insertBefore(document.createTextNode("\uD83C\uDFC6 "), item.firstChild);
                        entries.push({ year: finish.year, order: finish.grade === "8th" ? 0 : 10, item: item });
                    });
                    // Regional and sectional wins from honors.json.
                    var found = loaded[2];
                    Object.keys(found).forEach(function (year) {
                        Object.keys(found[year]).forEach(function (grade) {
                            var level = found[year][grade];
                            // Only the highest accomplishment per year; top-four finishes are listed above.
                            var win = level === 4 ? 4 : (level === 2 || level === 3 ? 2 : 0);
                            if (!win || list.some(function (finish) { return String(finish.year) === year && finish.grade === grade; })) { return; }
                            var item = element("li", "", year + " " + (grade === "combined" ? "Combined" : grade) +
                                " \u2013 " + FURTHEST[win]);
                            item.insertBefore(document.createTextNode(FURTHEST_MARKS[win] + " "), item.firstChild);
                            entries.push({ year: Number(year), order: grade === "8th" ? 1 : 11, item: item });
                        });
                    });
                    if (!entries.length) {
                        section.appendChild(element("p", "my-team-empty", "No postseason finishes on record."));
                        return;
                    }
                    entries.sort(function (a, b) { return b.year - a.year || a.order - b.order; });
                    var items = element("ul");
                    entries.forEach(function (entry) { items.appendChild(entry.item); });
                    section.appendChild(items);
                }).catch(function (error) {
                    if (token !== historyToken) { return; }
                    section.appendChild(element("p", "my-team-empty", "The postseason history could not be loaded."));
                    console.warn("Unable to load " + historySport + " postseason history:", error);
                });
            });
        }
        showHistory = function (school) { fillHistory(school); historyDialog.showModal(); };
        renderDialog = render;

        var defaultRow = element("div", "settings-row default-page-row");
        defaultRow.appendChild(element("span", "", "Default"));
        var defaultChoices = element("div", "default-page-options");
        defaultChoices.setAttribute("role", "group");
        defaultChoices.setAttribute("aria-label", "Default");
        var defaultStatus = element("span", "setting-status", "");
        defaultStatus.setAttribute("role", "status");
        var defaultStatusTimer = 0;
        var defaultPage = "girls";
        var defaultControls = [];
        function showDefaultStatus(message, persistent) {
            clearTimeout(defaultStatusTimer);
            defaultStatus.textContent = message;
            defaultStatus.classList.toggle("error", !!persistent);
            defaultStatus.classList.add("visible");
            if (!persistent) {
                defaultStatusTimer = setTimeout(function () {
                    defaultStatus.classList.remove("visible");
                    defaultStatusTimer = setTimeout(function () {
                        defaultStatus.textContent = "";
                        defaultStatusTimer = 0;
                    }, 250);
                }, 1400);
            }
        }
        try {
            var savedDefaultPage = window.localStorage.getItem(DEFAULT_PAGE_KEY);
            if (savedDefaultPage === "girls" || savedDefaultPage === "boys") { defaultPage = savedDefaultPage; }
        } catch (error) {
            console.warn("Unable to read the default basketball page:", error);
            showDefaultStatus("Browser storage is unavailable; this preference cannot be saved.", true);
        }
        function updateDefaultControls() {
            defaultControls.forEach(function (choice) {
                choice.button.setAttribute("aria-pressed", String(choice.value === defaultPage));
            });
        }
        function saveDefaultPage(selected) {
            try {
                window.localStorage.setItem(DEFAULT_PAGE_KEY, selected);
                defaultPage = selected;
                updateDefaultControls();
                showDefaultStatus("Saved", false);
            } catch (error) {
                console.warn("Unable to save the default basketball page:", error);
                showDefaultStatus("Could not save this preference. Check browser storage settings.", true);
            }
        }
        function addDefaultChoice(value, icon, label) {
            var button = element("button", "default-page-choice");
            button.type = "button";
            button.setAttribute("data-sport", value);
            button.title = "Default to " + label;
            button.setAttribute("aria-label", button.title);
            button.setAttribute("aria-pressed", String(value === defaultPage));
            button.innerHTML = icon;
            button.firstChild.setAttribute("aria-hidden", "true");
            button.addEventListener("click", function () { saveDefaultPage(value); });
            defaultChoices.appendChild(button);
            defaultControls.push({ button: button, value: value });
            return button;
        }
        var girlsIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="9" r="5"/><path d="M12 14v7M9 18h6"/></svg>';
        var boysIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="9.5" cy="14.5" r="5"/><path d="M13 11 20 4M15 4h5v5"/></svg>';
        var girlsChoice = addDefaultChoice("girls", girlsIcon, "Girls");
        var boysChoice = addDefaultChoice("boys", boysIcon, "Boys");
        if (defaultStatus.textContent) {
            girlsChoice.disabled = true;
            boysChoice.disabled = true;
        }
        defaultRow.appendChild(defaultChoices);
        defaultRow.appendChild(defaultStatus);
        dialog.appendChild(defaultRow);
        render();

        if (workflowShortcut) {
            var workflowRow = element("div", "settings-row");
            workflowRow.appendChild(element("span", "", "Update Scores"));
            var workflowLinks = element("div", "default-page-options");
            [
                ["Girls", "update-scores.yml"],
                ["Boys", "update-scores-boys.yml"]
            ].forEach(function (item) {
                var link = element("a", item[0] === "Girls" ? "workflow-girls" : "", item[0]);
                link.href = "https://github.com/scscoaches/IESA/actions/workflows/" + item[1];
                link.target = "_blank";
                link.rel = "noopener noreferrer";
                link.setAttribute("aria-label", "Update Scores: " + item[0]);
                workflowLinks.appendChild(link);
            });
            workflowRow.appendChild(workflowLinks);
            dialog.appendChild(workflowRow);
        }

        // The dark-mode toggle lives here rather than in the crowded header.
        // theme.js finds it by id, so it is moved, not recreated.
        var toggle = document.getElementById("theme-toggle");
        if (toggle) {
            var row = element("div", "settings-row");
            row.appendChild(element("span", "", "Dark mode"));
            row.appendChild(toggle);
            dialog.appendChild(row);
        }
        dialog.addEventListener("close", function () {
            if (changed) { window.location.reload(); }
        });
        document.body.appendChild(dialog);
        return dialog;
    }

    var dialog = null;
    var showHistory = null;
    function openHistory(school) {
        if (!dialog) { dialog = buildDialog(); }
        showHistory(school);
    }
    function open() {
        if (!dialog) { dialog = buildDialog(); }
        dialog.showModal();
        if (!name) { document.getElementById("my-team-search").focus(); }
    }

    function addButton() {
        var tools = document.querySelector(".topbar .tools");
        if (!tools || document.getElementById("my-team-button")) { return; }
        var button = element("button");
        button.id = "my-team-button";
        button.type = "button";
        var icon = element("img");
        icon.src = new URL("2026/settings-icon.svg", root).href;
        icon.alt = "";
        icon.setAttribute("aria-hidden", "true");
        button.appendChild(icon);
        button.title = "Settings" + (name ? " \u2013 my team: " + name : "");
        button.setAttribute("aria-label", button.title);
        button.addEventListener("click", open);
        tools.insertBefore(button, tools.firstChild);
        if (!dialog) { dialog = buildDialog(); }
    }

    window.iesaMyTeam = {
        name: name,
        sport: sport,
        key: key,
        matches: matches,
        load: load,
        finishes: finishes,
        honors: honors,
        openHistory: openHistory,
        classFor: classFor,
        pageUrl: pageUrl,
        describe: describe,
        open: open
    };

    // Keep the saved name variants current (aliases can be added later);
    // the next page load highlights with them.
    // A browser may show a cached copy of a page after the site changed. Pages
    // carry the site version they were built with; if site-version.json is newer,
    // reload once with ?v= so the browser fetches the current page.
    var versionTag = document.querySelector('meta[name="iesa-site-version"]');
    if (versionTag) {
        load("site-version.json").then(function (site) {
            var pageVersion = Number(versionTag.content) || 0;
            if (!site || !(site.version > pageVersion)) { return; }
            var marker = "iesa-reloaded:" + window.location.pathname + ":" + site.version;
            try {
                if (window.sessionStorage.getItem(marker)) { return; }
                window.sessionStorage.setItem(marker, "1");
            } catch (error) { return; }
            var url = new URL(window.location.href);
            url.searchParams.set("v", site.version);
            window.location.replace(url.href);
        }).catch(function () { /* keep the page as it is */ });
    }

    // A shared ?team= link opened on another class's bracket moves on to the
    // team's own class for that season and grade, keeping the team parameter.
    if (linkedTeam !== null && linkedTeam.trim()) {
        teamClassPage().then(function (href) {
            if (!href) { return; }
            var target = new URL(href);
            target.searchParams.set("team", name);
            target.hash = window.location.hash;
            window.location.replace(target.href);
        }).catch(function () { /* stay on this page */ });
    }

    if (myKey) {
        load("teams.json").then(function (teams) {
            var keys = keysFor(teams, myKey);
            if (keys.join("|") !== myKeys.join("|")) { myKeys = keys; saveKeys(keys); }
        }).catch(function () { /* the picker reports load failures */ });
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", addButton);
    } else {
        addButton();
    }
}());
