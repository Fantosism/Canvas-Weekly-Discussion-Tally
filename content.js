/* =============================================================================
 * Canvas Discussion Analyzer — content.js
 * -----------------------------------------------------------------------------
 * WHAT THIS IS
 *   A grading aid that tallies discussion-board participation. It reads the
 *   posts in a course's discussion boards and reports, per student and per
 *   week, how many times each person posted. Each weekly count can be clicked
 *   to see links straight to those posts. Works from an instructor or a student
 *   account — whatever you're logged in as.
 *
 * -----------------------------------------------------------------------------
 * SECURITY / AUDIT NOTES  (please read before trusting this)
 *
 *   This file is the entire program. There is no bundled/minified code, no
 *   external library, and nothing loaded from the internet. You can read every
 *   line below. The guarantees it makes, and how to verify each one:
 *
 *   1. IT NEVER CONTACTS ANY OUTSIDE SERVER.
 *      Every network request goes through one helper, `apiGet`, which calls
 *      `fetch("/api/v1/...")`. A path that starts with "/" is resolved by the
 *      browser against the site you are already on (your Canvas site). Search
 *      this file for the word "fetch": you will find exactly ONE fetch call,
 *      and its URL always begins with "/api/v1/". No other domain, no
 *      analytics, no telemetry.
 *
 *   2. IT ONLY READS. IT CANNOT CHANGE ANYTHING.
 *      That fetch call uses `method: "GET"` — the read-only HTTP verb. There is
 *      no POST, PUT, PATCH, or DELETE anywhere in this file, so the tool
 *      physically cannot create, edit, delete, or grade a post, and cannot
 *      touch the gradebook. It only looks.
 *
 *   3. IT SAVES AND TRANSMITS NOTHING.
 *      No chrome.storage, no localStorage, no cookies are written or read by
 *      this code. When you click an export button, the CSV is built in memory
 *      and handed to the browser's normal "Save file" prompt. "Copy summary"
 *      writes to your clipboard only, and only when you click it.
 *
 *   4. IT ADDS NO ACCESS.
 *      Because it uses your existing logged-in session, it can see exactly what
 *      you can already see by clicking around Canvas yourself — no more.
 *
 *   5. IT NEVER READS OR SHOWS POST TEXT.
 *      For each post it keeps only three plain facts: who posted, when, and the
 *      post's id number. The id is used to build an ordinary Canvas link (of the
 *      form /courses/.../discussion_topics/...?entry_id=...) so you can click
 *      through to the post on Canvas itself. The message text is never read,
 *      shown, stored, or exported. The interface is built with textContent and
 *      DOM nodes (never innerHTML), and links point only back to this same
 *      Canvas site and open in a new tab.
 *
 *   See manifest.json for the matching permission proof: the "permissions"
 *   list is empty, and site access is restricted to Canvas addresses only.
 * ============================================================================= */

