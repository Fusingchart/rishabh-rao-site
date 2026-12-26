// The editor layout: an explorer, one open file, and a terminal panel.
// The files are the <article data-path> elements in #content (also the no-JS version of the site),
// every [data-file] link is a binary, and every program in window.rrDemos lives in ~/bin.
(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const content = $("content"), tree = $("tree"), docEl = $("doc"), crumbs = $("crumbs"), pager = $("pager");
  const tab = $("tab"), editor = $("editor"), scrim = $("scrim"), filesToggle = $("files-toggle");
  const panel = $("panel"), panelToggle = $("panel-toggle"), screen = $("screen"), out = $("out");
  const line = $("line"), promptEl = $("prompt"), input = $("cmd");
  const demos = window.rrDemos || {};
  const coarsePointer = matchMedia("(pointer: coarse)").matches;
  const narrow = matchMedia("(max-width: 820px)");
  const GITHUB_USER = "Fusingchart";
  const SOURCE_URL = "https://github.com/Fusingchart/rishabh-rao-site/blob/main/demos.js";

  // ------------------------------------------------------------------ filesystem
  const HOME = "/home/rishabh";
  const ABOUT = `${HOME}/about.md`;
  const files = new Map();               // insertion order = reading order within a folder
  const dirs = new Set(["/"]);
  const parentOf = (p) => p.slice(0, p.lastIndexOf("/")) || "/";
  const baseName = (p) => p.slice(p.lastIndexOf("/") + 1);
  const display = (p) => (p === HOME ? "~" : p.startsWith(HOME + "/") ? "~" + p.slice(HOME.length) : p);
  const relative = (p) => (p.startsWith(HOME + "/") ? p.slice(HOME.length + 1) : p);
  const byteSize = (text) => new TextEncoder().encode(text).length;

  function addFile(rel, entry) {
    const abs = `${HOME}/${rel}`;
    files.set(abs, entry);
    for (let d = parentOf(abs); d !== "/"; d = parentOf(d)) dirs.add(d);
  }
  content.querySelectorAll("[data-path]").forEach((node) =>
    addFile(node.dataset.path, { kind: "doc", node, date: node.dataset.date, bytes: byteSize(node.textContent.replace(/\s+/g, " ").trim()) }));
  content.querySelectorAll("[data-file]").forEach((link) =>
    addFile(link.dataset.file, { kind: "binary", link, href: link.getAttribute("href"), date: link.dataset.date }));
  for (const [name, demo] of Object.entries(demos)) {
    addFile(`bin/${name}`, { kind: "exe", demo, date: demo.date, bytes: byteSize(demo.run.toString()) });
  }

  let cwd = HOME;

  function resolve(path) {
    if (!path || path === "~") return HOME;
    path = path.toLowerCase();
    const full = path.startsWith("~/") ? HOME + path.slice(1) : path.startsWith("/") ? path : `${cwd}/${path}`;
    const parts = [];
    for (const part of full.split("/")) {
      if (!part || part === ".") continue;
      if (part === "..") parts.pop();
      else parts.push(part);
    }
    return "/" + parts.join("/");
  }

  // Explorer order: the top level reads like a portfolio, folders keep their page order.
  const TOP_ORDER = ["about.md", "research", "projects", "robotics", "honors.md", "contact.md", "resume.pdf", "bin"];
  function entriesIn(dir) {
    const items = [];
    for (const d of dirs) if (d !== dir && parentOf(d) === dir) items.push({ name: baseName(d), abs: d, isDir: true });
    for (const [abs, entry] of files) if (parentOf(abs) === dir) items.push({ name: baseName(abs), abs, isDir: false, entry });
    if (dir === HOME) {
      const rank = (name) => (TOP_ORDER.includes(name) ? TOP_ORDER.indexOf(name) : TOP_ORDER.length);
      items.sort((a, b) => rank(a.name) - rank(b.name));
    }
    return items;
  }
  const sortedEntries = (dir) => entriesIn(dir).sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name) : a.isDir ? -1 : 1));

  const readingOrder = [];
  (function collect(dir) {
    for (const item of entriesIn(dir)) {
      if (item.isDir) collect(item.abs);
      else if (item.entry.kind !== "binary") readingOrder.push(item.abs);
    }
  })(HOME);

  const filesUnder = (dir) => [...files.keys()].filter((abs) => abs.startsWith(dir + "/")).length;

  // ------------------------------------------------------------------ small DOM helpers
  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }
  const span = (text, cls) => el("span", cls, text);

  function link(href, text, external = /^https?:/.test(href)) {
    const a = el("a", null, text);
    a.href = href;
    if (external) { a.target = "_blank"; a.rel = "noopener"; }
    return a;
  }

  // ------------------------------------------------------------------ explorer
  const GLYPH = { doc: "#", exe: "$", binary: "↗" };
  const collapsed = new Set();
  let current = null;

  function renderExplorer() {
    const build = (dir, depth) => {
      const items = [];
      for (const item of entriesIn(dir)) {
        const li = el("li");
        if (item.isDir) {
          const open = !collapsed.has(item.abs);
          const row = el("button", "row row--dir");
          row.type = "button";
          row.style.setProperty("--depth", depth);
          row.setAttribute("aria-expanded", String(open));
          row.append(span(open ? "▾" : "▸", "row__icon"), span(item.name, "row__name"), span(String(filesUnder(item.abs)), "row__count"));
          row.addEventListener("click", () => {
            if (open) collapsed.add(item.abs); else collapsed.delete(item.abs);
            renderExplorer();
          });
          li.append(row);
          if (open) {
            const group = el("ul", "tree__group");
            group.append(...build(item.abs, depth + 1));
            li.append(group);
          }
        } else {
          const kind = item.entry.kind;
          const row = link(kind === "binary" ? item.entry.href : `#${relative(item.abs)}`, null, kind === "binary");
          row.className = `row row--${kind}`;
          row.style.setProperty("--depth", depth);
          row.append(span(GLYPH[kind], "row__icon"), span(item.name, "row__name"));
          if (item.abs === current) row.setAttribute("aria-current", "page");
          li.append(row);
        }
        items.push(li);
      }
      return items;
    };
    tree.replaceChildren(...build(HOME, 0));
  }

  // ------------------------------------------------------------------ editor
  function docView(node) {
    const doc = node.cloneNode(true);
    doc.removeAttribute("id");
    doc.querySelectorAll("[id]").forEach((n) => n.removeAttribute("id"));
    const stack = doc.querySelector(".stack");
    if (stack) {
      const items = stack.textContent.split("·").map((s) => s.trim()).filter(Boolean);
      stack.replaceChildren(...items.map((t) => span(t, "chip")));
    }
    return doc;
  }

  const KEYWORDS = new Set("const let var function return if else for while of in new await async break continue true false null undefined typeof".split(" "));
  const JS_TOKEN = /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|(\b0x[\da-fA-F]+\b|\b\d[\d_]*(?:\.\d+)?\b)|([A-Za-z_$][\w$]*)/g;

  function highlight(code) {
    const frag = document.createDocumentFragment();
    let last = 0;
    for (const m of code.matchAll(JS_TOKEN)) {
      if (m.index > last) frag.append(code.slice(last, m.index));
      const end = m.index + m[0].length;
      let cls = null;
      if (m[1]) cls = "tk-comment";
      else if (m[2]) cls = "tk-string";
      else if (m[3]) cls = "tk-number";
      else if (KEYWORDS.has(m[4])) cls = "tk-keyword";
      else if (/^\s*\(/.test(code.slice(end, end + 3))) cls = "tk-fn";
      frag.append(cls ? span(m[0], cls) : m[0]);
      last = end;
    }
    frag.append(code.slice(last));
    return frag;
  }

  // Function.toString keeps the file's indentation on every line but the first.
  function dedent(source) {
    const lines = source.split("\n");
    const indents = lines.slice(1).filter((l) => l.trim()).map((l) => /^ */.exec(l)[0].length);
    const cut = indents.length ? Math.min(...indents) : 0;
    return [lines[0], ...lines.slice(1).map((l) => l.slice(Math.min(cut, /^ */.exec(l)[0].length)))].join("\n");
  }

  function codeBlock(source) {
    const block = el("div", "code");
    const gutter = el("pre", "code__gutter", source.split("\n").map((_, i) => i + 1).join("\n"));
    gutter.setAttribute("aria-hidden", "true");
    const pre = el("pre", "code__src");
    const code = el("code");
    code.append(highlight(source));
    pre.append(code);
    block.append(gutter, pre);
    return block;
  }

  function programView(name, demo) {
    const article = el("article", "doc doc--program");
    article.append(
      el("h3", null, name),
      el("p", "meta", `Program · ~/bin/${name} · JavaScript, runs in your browser`),
      el("p", "lede", demo.about),
    );
    const usage = el("p", "usage");
    usage.append(span("usage ", "usage__label"), el("code", null, demo.usage));
    const actions = el("p", "links");
    const run = el("button", "run", `▶ run  ${demo.example}`);
    run.type = "button";
    run.dataset.run = demo.example;
    actions.append(run, link(`#${demo.related}`, `the write-up: ${demo.related}`), link(SOURCE_URL, "full source ↗"));
    article.append(usage, actions, el("h4", null, demo.sourceTitle), codeBlock(dedent(demo.source.toString())));
    return article;
  }

  function openFile(abs) {
    const entry = files.get(abs);
    current = abs;
    docEl.replaceChildren(entry.kind === "exe" ? programView(baseName(abs), entry.demo) : docView(entry.node));
    tab.textContent = baseName(abs);

    crumbs.replaceChildren(link("#about.md", "~"));
    relative(abs).split("/").forEach((part, i, parts) => crumbs.append(span("/", "crumbs__sep"), span(part, i === parts.length - 1 ? "crumbs__file" : null)));

    const index = readingOrder.indexOf(abs);
    pager.replaceChildren();
    const pagerLink = (target, label, cls) => {
      const a = link(`#${relative(target)}`, null);
      a.className = cls;
      a.append(span(label, "pager__label"), span(relative(target), "pager__path"));
      return a;
    };
    if (index > 0) pager.append(pagerLink(readingOrder[index - 1], "← previous", "pager__prev"));
    if (index < readingOrder.length - 1) pager.append(pagerLink(readingOrder[index + 1], "next →", "pager__next"));

    renderExplorer();
    editor.scrollTop = 0;
    document.title = abs === ABOUT ? "rishabh rao" : `${baseName(abs)} — rishabh rao`;
    setDrawer(false);
    if (!running) restorePanelHeight();
  }

  function pathFromHash() {
    const raw = decodeURIComponent(location.hash.slice(1)).replace(/^~?\//, "");
    if (!raw) return null;
    const abs = resolve(`~/${raw}`);
    const entry = files.get(abs);
    return entry && entry.kind !== "binary" ? abs : null;
  }

  // Opening a file goes through the URL, so back/forward and shared links work.
  function navigate(abs) {
    const hash = `#${relative(abs)}`;
    if (location.hash === hash) openFile(abs);
    else location.hash = hash;
  }

  window.addEventListener("hashchange", () => openFile(pathFromHash() || ABOUT));

  // ------------------------------------------------------------------ explorer drawer (narrow screens)
  function setDrawer(open) {
    document.body.classList.toggle("drawer-open", open);
    filesToggle.setAttribute("aria-expanded", String(open));
    scrim.hidden = !open;
  }
  filesToggle.addEventListener("click", () => setDrawer(!document.body.classList.contains("drawer-open")));
  scrim.addEventListener("click", () => setDrawer(false));

  // ------------------------------------------------------------------ terminal panel
  function setPanelOpen(open) {
    panel.classList.toggle("is-collapsed", !open);
    panelToggle.setAttribute("aria-expanded", String(open));
    if (open) scrollToEnd();
  }
  const panelOpen = () => !panel.classList.contains("is-collapsed");

  // Programs draw into the panel, so give them room before they measure it. The next file you
  // open puts the panel back the way it was, so reading space comes back.
  let heightBeforeProgram = null;
  function makeRoomForProgram() {
    setPanelOpen(true);
    const want = Math.round(window.innerHeight * (narrow.matches ? 0.6 : 0.5));
    if (panel.offsetHeight >= want) return;
    if (heightBeforeProgram === null) heightBeforeProgram = panel.style.height;
    panel.style.height = `${want}px`;
  }
  function restorePanelHeight() {
    if (heightBeforeProgram === null) return;
    panel.style.height = heightBeforeProgram;
    heightBeforeProgram = null;
  }

  panelToggle.addEventListener("click", () => {
    setPanelOpen(!panelOpen());
    if (panelOpen() && !coarsePointer) input.focus({ preventScroll: true });
  });
  $("panel-clear").addEventListener("click", () => out.replaceChildren());

  $("panel-resize").addEventListener("pointerdown", (e) => {
    e.preventDefault();
    const handle = e.currentTarget;
    const startY = e.clientY, startHeight = panel.offsetHeight;
    heightBeforeProgram = null;      // the user chose a size; keep it
    handle.setPointerCapture(e.pointerId);
    setPanelOpen(true);
    const move = (ev) => {
      const height = Math.min(window.innerHeight - 140, Math.max(90, startHeight + startY - ev.clientY));
      panel.style.height = `${height}px`;
    };
    const stop = () => { handle.removeEventListener("pointermove", move); handle.removeEventListener("pointerup", stop); };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", stop);
  });

  // ------------------------------------------------------------------ terminal output
  const scrollToEnd = () => { screen.scrollTop = screen.scrollHeight; };

  function append(node) {
    out.append(node);
    scrollToEnd();
    return node;
  }

  function print(text = "", cls) {
    return append(el("div", cls ? `o ${cls}` : "o", text));
  }

  function printLine(...parts) {
    const div = el("div", "o");
    div.append(...parts);
    return append(div);
  }

  function grid(cls) {
    return append(el("div", `o ${cls}`));
  }

  function cmdButton(command, label = command) {
    const button = el("button", "cmd", label);
    button.type = "button";
    button.dataset.cmd = command;
    return button;
  }

  // What clicking a filesystem entry in the terminal does.
  function openCommand(item) {
    if (item.isDir) return `cd ${display(item.abs)} && ls`;
    return item.entry.kind === "exe" ? baseName(item.abs) : `open ${display(item.abs)}`;
  }

  function fileButton(item) {
    const kind = item.isDir ? "dir" : item.entry.kind;
    const button = el("button", `fname f-${kind}`, item.name + (item.isDir ? "/" : kind === "exe" ? "*" : ""));
    button.type = "button";
    button.dataset.cmd = openCommand(item);
    return button;
  }

  function renderPrompt(target) {
    target.replaceChildren(span("rishabh@rishrao", "p-user"), ":", span(display(cwd), "p-path"), "$ ");
  }

  function echoCommand(raw, suffix) {
    const div = el("div", "o echo");
    renderPrompt(div);
    div.append(span(raw, "typed"));
    if (suffix) div.append(span(suffix, "muted"));
    append(div);
  }

  function measure() {
    const probe = span("0".repeat(40), "probe");
    out.append(probe);
    const box = probe.getBoundingClientRect();
    probe.remove();
    const charWidth = box.width / 40 || 8, lineHeight = box.height || 18;
    return {
      cols: Math.max(20, Math.floor(out.clientWidth / charWidth)),
      rows: Math.max(8, Math.floor(screen.clientHeight / lineHeight)),
    };
  }

  const humanSize = (bytes) => (bytes == null ? "?" : bytes < 1024 ? String(bytes) : `${(bytes / 1024).toFixed(1)}k`);
  const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  const shortDate = (yyyymm) => (yyyymm ? `${MONTHS[Number(yyyymm.slice(5, 7)) - 1]} ${yyyymm.slice(0, 4)}` : "");

  function suggestFiles(word) {
    const needle = word.toLowerCase().replace(/^\.?\/?/, "").replace(/\.md$/, "");
    if (!needle) return [];
    return [...files].filter(([abs, entry]) => entry.kind === "doc" && relative(abs).includes(needle)).map(([abs]) => abs).slice(0, 3);
  }

  function editDistance(a, b) {
    const row = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      let prev = row[0];
      row[0] = i;
      for (let j = 1; j <= b.length; j++) {
        const tmp = row[j];
        row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
        prev = tmp;
      }
    }
    return row[b.length];
  }

  // `cat`, `open`, `less`… all show the file in the editor rather than in the terminal.
  function openInEditor(arg, verb) {
    const abs = resolve(arg);
    const entry = files.get(abs);
    if (!entry) {
      if (dirs.has(abs)) { printLine(span(`${verb}: ${arg}: is a directory · `, "err"), cmdButton(`ls ${display(abs)}`)); return false; }
      const row = printLine(span(`${verb}: ${arg}: no such file`, "err"));
      const guesses = suggestFiles(arg);
      if (guesses.length) {
        row.append(span(" · did you mean ", "muted"));
        guesses.forEach((g, i) => row.append(i ? " " : "", cmdButton(`open ${display(g)}`, relative(g))));
      }
      return false;
    }
    if (entry.kind === "binary") { entry.link.click(); print(`opened ${baseName(abs)} in a new tab`, "muted"); return true; }
    navigate(abs);
    if (narrow.matches) setPanelOpen(false);
    print(`opened ${display(abs)} in the editor`, "muted");
    return true;
  }

  // ------------------------------------------------------------------ commands
  const commands = {
    help: {
      desc: "list commands",
      usage: "help [command]",
      run(args) {
        if (args[0]) {
          const name = args[0].toLowerCase();
          const target = commands[ALIASES[name]?.[0] || name] || demos[name];
          if (!target || target.hidden) { print(`help: no such command: ${name}`, "err"); return false; }
          print(`${name} — ${target.desc}`);
          if (target.usage) print(`usage: ${target.usage}`, "muted");
          return;
        }
        const list = grid("help");
        for (const [name, cmd] of Object.entries(commands)) {
          if (!cmd.hidden && !cmd.unlisted) list.append(cmdButton(name), span(cmd.desc, "muted"));
        }
        for (const [name, demo] of Object.entries(demos)) list.append(cmdButton(name), span(`program: ${demo.desc}`, "muted"));
        print("also pwd, echo, date, history, resume, email, github, source. tab completes, ↑ ↓ recalls, ctrl+c stops a program, ctrl+` hides this panel.", "muted");
      },
    },

    ls: {
      desc: "list files",
      usage: "ls [-l] [path]",
      async run(args) {
        const long = args.some((a) => /^-\w*l/.test(a));
        const paths = args.filter((a) => !a.startsWith("-"));
        const target = paths[0] ? resolve(paths[0]) : cwd;
        let items;
        if (files.has(target)) items = [{ name: baseName(target), abs: target, isDir: false, entry: files.get(target) }];
        else if (dirs.has(target)) items = sortedEntries(target);
        else { print(`ls: ${paths[0]}: no such file or directory`, "err"); return false; }

        if (!long) {
          const row = grid("ls");
          items.forEach((item) => row.append(fileButton(item)));
          return;
        }
        for (const item of items) {
          if (item.entry?.kind === "binary" && item.entry.bytes === undefined) {
            try {
              const res = await fetch(item.entry.href, { method: "HEAD" });
              item.entry.bytes = Number(res.headers.get("content-length")) || null;
            } catch { item.entry.bytes = null; }
          }
        }
        print(`total ${items.length}`, "muted");
        const table = grid("lsl");
        for (const item of items) {
          const perms = item.isDir ? "drwxr-xr-x" : item.entry.kind === "exe" ? "-rwxr-xr-x" : "-rw-r--r--";
          const bytes = item.isDir ? [...files].filter(([abs]) => abs.startsWith(item.abs + "/")).reduce((sum, [, e]) => sum + (e.bytes || 0), 0) : item.entry.bytes;
          table.append(span(perms, "muted"), span(humanSize(bytes), "num"), span(item.isDir ? "" : shortDate(item.entry.date), "muted"), fileButton(item));
        }
      },
    },

    cd: {
      desc: "change directory",
      usage: "cd [path]",
      run(args) {
        const target = resolve(args[0] || "~");
        if (files.has(target)) { print(`cd: not a directory: ${args[0]}`, "err"); return false; }
        if (!dirs.has(target)) { print(`cd: no such directory: ${args[0]}`, "err"); return false; }
        cwd = target;
        renderPrompt(promptEl);
      },
    },

    open: {
      desc: "open a file in the editor (also: resume, github, email, source)",
      usage: "open <file | resume | github | email | source>",
      run(args) {
        const what = (args[0] || "").toLowerCase();
        if (!what) { print(`usage: ${commands.open.usage}`, "muted"); return false; }
        const shortcuts = {
          resume: () => files.get(`${HOME}/resume.pdf`).link.click(),
          github: () => window.open(`https://github.com/${GITHUB_USER}`, "_blank", "noopener"),
          email: () => $("email-link").click(),
          source: () => $("source-link").click(),
        };
        if (shortcuts[what]) { shortcuts[what](); print(`opened ${what}`, "muted"); return; }
        return args.map((a) => openInEditor(a, "open")).every(Boolean);
      },
    },

    cat: {
      desc: "read a file (opens it in the editor)",
      usage: "cat <file>",
      run(args) {
        if (!args.length) { printLine(span("usage: cat <file>   try ", "muted"), cmdButton("cat about.md"), " ", cmdButton("ls")); return false; }
        return openInEditor(args[0], "cat");
      },
    },

    tree: {
      desc: "show every file",
      usage: "tree [path]",
      run(args) {
        const start = resolve(args[0] || ".");
        if (!dirs.has(start)) { print(`tree: ${args[0]}: not a directory`, "err"); return false; }
        print(display(start), "f-dir");
        let dirCount = 0, fileCount = 0;
        const walk = (dir, prefix) => {
          const items = sortedEntries(dir);
          items.forEach((item, i) => {
            const last = i === items.length - 1;
            printLine(span(prefix + (last ? "└── " : "├── "), "muted"), fileButton(item));
            if (item.isDir) { dirCount++; walk(item.abs, prefix + (last ? "    " : "│   ")); }
            else fileCount++;
          });
        };
        walk(start, "");
        print(`${dirCount} directories, ${fileCount} files`, "muted");
      },
    },

    grep: {
      desc: "search everything I’ve written",
      usage: "grep <text> [path]",
      run(args) {
        const [pattern, scopeArg] = args.filter((a) => !a.startsWith("-"));
        if (!pattern) { printLine(span("usage: grep <text> [path]   try ", "muted"), cmdButton("grep pytorch"), " ", cmdButton("grep world")); return false; }
        const scope = scopeArg ? resolve(scopeArg) : HOME;
        const needle = new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
        let matches = 0;
        const filesHit = new Set();
        for (const [abs, entry] of files) {
          if (entry.kind !== "doc" || !(abs === scope || abs.startsWith(scope + "/"))) continue;
          for (const block of entry.node.querySelectorAll("h3, h4, p, li, dt, dd")) {
            const text = block.textContent.replace(/\s+/g, " ").trim();
            needle.lastIndex = 0;
            const first = needle.exec(text);
            if (!first) continue;
            matches++;
            filesHit.add(abs);
            let from = Math.max(0, first.index - 40);
            if (from) from = text.indexOf(" ", from) + 1 || from;
            const snippet = (from ? "…" : "") + text.slice(from, from + 110) + (from + 110 < text.length ? "…" : "");
            const row = printLine(cmdButton(`open ${display(abs)}`, relative(abs)), span("  ", "muted"));
            let last = 0;
            for (const m of snippet.matchAll(needle)) {
              row.append(snippet.slice(last, m.index), el("mark", null, m[0]));
              last = m.index + m[0].length;
            }
            row.append(snippet.slice(last));
          }
        }
        if (!matches) { print(`no matches for "${pattern}"`, "muted"); return false; }
        print(`${matches} ${matches === 1 ? "match" : "matches"} in ${filesHit.size} ${filesHit.size === 1 ? "file" : "files"}. click one to open it.`, "muted");
      },
    },

    whoami: { desc: "who is this", run() { return openInEditor("~/about.md", "whoami"); } },

    activity: {
      desc: "my latest commits, live from GitHub",
      async run(args, io) {
        const loading = print(`asking github for ${GITHUB_USER}'s latest commits…`, "muted");
        const res = await fetch(`https://api.github.com/search/commits?q=author:${GITHUB_USER}&sort=author-date&order=desc&per_page=12`, {
          signal: io.signal,
          headers: { Accept: "application/vnd.github+json" },
        });
        loading.remove();
        if (res.status === 403 || res.status === 429) {
          printLine(span("github's search limit for this connection is used up (10 a minute). try again shortly, or see ", "muted"), link(`https://github.com/${GITHUB_USER}`, `github.com/${GITHUB_USER}`));
          return false;
        }
        if (!res.ok) throw new Error(`github api returned ${res.status}`);
        const { total_count: total, items } = await res.json();
        if (!items.length) { print("no public commits found.", "muted"); return; }
        print(`${total.toLocaleString()} public commits. the latest ${items.length}:`, "muted");
        const table = grid("act");
        for (const item of items) {
          const repo = item.repository.full_name;
          table.append(
            span(item.commit.author.date.slice(0, 10), "muted"),
            link(item.repository.html_url, repo.startsWith(`${GITHUB_USER}/`) ? repo.slice(GITHUB_USER.length + 1) : repo),
            link(item.html_url, item.commit.message.split("\n")[0]),
          );
        }
        print("private repos (most of the research) don't show up here.", "muted");
      },
    },

    run: {
      desc: "run a program from ~/bin",
      usage: "run <program> [args]",
      async run(args, io) {
        const demo = demos[(args[0] || "").toLowerCase()];
        if (!demo) {
          const row = printLine(span(args[0] ? `run: no program named ${args[0]}. ` : "programs: ", args[0] ? "err" : "muted"));
          Object.keys(demos).forEach((name, i) => row.append(i ? " " : "", cmdButton(name)));
          return false;
        }
        io.args = args.slice(1);
        await demo.run(io);
      },
    },

    clear: { desc: "clear the terminal", run() { out.replaceChildren(); } },
    history: { desc: "commands you’ve run", unlisted: true, run() { historyList.forEach((cmd, i) => printLine(span(String(i + 1).padStart(4) + "  ", "muted"), cmdButton(cmd))); } },
    pwd: { desc: "print the current directory", unlisted: true, run() { print(cwd); } },
    echo: { desc: "print text", unlisted: true, run(args) { print(args.join(" ")); } },
    date: { desc: "print the date", unlisted: true, run() { print(new Date().toString()); } },
    resume: { desc: "open my resume (pdf)", unlisted: true, run() { return commands.open.run(["resume"]); } },
    email: { desc: "email me", unlisted: true, run() { return commands.open.run(["email"]); } },
    github: { desc: "open my github", unlisted: true, run() { return commands.open.run(["github"]); } },
    source: { desc: "read this site’s code", unlisted: true, run() { return commands.open.run(["source"]); } },

    git: {
      hidden: true,
      run(args, io) {
        if (args[0] === "log") return commands.activity.run([], io);
        printLine(span("git: this is a website, not a repo. the real ones: ", "muted"), link(`https://github.com/${GITHUB_USER}`, `github.com/${GITHUB_USER}`));
      },
    },
    sudo: { hidden: true, run() { print("rishabh is not in the sudoers file. this incident will be reported.", "err"); return false; } },
    rm: { hidden: true, run() { print("rm: permission denied. nice try.", "err"); return false; } },
    vim: { hidden: true, run() { print("no editors here except the one above. (you'd never get out of vim anyway.)", "muted"); } },
  };

  const ALIASES = {
    ll: ["ls", ["-l"]], la: ["ls", ["-l"]], dir: ["ls", []],
    less: ["cat", []], more: ["cat", []], bat: ["cat", []], head: ["cat", []], type: ["cat", []], code: ["open", []],
    man: ["help", []], cls: ["clear", []], log: ["activity", []],
    nano: ["vim", []], vi: ["vim", []], emacs: ["vim", []], nvim: ["vim", []],
  };

  // ------------------------------------------------------------------ execution
  const historyList = [];
  let historyIndex = -1;
  let draft = "";
  let running = null;

  function tokenize(raw) {
    const tokens = [];
    for (const m of raw.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)) tokens.push(m[1] ?? m[2] ?? m[3]);
    return tokens;
  }

  function demoFor(name) {
    if (demos[name]) return demos[name];
    if (!name.includes("/")) return null;
    const entry = files.get(resolve(name));
    return entry?.kind === "exe" ? entry.demo : null;
  }

  function makeIO(args) {
    const controller = new AbortController();
    running = controller;
    const { signal } = controller;
    const stopped = () => new DOMException("stopped", "AbortError");
    const sleep = (ms) => new Promise((done, fail) => {
      if (signal.aborted) return fail(stopped());
      const onAbort = () => { clearTimeout(timer); fail(stopped()); };
      const timer = setTimeout(() => { signal.removeEventListener("abort", onAbort); done(); }, ms);
      signal.addEventListener("abort", onAbort, { once: true });
    });
    return { args, signal, ...measure(), print, line: printLine, node: append, cmd: cmdButton, sleep, yield: () => sleep(0) };
  }

  async function runOne(raw) {
    const [first, ...args] = tokenize(raw);
    if (!first) return true;
    const name = first.toLowerCase();
    try {
      const demo = demoFor(name) || (name === "run" && demos[(args[0] || "").toLowerCase()]);
      if (demo) makeRoomForProgram();
      const io = makeIO(args);
      if (demoFor(name)) { await demo.run(io); return true; }
      const [commandName, extraArgs] = ALIASES[name] || [name, []];
      const command = commands[commandName];
      if (command) return (await command.run([...extraArgs, ...args], io)) !== false;

      const abs = resolve(first);
      if (dirs.has(abs)) { cwd = abs; renderPrompt(promptEl); return true; }       // zsh-style autocd
      if (files.has(abs)) return openInEditor(first, name);
      const row = printLine(span(`command not found: ${first}`, "err"));
      const names = [...Object.keys(commands).filter((n) => !commands[n].hidden), ...Object.keys(demos)];
      const [closest, distance] = names.map((n) => [n, editDistance(name, n)]).sort((a, b) => a[1] - b[1])[0];
      if (distance <= 2) row.append(span(" · did you mean ", "muted"), cmdButton(closest), span("?", "muted"));
      else row.append(span(" · try ", "muted"), cmdButton("help"));
      return false;
    } catch (error) {
      if (error.name === "AbortError") { print("^C", "muted"); return false; }
      print(`${name}: ${error.message}`, "err");
      return false;
    } finally {
      running = null;
    }
  }

  async function exec(raw) {
    if (running) return;
    raw = raw.trim();
    echoCommand(raw);
    if (!raw) return;
    if (historyList[historyList.length - 1] !== raw) historyList.push(raw);
    historyIndex = -1;
    line.hidden = true;
    for (const part of raw.split("&&")) {
      if (!(await runOne(part.trim()))) break;
    }
    line.hidden = false;
    scrollToEnd();
    if (!coarsePointer && panelOpen()) input.focus({ preventScroll: true });
  }

  // ------------------------------------------------------------------ completion and keys
  let lastTab = null;

  function complete() {
    const caret = input.selectionStart;
    const before = input.value.slice(0, caret), after = input.value.slice(caret);
    const word = /(\S*)$/.exec(before)[1];
    const head = before.slice(0, before.length - word.length);
    let candidates;
    if ((!head.trim() || /&&\s*$/.test(head)) && !word.includes("/")) {
      const names = [...Object.keys(commands).filter((n) => !commands[n].hidden), ...Object.keys(ALIASES), ...Object.keys(demos)];
      candidates = names.filter((n) => n.startsWith(word.toLowerCase()));
    } else {
      const slash = word.lastIndexOf("/");
      const dirPart = word.slice(0, slash + 1), base = word.slice(slash + 1).toLowerCase();
      const dir = resolve(dirPart || ".");
      if (!dirs.has(dir)) return;
      candidates = sortedEntries(dir).filter((c) => c.name.startsWith(base)).map((c) => dirPart + c.name + (c.isDir ? "/" : ""));
    }
    candidates = [...new Set(candidates)].sort();
    if (!candidates.length) return;

    let completion = candidates[0];
    if (candidates.length === 1) { if (!completion.endsWith("/")) completion += " "; }
    else for (const c of candidates) while (!c.startsWith(completion)) completion = completion.slice(0, -1);

    if (completion.length > word.length) {
      input.value = head + completion + after;
      const pos = (head + completion).length;
      input.setSelectionRange(pos, pos);
      lastTab = null;
    } else if (lastTab === input.value) {
      echoCommand(input.value);
      const row = grid("ls");
      candidates.forEach((c) => row.append(span(c)));
    } else {
      lastTab = input.value;
    }
  }

  input.addEventListener("keydown", (e) => {
    if (e.key !== "Tab") lastTab = null;
    if (e.key === "Enter") {
      e.preventDefault();
      const value = input.value;
      input.value = "";
      exec(value);
    } else if (e.key === "Tab") {
      e.preventDefault();
      complete();
    } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      if (!historyList.length) return;
      e.preventDefault();
      if (historyIndex === -1) { if (e.key === "ArrowDown") return; draft = input.value; historyIndex = historyList.length; }
      historyIndex = Math.max(0, historyIndex + (e.key === "ArrowUp" ? -1 : 1));
      if (historyIndex >= historyList.length) { historyIndex = -1; input.value = draft; }
      else input.value = historyList[historyIndex];
      input.setSelectionRange(input.value.length, input.value.length);
    } else if (e.ctrlKey && e.key.toLowerCase() === "c") {
      e.preventDefault();
      echoCommand(input.value, "^C");
      input.value = "";
    } else if (e.ctrlKey && e.key.toLowerCase() === "l") {
      e.preventDefault();
      out.replaceChildren();
    } else if (e.ctrlKey && e.key.toLowerCase() === "u") {
      e.preventDefault();
      input.value = "";
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.ctrlKey && e.key === "`") {
      e.preventDefault();
      setPanelOpen(!panelOpen());
      if (panelOpen()) input.focus({ preventScroll: true });
      return;
    }
    if (e.key === "Escape" && document.body.classList.contains("drawer-open")) { setDrawer(false); return; }
    if (running && ((e.ctrlKey && e.key.toLowerCase() === "c") || e.key === "Escape")) {
      e.preventDefault();
      running.abort();
    }
  });

  document.addEventListener("click", (e) => {
    const run = e.target.closest("[data-run]");
    if (run) { e.preventDefault(); setPanelOpen(true); exec(run.dataset.run); return; }
    const command = e.target.closest("[data-cmd]");
    if (command && panel.contains(command)) { e.preventDefault(); exec(command.dataset.cmd); return; }
    if (screen.contains(e.target) && !e.target.closest("a, button") && !String(getSelection()) && !line.hidden) {
      input.focus({ preventScroll: true });
    }
  });

  // ------------------------------------------------------------------ start
  renderPrompt(promptEl);
  if (narrow.matches) setPanelOpen(false);
  printLine(span("type ", "muted"), cmdButton("help"), span(" to see what this terminal can do. files you open from here show up in the editor.", "muted"));
  openFile(pathFromHash() || ABOUT);
})();
