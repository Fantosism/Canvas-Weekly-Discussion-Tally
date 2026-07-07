/* =============================================================================
 * Canvas API validation — a no-install way to see exactly what this tool reads.
 * -----------------------------------------------------------------------------
 * You do NOT have to install anything to run this. Log into Canvas, open a
 * course page, open the browser's developer Console, paste this in, and press
 * Enter. It will read three things and print a report:
 *     1. the class roster (names)
 *     2. the list of discussion boards
 *     3. one discussion's posts, counted per person
 *
 * It is READ-ONLY. Notice that every line that touches the network uses
 * fetch("/api/v1/...") with method GET. A "/" path stays on the Canvas site you
 * are already on; GET only reads. Nothing is changed, saved, or sent anywhere.
 * ============================================================================= */
(async () => {
  // Remove Canvas's anti-hijacking "while(1);" prefix, then read the JSON.
  const strip = (t) => t.replace(/^while\(1\);|^for\s*\(;;\);/, "");
  const get = async (path) => {
    const r = await fetch(path, {              // GET (read-only) by default
      credentials: "same-origin",              // reuse your current Canvas login
      headers: { Accept: "application/json" },
    });
    if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status} on ${path}`), { status: r.status });
    return JSON.parse(strip(await r.text()));
  };

  // Read the course number out of the page address (local string parsing).
  const cid = (location.pathname.match(/\/courses\/(\d+)/) || [])[1];
  console.log("%cCanvas API validation (read-only)", "font-weight:bold;font-size:14px");
  if (!cid) return console.error("Not on a course page. The address needs /courses/<id>.");
  console.log("Course id:", cid);

  // 1) Roster — confirms names are readable and lets non-posters show as zero.
  let students = [];
  try {
    students = await get(`/api/v1/courses/${cid}/users?enrollment_type[]=student&per_page=100`);
    console.log(`OK  Roster: ${students.length} students visible`,
      students.length ? `(e.g. "${students[0].name}")` : "");
  } catch (e) {
    console.warn(`--  Roster restricted (HTTP ${e.status}). Non-posters can't be listed, but the rest still works.`);
  }

  // 2) Discussion boards — the list you'd choose from.
  let topics = [];
  try {
    topics = await get(`/api/v1/courses/${cid}/discussion_topics?per_page=100`);
    console.log(`OK  Discussions: ${topics.length} found`);
    console.table(topics.slice(0, 10).map((t) => ({ id: t.id, title: t.title })));
  } catch (e) {
    return console.error(`XX  Can't list discussions (HTTP ${e.status}).`);
  }
  if (!topics.length) return console.warn("No discussion boards in this course.");

  // 3) One discussion's posts — reads ONLY each author id + timestamp, then
  //    counts per person. (The post text is never touched.)
  const t = topics[0];
  try {
    const view = await get(`/api/v1/courses/${cid}/discussion_topics/${t.id}/view`);
    const names = {};
    (view.participants || []).forEach((p) => (names[p.id] = p.display_name || p.name));
    const counts = {};
    let n = 0;
    (function walk(nodes) {              // step through every reply in the thread
      (nodes || []).forEach((x) => {
        if (x && x.user_id && x.created_at && !x.deleted) {
          n++;
          const who = names[x.user_id] || `User ${x.user_id}`;
          counts[who] = (counts[who] || 0) + 1;
        }
        if (x && x.replies) walk(x.replies);
      });
    })(view.view);
    console.log(`OK  "${t.title}": ${n} posts, each with an author + timestamp`);
    console.table(
      Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([Student, Posts]) => ({ Student, Posts }))
    );
    console.log("Sample timestamps:", (view.view || []).slice(0, 3).map((x) => x && x.created_at));
    console.log("%cDone. This is everything the tool reads — nothing more.", "color:green;font-weight:bold");
  } catch (e) {
    console.error(`XX  Couldn't read posts for "${t.title}" (HTTP ${e.status}).`);
  }
})();