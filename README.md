# Canvas Discussion Analyzer

A small grading aid for Canvas discussion boards. It counts how many times each
person posted, broken down **per student and per week**, and lets you export
that as a spreadsheet (CSV). It's meant to save the time it takes to scroll
through a discussion board tallying participation by hand.

It works whether you're signed in as an **instructor** or a **student** — it
simply reports on the discussion pages your own account can already open.

---

## For the skeptical reader: what this does and does not do

This extension was written to be read. It is one short, un-minified JavaScript
file (`content.js`) with no outside libraries and nothing downloaded from the
internet. In plain terms:

**It does:**
- Read the class roster and the discussion posts that your account can already
  see when you click around Canvas.
- Count posts per person, per week, on your own computer.
- Build ordinary Canvas links to each post (from the post's id number) so you
  can click straight through to it — clicking a link just opens that discussion
  in Canvas, the same as clicking it yourself.
- Let you save the counts (and those links) as a CSV file or copy them to your
  clipboard.

**It does NOT:**
- **Send anything to anyone.** It never contacts any server except the Canvas
  site you're already logged into. There is no analytics, no tracking, no
  "phone home." (Proof: the only network call in the code targets a path that
  starts with `/api/v1/`, which stays on your Canvas site.)
- **Change anything.** Every request is a read-only *GET*. There is no code that
  can post, edit, delete, or grade — it cannot touch the gradebook or a
  student's work.
- **Grade for you.** It counts participation; you still make every judgment.
- **Store your password or any login token.** It reuses the browser session
  you already have open, the same way clicking a link does.
- **Read the text of posts.** For each post it keeps only three plain facts —
  who posted, when, and the post's id number (used to build the link). The
  message text is never read, shown, stored, or exported.

## Two-minute audit checklist

Anyone who wants to verify the claims above can, without installing anything:

1. **Open `content.js`.** It's plain, commented English-and-code. The top of the
   file lists these same guarantees next to how to check each one.
2. **Search the file for the word `fetch`.** There is exactly one. Its address
   always begins with `/api/v1/` — a Canvas-only, same-site path.
3. **Look at the one `fetch(...)` request** (from step 2). It sets
   `method: "GET"`, the read-only verb. No request anywhere sets POST, PUT, or
   DELETE, so nothing can be written or changed. (Those words appear in the file
   only inside comments that explain they're never used.)
4. **Search for `http://` or `https://`.** You won't find any outside web
   address to send data to.
5. **Open `manifest.json`.** The `permissions` list is empty, and site access
   (`host_permissions`) is limited to Canvas addresses only.
6. **Run the console test (below) instead of installing.** It prints, in your
   browser, exactly the data the tool reads — and nothing else happens.

---

## Try it with zero install (the console test)

You can see precisely what the tool reads before deciding to install it:

1. Sign into Canvas and open any course page (address contains `/courses/<id>`).
2. Open the developer Console:
   `F12`, or `Cmd+Option+J` (Mac) / `Ctrl+Shift+J` (Windows), then the
   **Console** tab.
3. Open `validate-in-console.js`, copy the whole thing, paste it into the
   Console, and press Enter. (Chrome may ask you to type `allow pasting` once.)

It prints the roster count, the discussion list, and a per-person post count for
one discussion. It reads only — nothing is installed, changed, or sent.

## Install (Load unpacked)

1. Download this folder.
2. Go to `chrome://extensions`.
3. Turn on **Developer mode** (top-right).
4. Click **Load unpacked** and choose this folder.
5. Open a Canvas course and go to its **Discussions** area, then click the
   **Analyze discussions** button in the bottom-right corner. (The button only
   appears within a course's Discussions pages, so it stays out of your way
   everywhere else.)

## Using a custom Canvas web address

The extension is set to run on `*.instructure.com`. If your school uses its own
address (e.g. `canvas.myschool.edu`), edit **manifest.json** and add it in the
two places shown, then reload the extension:

```json
"host_permissions": ["*://*.instructure.com/*", "*://canvas.myschool.edu/*"],
"content_scripts": [{
  "matches": ["*://*.instructure.com/courses/*", "*://canvas.myschool.edu/courses/*"],
  ...
}]
```

## Options in the panel

- **Week starts on** — pick any day of the week; the default is **Sunday**.
- **Course start date** — detected automatically from your Canvas course (or its
  term) and pre-filled. Edit the field to override it. If Canvas has no start
  date on record, the tool counts weeks from the earliest post and fills the
  field in with that date so you can see and change what it used.
- **Count enrolled students only** — leaves instructor/TA posts out of the counts.

**Exclude students** (below the discussion list) is a searchable multiselect of
the roster. Check anyone you want left out of the counts — test accounts, Student
View users, TAs, or "student instructor" accounts on the roster — and they're
dropped from both the totals and the table. It's collapsed by default with a
badge showing how many are excluded, and the results note which names were left
out. (If your Canvas hides the People page, the roster can't be read and this
list is unavailable.)

A **preview line** under the options shows exactly where Week 1 lands as you
change the start day or start date, so there's no guessing before you run it.

## Reading the results

- A **summary strip** up top: total posts, number of students, week span, average
  posts per student, and how many students have zero posts.
- The **table** has a Student column, one column per week (labelled with the week
  number *and* its date range, e.g. "Week 3 / Sep 15 – Sep 21"), and a Total.
- **Click any week's number** to open a small popup listing that student's posts
  for that week, each as a link that opens the post directly in Canvas.
- **Click any column header to sort** — e.g. by Total or by a single week to see
  who's behind at a glance. Click Student to sort alphabetically.
- The bottom **All students** row shows how many posts landed in each week.

## Exports

- **Summary CSV** — the student-by-week count table, with the totals row.
- **Detailed CSV** — one row per post (student, week, discussion, timestamp, and
  a direct **link** to the post), handy for spot-checking any tally.
- **Copy summary** — puts the summary table on your clipboard.

## Good to know

- **Both replies and thread-starting posts count.** In courses where students
  create their own discussion threads, the person who started a thread gets
  credit for the opening post (it's stored on the topic, not among the replies).
  In the per-post popup, opening posts are tagged "started" and link to the top
  of the thread.
- If the **People** page is restricted for your account, the roster read may
  fail. The tool still counts posts; it just can't list people who never posted.
  You'll see a plain-language notice when this happens.
- Group or section-restricted discussions show only what your account can see —
  the same as browsing them by hand.
- Timestamps are shown in your computer's local time zone.
- This reads only what you can already view. Institutions differ on acceptable
  use of course data, so it's worth a glance at your school's policy before
  sharing results widely.

## Files in this folder

- `content.js` — the whole program, heavily commented (start here to audit).
- `content.css` — styling for the on-page panel.
- `manifest.json` — the extension's settings and permissions.
- `popup.html` — the short note shown from the toolbar icon.
- `validate-in-console.js` — the no-install console test described above.