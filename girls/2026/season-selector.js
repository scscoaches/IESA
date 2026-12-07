(function () {
    "use strict";
    var select = document.getElementById("season-select");
    var data = window.tournamentData || window.earlyTournamentData;
    var year = data && (data.year || 2026);
    var team = window.iesaMyTeam;
    if (!select || !data || !Number.isInteger(year) || !team ||
        !["7th", "8th", "combined"].includes(data.grade)) {
        throw new Error("Tournament year selector requires valid season data.");
    }
    var labelClass = /Class (A{1,2})$/.exec(data.label || "");
    var pageClass = data.className || (labelClass && labelClass[1]) || null;
    // Only the highest honor is shown, all as emoji so they line up: regional
    // champion or sectional runner-up (bronze medal), state tournament (sports
    // medal; every sectional champion goes), or a top-four finish (trophy).
    var MARKS = [null, null, " \uD83E\uDD49", " \uD83E\uDD49", " \uD83C\uDFC5", " \uD83C\uDFC6"];
    var HONORS = [null, "regional runner-up", "regional champion", "sectional runner-up", "state tournament"];

    var classSelect = document.createElement("select");
    classSelect.id = "class-select";
    classSelect.setAttribute("aria-label", "Tournament class");
    classSelect.hidden = true;
    select.insertAdjacentElement("afterend", classSelect);

    // Class eras come from the site's sport.json (girls' values until it loads).
    var eras = { firstYear: 1979, combinedLast: 1985, gradeOnlyLast: 1989, legacyLast: 2005 };

    // Picking a year keeps you in the grade you are reading, except where that
    // grade did not exist. Trophies must describe the page you would land on,
    // so both use this.
    function gradeFor(selectedYear) {
        return selectedYear <= eras.combinedLast ? "combined" :
            data.grade === "combined" ? "7th" : data.grade;
    }

    function classesOf(season) {
        return Array.isArray(season.classes) && season.classes.length ? season.classes :
            season.className ? [season.className] : [];
    }

    function validSeason(season) {
        if (!Number.isInteger(season.year) || season.year < eras.firstYear || season.year > 2100) { return false; }
        var allowed = season.year <= eras.gradeOnlyLast ? [] : season.year <= eras.legacyLast ? ["A", "AA"] : ["1A", "2A", "3A", "4A"];
        if (season.year <= eras.gradeOnlyLast) {
            return season.className === null &&
                season.gradeMode === (season.year <= eras.combinedLast ? "combined" : "separate") && !season.classes;
        }
        return allowed.includes(season.className) &&
            classesOf(season).every(function (className) { return allowed.includes(className); }) &&
            classesOf(season).includes(season.className);
    }

    function markTrophies(seasons) {
        return Promise.all([team.finishes(), team.honors().catch(function () { return {}; })]).then(function (loaded) {
            var finishes = loaded[0];
            var honors = loaded[1];
            Array.prototype.forEach.call(select.options, function (option) {
                var optionYear = Number(option.value);
                var grade = gradeFor(optionYear);
                var placed = finishes.filter(function (finish) {
                    return finish.year === optionYear && finish.grade === grade;
                });
                var level = placed.length ? 5 : (honors[optionYear] && honors[optionYear][grade]) || 0;
                if (!MARKS[level]) { return; }
                option.textContent = option.value + MARKS[level];
                option.title = team.name + ": " + (placed.length ? placed.map(team.describe).join(", ") : HONORS[level]);
            });
        }).catch(function (error) {
            console.warn("Unable to mark tournament placements:", error);
        });
    }

    var seasonList = [];
    function seasonOf(selectedYear) {
        return seasonList.filter(function (season) { return season.year === selectedYear; })[0];
    }

    // The IESA logo opens the matching IESA page for this year, grade and class,
    // e.g. index.asp?year=2026&class=8-2A. Combined-era pages link to their source.
    function pointLogo(season) {
        var logo = document.querySelector(".iesa-logo");
        if (!logo) { return; }
        var base = new URL(logo.getAttribute("href"));
        var pathYear = /\/(\d{4})\/(?:[^/]+\/)*(?:7th|8th|combined)\/?(?:index\.html)?$/.exec(window.location.pathname);
        var pageYear = pathYear ? Number(pathYear[1]) : year;
        if (window.earlyTournamentData && /^https:\/\/www\.iesa\.org\//.test(data.source || "")) {
            logo.href = data.source;
            return;
        }
        var url = new URL("index.asp", base);
        url.searchParams.set("year", pageYear);
        var grade = { "7th": "7", "8th": "8" }[data.grade];
        var className = pageClass || season.className;
        if (grade && className) { url.searchParams.set("class", grade + "-" + className); }
        logo.href = url.href;
    }

    Promise.all([team.load("seasons.json"), team.load("sport.json").catch(function () { return {}; })]).then(function (loaded) {
        var seasons = loaded[0];
        ["firstYear", "combinedLast", "gradeOnlyLast", "legacyLast"].forEach(function (key) {
            if (Number.isInteger(loaded[1][key])) { eras[key] = loaded[1][key]; }
        });
        if (!Array.isArray(seasons) || !seasons.length || !seasons.every(validSeason) ||
            new Set(seasons.map(function (season) { return season.year; })).size !== seasons.length ||
            !seasons.some(function (season) { return season.year === year; })) {
            throw new Error("Season list does not include valid years for this page.");
        }
        seasonList = seasons;
        select.replaceChildren();
        seasons.forEach(function (season) {
            select.appendChild(new Option(String(season.year), String(season.year)));
        });
        select.value = String(year);
        select.disabled = false;

        var current = seasonOf(year);
        pageClass = pageClass || current.className;
        pointLogo(current);
        var classes = classesOf(current);
        classes.forEach(function (className) {
            classSelect.appendChild(new Option(className, className));
        });
        classSelect.value = pageClass || "";
        classSelect.hidden = classes.length < 2;
        document.body.classList.toggle("has-class-select", classes.length >= 2);
        return markTrophies(seasons);
    }).catch(function (error) {
        console.error("Unable to load tournament seasons:", error);
        select.replaceChildren(new Option("Years unavailable", ""));
        select.disabled = true;
    });

    function go(season, className, grade) {
        window.location.assign(team.pageUrl(season, className, grade));
    }

    select.addEventListener("change", function () {
        var selectedYear = Number(select.value);
        var season = seasonOf(selectedYear);
        if (!season) { throw new Error("Selected tournament year is not in the season list."); }
        var grade = gradeFor(selectedYear);
        var classes = classesOf(season);
        select.disabled = true;
        // Prefer the class your team played in that year, then the class you are
        // reading, then the year's first archived class.
        team.classFor(selectedYear, grade).catch(function () { return null; }).then(function (teamClass) {
            var className = classes.includes(teamClass) ? teamClass :
                classes.includes(pageClass) ? pageClass : season.className;
            go(season, className, grade);
        });
    });

    classSelect.addEventListener("change", function () {
        var season = seasonOf(year);
        if (!season || !classesOf(season).includes(classSelect.value)) {
            throw new Error("Selected class is not available for this year.");
        }
        go(season, classSelect.value, data.grade);
    });

    // The 7th | 8th switch is a toggle: a tap anywhere on it opens the other grade,
    // so visitors need not hit the inactive label exactly.
    var gradeSwitch = document.querySelector(".grade-switch");
    if (gradeSwitch) {
        gradeSwitch.title = "Switch grade";
        gradeSwitch.addEventListener("click", function (event) {
            var other = gradeSwitch.querySelector("a:not(.active)");
            if (!other) { return; }
            event.preventDefault();
            window.location.assign(other.href);
        });
    }
}());