(() => {
  "use strict";

  // Canvas navigates like a single-page app in places, which can re-run this
  // script. This flag makes sure we only ever inject one button.
  if (window.__cdaInjected) return;
  window.__cdaInjected = true;

  // ===========================================================================
  // SECTION 1 — Talking to Canvas (read-only)
  // ===========================================================================

  // Canvas prefixes its API responses with the text `while(1);` as an
  // anti-hijacking measure. It isn't valid JSON, so we strip it before parsing.
  function stripSecurityPrefix(text) {
    return text.replace(/^while\(1\);|^for\s*\(;;\);/, "");
  }

  // The ONLY network call in the whole program.
  //  - `path` always starts with "/api/v1/...", so the browser sends it to the
  //    Canvas site you are currently viewing — never anywhere else.
  //  - `method: "GET"` means read-only.
  //  - `credentials: "same-origin"` reuses your existing Canvas login; this code
  //    never handles a password or token.
  async function apiGet(path) {
    const res = await fetch(path, {
      method: "GET",                 // read-only
      credentials: "same-origin",    // reuse your current Canvas session
      headers: { Accept: "application/json" },
    });
    if (!res.ok) {
      const err = new Error(`Request failed (${res.status}) for ${path}`);
      err.status = res.status;
      throw err;
    }
    const text = await res.text();
    return { data: JSON.parse(stripSecurityPrefix(text)), headers: res.headers };
  }

  // Canvas returns long lists one page at a time, pointing to the next page in a
  // "Link" response header. This finds the "next page" address, if any.
  function nextLink(linkHeader) {
    if (!linkHeader) return null;
    for (const part of linkHeader.split(",")) {
      const m = part.match(/<([^>]+)>\s*;\s*rel="next"/);
      if (m) return m[1];
    }
    return null;
  }

  // Reads every page by following those "next" links. The guard caps it at 50
  // pages so it can never loop forever.
  async function apiGetAll(path) {
    let url = path;
    const all = [];
    let guard = 0;
    while (url && guard < 50) {
      guard++;
      const { data, headers } = await apiGet(url);
      if (Array.isArray(data)) all.push(...data);
      else all.push(data);
      url = nextLink(headers.get("Link"));
    }
    return all;
  }

  // Reads the course number out of the page address (local string parsing).
  function getCourseId() {
    const m = location.pathname.match(/\/courses\/(\d+)/);
    return m ? m[1] : null;
  }

  // True only inside a course's Discussions area: the index page
  // (/courses/:id/discussion_topics) or a single topic (.../discussion_topics/:id).
  function onDiscussionsPage() {
    return /\/courses\/\d+\/discussion_topics(?:\/|$)/.test(location.pathname);
  }

  // Builds an ordinary Canvas link to a single post, using only id numbers.
  // A thread's opening post has no reply id, so we link to the topic itself.
  // location.origin is your current Canvas site, so this never points elsewhere.
  function entryPath(courseId, topicId, entryId) {
    return entryId
      ? `/courses/${courseId}/discussion_topics/${topicId}?entry_id=${entryId}`
      : `/courses/${courseId}/discussion_topics/${topicId}`;
  }
  function entryUrl(courseId, topicId, entryId) {
    return location.origin + entryPath(courseId, topicId, entryId);
  }

  // Reads the course's own start date, plus its term (which often holds the real
  // start date when the course-level one is blank). Read-only.
  async function getCourseStart(courseId) {
    const { data } = await apiGet(`/api/v1/courses/${courseId}?include[]=term`);
    if (data.start_at) return { date: new Date(data.start_at), source: "course settings" };
    if (data.term && data.term.start_at)
      return { date: new Date(data.term.start_at), source: "the term dates" };
    return { date: null, source: null };
  }

  // Gets the class roster (students only) so people who never posted still show
  // up in the report as a zero. Read-only.
  async function getStudents(courseId) {
    const users = await apiGetAll(
      `/api/v1/courses/${courseId}/users?enrollment_type[]=student&per_page=100`
    );
    return users.map((u) => ({
      id: u.id,
      name: u.name || u.short_name || `User ${u.id}`,
      sortable: u.sortable_name || u.name || `User ${u.id}`,
    }));
  }

  // Gets the list of discussion boards so you can choose which to include. Also
  // captures who started each thread and when (the opening post lives on the
  // topic, not in the replies). We keep only ids/title/author/time — not the
  // topic's message text. Read-only.
  async function getTopics(courseId) {
    const topics = await apiGetAll(
      `/api/v1/courses/${courseId}/discussion_topics?per_page=100`
    );
    return topics.map((t) => ({
      id: t.id,
      title: t.title || `Topic ${t.id}`,
      authorId: t.author && t.author.id ? t.author.id : null,
      authorName: t.author && t.author.display_name ? t.author.display_name : null,
      postedAt: t.posted_at || t.created_at || null,
    }));
  }

  // Reads one discussion board's full contents in a single request. Canvas
  // returns the whole thread as a nested tree; for each post we keep ONLY the
  // author id, the time posted, and the post's id (for building a link) — never
  // the text.
  async function getTopicEntries(courseId, topicId, topicTitle) {
    const { data } = await apiGet(
      `/api/v1/courses/${courseId}/discussion_topics/${topicId}/view`
    );
    const entries = [];
    const walk = (nodes) => {
      if (!Array.isArray(nodes)) return;
      for (const n of nodes) {
        if (n && n.user_id && n.created_at && !n.deleted) {
          entries.push({
            userId: n.user_id,                 // who posted (an id number)
            createdAt: new Date(n.created_at), // when they posted
            entryId: n.id,                     // the post's id (for a link only)
            topicId,
            topicTitle,
            // NOTE: the post's message text is intentionally NOT copied here.
          });
        }
        if (n && n.replies) walk(n.replies); // descend into replies
      }
    };
    walk(data.view);

    const participants = {};
    for (const p of data.participants || []) {
      participants[p.id] = p.display_name || p.name || `User ${p.id}`;
    }
    return { entries, participants };
  }

  // ===========================================================================
  // SECTION 2 — Sorting posts into weeks (all local math, no network)
  // ===========================================================================

  // Given a date, returns the first day of that week. weekStartsOn: 0=Sun … 6=Sat.
  function startOfWeek(date, weekStartsOn) {
    const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    const diff = (d.getDay() - weekStartsOn + 7) % 7;
    d.setDate(d.getDate() - diff);
    return d;
  }

  function fmtShort(d) {
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  }

  // Decides which week a post belongs to and how to label it. Weeks are numbered
  // relative to the course start date (the week containing it is Week 1) and
  // grouped on whichever weekday the user chose as the start of the week.
  function weekBucket(date, opts) {
    const s = startOfWeek(date, opts.weekStartsOn);
    const base = startOfWeek(opts.courseStart, opts.weekStartsOn);
    // Math.round guards against daylight-saving hour shifts between the two dates.
    const weekNo = Math.round((s - base) / (7 * 864e5)) + 1; // 864e5 = ms per day
    const e = new Date(s);
    e.setDate(e.getDate() + 6);
    return {
      key: s.toISOString().slice(0, 10),
      weekNo,
      range: `${fmtShort(s)} \u2013 ${fmtShort(e)}`,
      sort: s.getTime(),
    };
  }

  // For CSV headers: "Week 3 (Sep 15 – Sep 21)".
  function weekLabel(w) {
    return `Week ${w.weekNo} (${w.range})`;
  }

  // ===========================================================================
  // SECTION 3 — Turning posts into a student-by-week table (local)
  // Keeps, per student per week, the list of that week's posts (author id, time,
  // and post id only) so a cell can be clicked to link to them. No text.
  // ===========================================================================

  function aggregate(students, allEntries, participantNames, opts) {
    const studentIds = new Set(students.map((s) => s.id));
    const nameById = new Map(students.map((s) => [s.id, s.name]));
    for (const [id, name] of Object.entries(participantNames)) {
      const nid = Number(id);
      if (!nameById.has(nid)) nameById.set(nid, name);
    }

    const weeks = new Map();  // weekKey -> { weekNo, range, sort }
    const cells = new Map();  // studentId -> (weekKey -> array of post refs)
    let skippedNonStudent = 0;

    for (const e of allEntries) {
      if (opts.studentsOnly && studentIds.size && !studentIds.has(e.userId)) {
        skippedNonStudent++;
        continue;
      }
      const b = weekBucket(e.createdAt, opts);
      if (!weeks.has(b.key))
        weeks.set(b.key, { weekNo: b.weekNo, range: b.range, sort: b.sort });
      if (!cells.has(e.userId)) cells.set(e.userId, new Map());
      const m = cells.get(e.userId);
      if (!m.has(b.key)) m.set(b.key, []);
      m.get(b.key).push(e);
    }

    const weekList = [...weeks.entries()]
      .map(([key, v]) => ({ key, ...v }))
      .sort((a, b) => a.sort - b.sort);

    const rowIds = new Set(students.map((s) => s.id));
    for (const id of cells.keys()) rowIds.add(id);

    const rows = [...rowIds]
      .map((id) => {
        const cellMap = cells.get(id) || new Map();
        const perWeek = {}; // weekKey -> count
        const posts = {};   // weekKey -> array of post refs
        let total = 0;
        for (const w of weekList) {
          const arr = cellMap.get(w.key) || [];
          perWeek[w.key] = arr.length;
          posts[w.key] = arr;
          total += arr.length;
        }
        const student = students.find((s) => s.id === id);
        return {
          id,
          name: nameById.get(id) || `User ${id}`,
          sortable: student ? student.sortable : nameById.get(id) || `User ${id}`,
          inRoster: studentIds.has(id),
          perWeek,
          posts,
          total,
        };
      })
      .sort((a, b) => a.sortable.localeCompare(b.sortable));

    const weekTotals = {};
    let grandTotal = 0;
    for (const w of weekList) {
      let sum = 0;
      for (const r of rows) sum += r.perWeek[w.key];
      weekTotals[w.key] = sum;
      grandTotal += sum;
    }

    return { weekList, rows, weekTotals, grandTotal, skippedNonStudent };
  }

  // ===========================================================================
  // SECTION 4 — Exporting (all local: builds text, saves to YOUR computer)
  // ===========================================================================

  function csvCell(v) {
    const s = String(v ?? "");
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }

  function summaryCSV(result) {
    const header = ["Student", ...result.weekList.map(weekLabel), "Total"];
    const lines = [header.map(csvCell).join(",")];
    for (const r of result.rows) {
      const cells = [r.name, ...result.weekList.map((w) => r.perWeek[w.key]), r.total];
      lines.push(cells.map(csvCell).join(","));
    }
    const totals = ["All students", ...result.weekList.map((w) => result.weekTotals[w.key]), result.grandTotal];
    lines.push(totals.map(csvCell).join(","));
    return lines.join("\n");
  }

  // One row per post. Includes a direct Canvas link to each post (built from id
  // numbers only) so any tally can be spot-checked. Still no post text.
  function detailedCSV(allEntries, students, participantNames, opts, courseId) {
    const nameById = new Map(students.map((s) => [s.id, s.name]));
    for (const [id, name] of Object.entries(participantNames)) {
      if (!nameById.has(Number(id))) nameById.set(Number(id), name);
    }
    const header = ["Student", "Week", "Discussion", "Timestamp (local)", "Link"];
    const lines = [header.map(csvCell).join(",")];
    const rows = allEntries
      .map((e) => ({
        name: nameById.get(e.userId) || `User ${e.userId}`,
        week: weekLabel(weekBucket(e.createdAt, opts)),
        topic: e.topicTitle,
        ts: e.createdAt.toLocaleString(),
        link: entryUrl(courseId, e.topicId, e.entryId),
        sortTs: e.createdAt.getTime(),
      }))
      .sort((a, b) => a.name.localeCompare(b.name) || a.sortTs - b.sortTs);
    for (const r of rows) {
      lines.push([r.name, r.week, r.topic, r.ts, r.link].map(csvCell).join(","));
    }
    return lines.join("\n");
  }

  function downloadText(filename, text) {
    const blob = new Blob([text], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  // ===========================================================================
  // SECTION 5 — The on-screen panel
  // Built from plain DOM elements. Text is set with textContent (never
  // innerHTML), so no external content is ever treated as code.
  // ===========================================================================

  const $ = (tag, props = {}, kids = []) => {
    const el = document.createElement(tag);
    Object.assign(el, props);
    for (const k of [].concat(kids)) {
      el.append(k && k.nodeType ? k : document.createTextNode(k));
    }
    return el;
  };

  const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

  function toDateInputValue(d) {
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  function buildUI() {
    const btn = $("button", {
      className: "cda-fab",
      title: "Summarize discussion posts by student and week",
    });
    // Bar-chart glyph made of three spans, styled entirely in CSS (no image).
    const fabIcon = $("span", { className: "cda-ico" });
    fabIcon.append($("i"), $("i"), $("i"));
    btn.append(fabIcon, $("span", { textContent: "Analyze discussions" }));

    const overlay = $("div", { className: "cda-overlay", hidden: true });
    const panel = $("div", { className: "cda-panel" });
    overlay.append(panel);

    // --- Header ---
    const close = $("button", { className: "cda-close", textContent: "\u00D7", title: "Close" });
    const header = $("div", { className: "cda-header" }, [
      $("div", { className: "cda-titlewrap" }, [
        $("h2", { className: "cda-h2", textContent: "Discussion analyzer" }),
        $("p", { className: "cda-sub", textContent: "Posts per student, per week \u00B7 read-only" }),
      ]),
      close,
    ]);

    // --- Options ---
    const weekStartSel = $("select", { className: "cda-input" });
    DAYS.forEach((d, i) => weekStartSel.append(new Option(d, String(i))));
    weekStartSel.value = "0"; // Sunday by default

    const courseStartInput = $("input", { className: "cda-input", type: "date" });
    const startCaption = $("div", { className: "cda-caption", textContent: "Detecting course start\u2026" });

    const studentsOnly = $("input", { type: "checkbox", checked: true, id: "cda-students-only" });

    const opts = $("div", { className: "cda-opts" }, [
      $("div", { className: "cda-field" }, [
        $("span", { className: "cda-label", textContent: "Week starts on" }),
        weekStartSel,
      ]),
      $("div", { className: "cda-field" }, [
        $("span", { className: "cda-label", textContent: "Course start date" }),
        courseStartInput,
        startCaption,
      ]),
      $("label", { className: "cda-field cda-check", htmlFor: "cda-students-only" }, [
        studentsOnly,
        $("span", { textContent: "Count enrolled students only" }),
      ]),
    ]);

    // Live preview of how Week 1 will land, given the two controls above.
    const previewLine = $("div", { className: "cda-preview" });

    const topicsBox = $("div", { className: "cda-topics" }, "Loading discussion topics\u2026");

    // --- Include discussions (collapsible, same pattern as exclude below) ---
    const dcCount = $("span", { className: "cda-count" });
    const dcSummary = $("span", { className: "cda-exclude-sum" });
    const dcChev = $("span", { className: "cda-chev", textContent: "\u25B8" });
    const dcHead = $("button", { className: "cda-collapse-head", disabled: true }, [
      $("span", { className: "cda-collapse-left" }, [
        $("span", { textContent: "Include discussions" }), dcCount,
      ]),
      $("span", { className: "cda-collapse-right" }, [dcSummary, dcChev]),
    ]);
    const dcBody = $("div", { className: "cda-collapse-body", hidden: true }, [topicsBox]);

    // --- Exclude students (a searchable, checkable multiselect) ---
    // Collapsed by default. Checking a name means "leave this person out of the
    // counts" — for test accounts, Student View users, TAs, etc.
    const exCount = $("span", { className: "cda-count" });
    const exSummary = $("span", { className: "cda-exclude-sum", textContent: "None excluded" });
    const exChev = $("span", { className: "cda-chev", textContent: "\u25B8" });
    const exHead = $("button", { className: "cda-collapse-head", disabled: true }, [
      $("span", { className: "cda-collapse-left" }, [
        $("span", { textContent: "Exclude students" }), exCount,
      ]),
      $("span", { className: "cda-collapse-right" }, [exSummary, exChev]),
    ]);
    const exSearch = $("input", { className: "cda-input cda-search", type: "text", placeholder: "Search names\u2026" });
    const exListBox = $("div", { className: "cda-topics" });
    const exClear = $("button", { className: "cda-clear", textContent: "Clear selection" });
    const exBody = $("div", { className: "cda-collapse-body", hidden: true }, [exSearch, exListBox, exClear]);

    const runBtn = $("button", { className: "cda-run", textContent: "Analyze", disabled: true });
    const status = $("div", { className: "cda-status" });
    const results = $("div", { className: "cda-results" });

    panel.append(
      header,
      opts,
      previewLine,
      $("div", { className: "cda-section-label", textContent: "Discussions" }),
      dcHead,
      dcBody,
      $("div", { className: "cda-section-label", textContent: "Students" }),
      exHead,
      exBody,
      runBtn,
      status,
      results
    );

    document.body.append(btn, overlay);

    // --- Local state ---
    const courseId = getCourseId();
    let topicCheckboxes = [];
    let autoStart = null;      // Date detected from Canvas, if any
    let openPopup = null;      // the posts popup element, when one is open
    let loadedCourseId = null; // which course the panel last loaded data for
    let roster = null;         // [{id,name,sortable}] once the roster loads
    const excludedIds = new Set(); // student ids to leave out of the counts

    function readOpts() {
      return {
        weekStartsOn: Number(weekStartSel.value),
        studentsOnly: studentsOnly.checked,
      };
    }

    // The date currently in effect for the preview (field value, or detected).
    function currentStartDate() {
      if (courseStartInput.value) return new Date(courseStartInput.value + "T00:00:00");
      return autoStart;
    }

    function updatePreview() {
      const ws = Number(weekStartSel.value);
      const start = currentStartDate();
      if (!start) {
        previewLine.textContent =
          `Weeks start on ${DAYS[ws]}. Week 1 will begin at the earliest post.`;
        return;
      }
      const s = startOfWeek(start, ws);
      const e = new Date(s);
      e.setDate(e.getDate() + 6);
      previewLine.textContent =
        `Weeks start on ${DAYS[ws]} \u00B7 Week 1 = ${fmtShort(s)} \u2013 ${fmtShort(e)}`;
    }

    // Show how many discussions are selected, in the collapsed header.
    function updateDiscSummary() {
      const total = topicCheckboxes.length;
      const sel = topicCheckboxes.filter((c) => c.checked).length;
      dcCount.textContent = total ? String(sel) : "";
      dcCount.style.display = total ? "inline-block" : "none";
      dcSummary.textContent = !total ? "" : (sel === total ? `All ${total}` : `${sel} of ${total}`);
    }

    async function loadTopics() {
      try {
        const topics = await getTopics(getCourseId() || courseId);
        topicsBox.textContent = "";
        if (!topics.length) {
          topicsBox.append("No discussion topics found in this course.");
          dcSummary.textContent = "None found";
          dcBody.hidden = false;
          dcChev.textContent = "\u25BE";
          return;
        }
        const selectAll = $("label", { className: "cda-topic cda-selectall" }, [
          Object.assign($("input", { type: "checkbox", checked: true }), {
            onchange: (e) => {
              topicCheckboxes.forEach((c) => (c.checked = e.target.checked));
              updateDiscSummary();
            },
          }),
          $("strong", { textContent: "Select all" }),
        ]);
        topicsBox.append(selectAll);
        topicCheckboxes = topics.map((t) => {
          const cb = $("input", { type: "checkbox", checked: true });
          cb.dataset.id = t.id;
          cb.dataset.title = t.title;
          cb.dataset.authorId = t.authorId != null ? String(t.authorId) : "";
          cb.dataset.authorName = t.authorName || "";
          cb.dataset.postedAt = t.postedAt || "";
          cb.onchange = updateDiscSummary;
          topicsBox.append($("label", { className: "cda-topic" }, [cb, t.title]));
          return cb;
        });
        dcHead.disabled = false;
        updateDiscSummary();
        runBtn.disabled = false;
      } catch (err) {
        topicsBox.textContent = "";
        topicsBox.append(errorLine("Couldn't load discussion topics.", err));
        dcHead.disabled = false;
        dcBody.hidden = false;
        dcChev.textContent = "\u25BE";
      }
    }

    // Summarize how many students are excluded, in the collapsed header.
    function updateExcludeSummary() {
      const n = excludedIds.size;
      exCount.textContent = n ? String(n) : "";
      exCount.style.display = n ? "inline-block" : "none";
      if (!n || !roster) { exSummary.textContent = "None excluded"; return; }
      const names = roster.filter((s) => excludedIds.has(s.id)).map((s) => s.name);
      exSummary.textContent = names.length <= 3 ? names.join(", ") : `${names.length} students`;
    }

    // Build the checkable list of students (checked = excluded).
    function buildExcludeList() {
      exListBox.textContent = "";
      const sorted = roster.slice().sort((a, b) => a.sortable.localeCompare(b.sortable));
      for (const s of sorted) {
        const cb = $("input", { type: "checkbox", checked: excludedIds.has(s.id) });
        cb.onchange = () => {
          if (cb.checked) excludedIds.add(s.id); else excludedIds.delete(s.id);
          updateExcludeSummary();
        };
        const label = $("label", { className: "cda-topic" }, [cb, s.name]);
        label.dataset.name = s.name.toLowerCase();
        exListBox.append(label);
      }
    }

    // Load the roster on open, so the exclude list is ready before analyzing.
    async function loadStudents() {
      exHead.disabled = true;
      exSummary.textContent = "Loading roster\u2026";
      try {
        roster = await getStudents(getCourseId() || courseId);
        buildExcludeList();
        exHead.disabled = false;
        updateExcludeSummary();
      } catch (err) {
        roster = null;
        exHead.disabled = true;
        exBody.hidden = true;
        exChev.textContent = "\u25B8";
        exSummary.textContent = "Roster unavailable \u2014 can't list students to exclude";
      }
    }

    async function loadCourseStart() {
      try {
        const info = await getCourseStart(getCourseId() || courseId);
        if (info.date) {
          autoStart = info.date;
          courseStartInput.value = toDateInputValue(info.date);
          startCaption.textContent = `Auto-detected from ${info.source}. Edit to override.`;
        } else {
          startCaption.textContent =
            "Not set in Canvas \u2014 will count weeks from the earliest post. Edit to override.";
        }
      } catch (err) {
        startCaption.textContent =
          "Couldn't detect it \u2014 will count weeks from the earliest post. Edit to override.";
      }
      updatePreview();
    }

    function errorLine(msg, err) {
      return $("div", { className: "cda-err" },
        `${msg} ${err && err.status ? `(HTTP ${err.status})` : ""} ` +
        `${err && err.status === 403 ? "\u2014 usually a permissions restriction on your account." : ""}`
      );
    }

    async function run() {
      results.textContent = "";
      runBtn.disabled = true;
      const chosen = topicCheckboxes.filter((c) => c.checked);
      if (!chosen.length) {
        status.textContent = "Pick at least one discussion.";
        runBtn.disabled = false;
        return;
      }
      const o = readOpts();
      const cid = getCourseId() || courseId;

      // Use the roster we loaded when the panel opened. If that failed, try once
      // more here; if it still fails, proceed without it.
      let students = roster;
      let rosterWarning = "";
      if (!students) {
        status.textContent = "Fetching class roster\u2026";
        try {
          students = await getStudents(cid);
        } catch (err) {
          students = [];
          rosterWarning =
            "Couldn't read the roster (the People page may be restricted), so " +
            "people who never posted won't appear. Everything else still works.";
        }
      }

      const rawEntries = [];
      const participantNames = {};
      for (let i = 0; i < chosen.length; i++) {
        const c = chosen[i];
        status.textContent = `Reading discussion ${i + 1} of ${chosen.length}: ${c.dataset.title}`;
        try {
          const { entries, participants } = await getTopicEntries(cid, c.dataset.id, c.dataset.title);
          rawEntries.push(...entries);
          Object.assign(participantNames, participants);
        } catch (err) {
          results.append(errorLine(`Skipped "${c.dataset.title}".`, err));
        }

        // Count the person who STARTED the thread. Their opening post lives on
        // the topic (captured above), not in the replies the view returns.
        const openerId = Number(c.dataset.authorId);
        const openerAt = c.dataset.postedAt;
        if (openerId && openerAt) {
          rawEntries.push({
            userId: openerId,
            createdAt: new Date(openerAt),
            entryId: null, // no reply id → link points to the topic itself
            topicId: c.dataset.id,
            topicTitle: c.dataset.title,
            isOpener: true,
          });
          if (c.dataset.authorName && !participantNames[openerId]) {
            participantNames[openerId] = c.dataset.authorName;
          }
        }
      }

      // Drop excluded students from both the roster and the posts, so they
      // vanish from the counts and the table entirely.
      const keptStudents = students.filter((s) => !excludedIds.has(s.id));
      const allEntries = rawEntries.filter((e) => !excludedIds.has(e.userId));

      // Decide the start date: the field (override or auto-detected) wins; if
      // it's empty, fall back to the earliest post and show what we used.
      let start = courseStartInput.value
        ? new Date(courseStartInput.value + "T00:00:00")
        : autoStart;
      if (!start) {
        start = allEntries.length
          ? new Date(Math.min(...allEntries.map((e) => +e.createdAt)))
          : new Date();
        courseStartInput.value = toDateInputValue(start);
        startCaption.textContent = "Using the earliest post date. Edit to override.";
        updatePreview();
      }
      o.courseStart = start;

      status.textContent = "Crunching numbers\u2026";
      const result = aggregate(keptStudents, allEntries, participantNames, o);
      renderResults(result, keptStudents, allEntries, participantNames, o, rosterWarning, cid);
      status.textContent = "";
      runBtn.disabled = false;
    }

    // -------------------------------------------------------------------------
    // A small popup listing one cell's posts as links (no text shown).
    // -------------------------------------------------------------------------
    function closePopup() {
      if (openPopup) { openPopup.remove(); openPopup = null; }
    }

    function openPostsPopup(row, week, posts, courseId) {
      closePopup();
      const backdrop = $("div", { className: "cda-pop-backdrop" });
      const pop = $("div", { className: "cda-pop" });

      const closeBtn = $("button", { className: "cda-pop-close", textContent: "\u00D7", title: "Close" });
      pop.append($("div", { className: "cda-pop-head" }, [
        $("div", {}, [
          $("div", { className: "cda-pop-title", textContent: row.name }),
          $("div", { className: "cda-pop-sub",
            textContent: `Week ${week.weekNo} \u00B7 ${week.range} \u00B7 ${posts.length} post${posts.length === 1 ? "" : "s"}` }),
        ]),
        closeBtn,
      ]));

      const list = $("div", { className: "cda-pop-list" });
      posts.slice().sort((a, b) => a.createdAt - b.createdAt).forEach((p) => {
        // An ordinary link to the post on Canvas. target=_blank + noopener so it
        // opens in a new tab without granting the new page any control here.
        const topicCell = $("span", { className: "cda-pop-topic", textContent: p.topicTitle });
        if (p.isOpener) topicCell.append($("span", { className: "cda-pop-badge", textContent: "started" }));
        const item = $("a", {
          className: "cda-pop-item",
          href: entryUrl(courseId, p.topicId, p.entryId),
          target: "_blank",
          rel: "noopener noreferrer",
        }, [
          $("span", { className: "cda-pop-when", textContent: p.createdAt.toLocaleString() }),
          topicCell,
          $("span", { className: "cda-pop-open", textContent: "Open in Canvas \u2197" }),
        ]);
        list.append(item);
      });
      pop.append(list);

      backdrop.append(pop);
      // Append to <body>, NOT the overlay: the overlay's backdrop-filter makes
      // it a containing block for fixed elements, which would pin this popup to
      // the overlay's scroll box instead of the viewport (so it scrolls away).
      document.body.append(backdrop);
      openPopup = backdrop;
      closeBtn.onclick = closePopup;
      backdrop.onclick = (e) => { if (e.target === backdrop) closePopup(); };
    }

    // -------------------------------------------------------------------------
    // Rendering the results: summary strip, exports, and a sortable table.
    // -------------------------------------------------------------------------
    function renderResults(result, students, allEntries, participantNames, o, rosterWarning, cid) {
      results.textContent = "";
      closePopup();

      if (rosterWarning) results.append($("div", { className: "cda-warn" }, rosterWarning));
      if (excludedIds.size && roster) {
        const names = roster.filter((s) => excludedIds.has(s.id)).map((s) => s.name);
        results.append($("div", { className: "cda-note" },
          `Excluded ${names.length} student${names.length === 1 ? "" : "s"}: ` +
          `${names.length <= 4 ? names.join(", ") : names.length + " selected"}.`));
      }
      if (o.studentsOnly && result.skippedNonStudent) {
        results.append($("div", { className: "cda-note" },
          `${result.skippedNonStudent} post(s) from non-students (e.g. the instructor) were excluded.`));
      }

      const enrolled = result.rows.filter((r) => r.inRoster).length;
      const zeroPosters = result.rows.filter((r) => r.inRoster && r.total === 0).length;
      const wkFirst = result.weekList[0];
      const wkLast = result.weekList[result.weekList.length - 1];
      const span = result.weekList.length
        ? (wkFirst.weekNo === wkLast.weekNo ? `Week ${wkFirst.weekNo}` : `Weeks ${wkFirst.weekNo}\u2013${wkLast.weekNo}`)
        : "\u2014";
      const avg = enrolled ? (result.grandTotal / enrolled).toFixed(1) : "\u2014";

      const stat = (value, label) =>
        $("div", { className: "cda-stat" }, [
          $("div", { className: "cda-stat-v", textContent: String(value) }),
          $("div", { className: "cda-stat-l", textContent: label }),
        ]);

      results.append($("div", { className: "cda-strip" }, [
        stat(result.grandTotal, "posts"),
        stat(enrolled, "students"),
        stat(span, "covered"),
        stat(avg, "avg / student"),
        stat(zeroPosters, "zero posts"),
      ]));

      results.append($("div", { className: "cda-exports" }, [
        Object.assign($("button", { className: "cda-btn", textContent: "Download summary CSV" }), {
          onclick: () => downloadText("discussion-summary.csv", summaryCSV(result)),
        }),
        Object.assign($("button", { className: "cda-btn", textContent: "Download detailed CSV" }), {
          onclick: () => downloadText("discussion-detail.csv",
            detailedCSV(allEntries, students, participantNames, o, cid)),
        }),
        Object.assign($("button", { className: "cda-btn", textContent: "Copy summary" }), {
          onclick: (e) => {
            navigator.clipboard.writeText(summaryCSV(result));
            const t = e.target.textContent;
            e.target.textContent = "Copied!";
            setTimeout(() => (e.target.textContent = t), 1500);
          },
        }),
      ]));

      results.append($("div", { className: "cda-hint", textContent: "Tip: click any week's number to open links to those posts." }));

      // ----- Sortable table -----
      let sort = { col: "name", dir: "asc" };

      const table = $("table", { className: "cda-table" });
      const thead = $("thead");
      const headRow = $("tr");
      const headerCells = [];

      const addHead = (col, topText, subText, cls) => {
        const th = $("th", { className: cls || "" });
        th.append($("span", { className: "cda-th-main", textContent: topText }));
        if (subText) th.append($("span", { className: "cda-th-sub", textContent: subText }));
        th.append($("span", { className: "cda-caret" }));
        th.onclick = () => setSort(col);
        headRow.append(th);
        headerCells.push({ el: th, col });
      };

      addHead("name", "Student", "", "cda-sticky cda-th-name");
      for (const w of result.weekList) addHead(w.key, `Week ${w.weekNo}`, w.range);
      addHead("total", "Total", "", "cda-th-total");
      thead.append(headRow);
      table.append(thead);

      const tbody = $("tbody");
      table.append(tbody);

      const tfoot = $("tfoot");
      const footRow = $("tr");
      footRow.append($("td", { className: "cda-sticky", textContent: "All students" }));
      for (const w of result.weekList)
        footRow.append($("td", { textContent: String(result.weekTotals[w.key]) }));
      footRow.append($("td", { className: "cda-total", textContent: String(result.grandTotal) }));
      tfoot.append(footRow);
      table.append(tfoot);

      results.append($("div", { className: "cda-tablewrap" }, table));

      function sortedRows() {
        const rows = [...result.rows];
        const { col, dir } = sort;
        const sign = dir === "asc" ? 1 : -1;
        rows.sort((a, b) => {
          if (col === "name") return sign * a.sortable.localeCompare(b.sortable);
          const av = col === "total" ? a.total : a.perWeek[col];
          const bv = col === "total" ? b.total : b.perWeek[col];
          return sign * (av - bv) || a.sortable.localeCompare(b.sortable);
        });
        return rows;
      }

      function drawBody() {
        tbody.textContent = "";
        for (const r of sortedRows()) {
          const tr = $("tr", { className: r.total === 0 ? "cda-zero" : "" });
          const nameCell = $("td", { className: "cda-sticky" }, r.name);
          if (!r.inRoster) nameCell.append($("span", { className: "cda-tag", textContent: "non-roster" }));
          tr.append(nameCell);
          for (const w of result.weekList) {
            const c = r.perWeek[w.key];
            const td = $("td", { className: c === 0 ? "cda-c0" : "" }, String(c));
            if (c > 0) {
              td.classList.add("cda-clickable");
              td.title = "Click to see these posts";
              td.onclick = () => openPostsPopup(r, w, r.posts[w.key], cid);
            }
            tr.append(td);
          }
          tr.append($("td", { className: "cda-total" }, String(r.total)));
          tbody.append(tr);
        }
        for (const h of headerCells) {
          h.el.classList.toggle("cda-sorted", h.col === sort.col);
          h.el.querySelector(".cda-caret").textContent =
            h.col === sort.col ? (sort.dir === "asc" ? " \u25B2" : " \u25BC") : "";
        }
      }

      function setSort(col) {
        if (sort.col === col) sort.dir = sort.dir === "asc" ? "desc" : "asc";
        else sort = { col, dir: col === "name" ? "asc" : "desc" };
        drawBody();
      }

      drawBody();
    }

    // --- Wire up the controls ---
    weekStartSel.onchange = updatePreview;
    courseStartInput.oninput = updatePreview;

    dcHead.onclick = () => {
      const show = dcBody.hidden;
      dcBody.hidden = !show;
      dcChev.textContent = show ? "\u25BE" : "\u25B8";
    };
    exHead.onclick = () => {
      const show = exBody.hidden;
      exBody.hidden = !show;
      exChev.textContent = show ? "\u25BE" : "\u25B8";
    };
    exSearch.oninput = () => {
      const q = exSearch.value.toLowerCase();
      exListBox.querySelectorAll(".cda-topic").forEach((l) => {
        l.style.display = l.dataset.name.includes(q) ? "flex" : "none";
      });
    };
    exClear.onclick = () => {
      excludedIds.clear();
      if (roster) buildExcludeList();
      exSearch.value = "";
      updateExcludeSummary();
    };

    btn.onclick = () => {
      overlay.hidden = false;
      const cid = getCourseId();
      // First open, or the user has moved to a different course: (re)load.
      if (loadedCourseId !== cid) {
        loadedCourseId = cid;
        topicCheckboxes = [];
        autoStart = null;
        roster = null;
        excludedIds.clear();
        courseStartInput.value = "";
        weekStartSel.value = "0";
        results.textContent = "";
        status.textContent = "";
        topicsBox.textContent = "Loading discussion topics\u2026";
        dcBody.hidden = true;
        dcChev.textContent = "\u25B8";
        dcSummary.textContent = "";
        dcCount.style.display = "none";
        dcHead.disabled = true;
        exListBox.textContent = "";
        exSearch.value = "";
        exBody.hidden = true;
        exChev.textContent = "\u25B8";
        updateExcludeSummary();
        updatePreview();
        loadTopics();
        loadStudents();
        loadCourseStart();
      }
    };
    close.onclick = () => { closePopup(); overlay.hidden = true; };
    overlay.onclick = (e) => { if (e.target === overlay) { closePopup(); overlay.hidden = true; } };
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      if (openPopup) { closePopup(); return; } // close the posts popup first
      if (!overlay.hidden) overlay.hidden = true;
    });
    runBtn.onclick = run;

    // Show the button only in a course's Discussions area. Canvas is a
    // single-page app, so re-check whenever the address changes.
    function updateFabVisibility() {
      const show = onDiscussionsPage();
      btn.style.display = show ? "inline-flex" : "none";
      if (!show && !overlay.hidden) { closePopup(); overlay.hidden = true; }
    }
    updateFabVisibility();
    window.addEventListener("popstate", updateFabVisibility);
    window.addEventListener("hashchange", updateFabVisibility);
    let lastPath = location.pathname;
    setInterval(() => {
      if (location.pathname !== lastPath) {
        lastPath = location.pathname;
        updateFabVisibility();
      }
    }, 800);

    if (!courseId) {
      btn.disabled = true;
      btn.title = "Open a course page first (the address should contain /courses/<id>)";
    }
  }

  buildUI();
})();