// The terminal. Its filesystem is the page itself: every [data-path] element in #page is a file,
// every [data-file] link is a binary, and every program in window.rrDemos lives in ~/bin.
(() => {
  "use strict";

  const root = document.documentElement;
  const term = document.getElementById("term");
  const screen = document.getElementById("screen");
  const out = document.getElementById("out");
  const line = document.getElementById("line");
  const promptEl = document.getElementById("prompt");
  const input = document.getElementById("cmd");
  const titleEl = document.getElementById("term-title");
  const page = document.getElementById("page");
  const demos = window.rrDemos || {};
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const coarsePointer = matchMedia("(pointer: coarse)").matches;
  const GITHUB_USER = "Fusingchart";

  // ------------------------------------------------------------------ filesystem
  const HOME = "/home/rishabh";
  const files = new Map();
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
  page.querySelectorAll("[data-path]").forEach((node) =>
    addFile(node.dataset.path, { kind: "doc", node, date: node.dataset.date, bytes: byteSize(node.textContent.replace(/\s+/g, " ").trim()) }));
  page.querySelectorAll("[data-file]").forEach((link) =>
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

  function children(dir) {
    const entries = [];
    for (const d of dirs) if (d !== dir && parentOf(d) === dir) entries.push({ name: baseName(d), abs: d, isDir: true });
    for (const [abs, entry] of files) if (parentOf(abs) === dir) entries.push({ name: baseName(abs), abs, isDir: false, entry });
    return entries.sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name) : a.isDir ? -1 : 1));
  }

  function treeBytes(dir) {
    let total = 0;
    for (const [abs, entry] of files) if (abs.startsWith(dir + "/")) total += entry.bytes || 0;
    return total;
  }

  // The command a click on a filesystem entry runs.
  function openCommand(item) {
    if (item.isDir) return `cd ${display(item.abs)} && ls`;
    const kind = item.entry.kind;
    if (kind === "exe") return display(item.abs);
    if (kind === "binary") return `open ${display(item.abs)}`;
    return `cat ${display(item.abs)}`;
  }

  // ------------------------------------------------------------------ output
  const scrollToEnd = () => { screen.scrollTop = screen.scrollHeight; };

  function append(node) {
    out.append(node);
    scrollToEnd();
    return node;
  }

  function span(text, cls) {
    const el = document.createElement("span");
    if (cls) el.className = cls;
    el.textContent = text;
    return el;
  }

  function print(text = "", cls) {
    const div = document.createElement("div");
    div.className = cls ? `o ${cls}` : "o";
    div.textContent = text;
    return append(div);
  }

  function printLine(...parts) {
    const div = document.createElement("div");
    div.className = "o";
    div.append(...parts);
    return append(div);
  }

  function cmdButton(command, label = command) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "cmd";
    button.dataset.cmd = command;
    button.textContent = label;
    return button;
  }

  function fileButton(item, label = item.name) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.cmd = openCommand(item);
    const kind = item.isDir ? "dir" : item.entry.kind;
    button.className = `fname f-${kind}`;
    button.textContent = label + (item.isDir ? "/" : kind === "exe" ? "*" : "");
    return button;
  }

  function externalLink(href, text) {
    const a = document.createElement("a");
    a.href = href;
    a.textContent = text;
    a.target = "_blank";
    a.rel = "noopener";
    return a;
  }

  function grid(cls) {
    const div = document.createElement("div");
    div.className = `o ${cls}`;
    return append(div);
  }

  function renderPrompt(target) {
    target.replaceChildren(span("rishabh@rishrao", "p-user"), ":", span(display(cwd), "p-path"), "$ ");
  }

  function updatePrompt() {
    renderPrompt(promptEl);
    titleEl.textContent = `rishabh@rishrao: ${display(cwd)}`;
  }

  function echoCommand(raw, suffix) {
    const div = document.createElement("div");
    div.className = "o echo";
    renderPrompt(div);
    div.append(span(raw, "typed"));
    if (suffix) div.append(span(suffix, "muted"));
    append(div);
  }

  function renderDoc(abs, node) {
    append(Object.assign(document.createElement("div"), { className: "o file-head", textContent: `── ${display(abs)} ` }));
    const doc = node.cloneNode(true);
    doc.removeAttribute("id");
    doc.removeAttribute("data-path");
    doc.querySelectorAll("[id]").forEach((el) => el.removeAttribute("id"));
    doc.className = "tdoc";
    append(doc);
  }

  const humanSize = (bytes) => (bytes == null ? "?" : bytes < 1024 ? String(bytes) : `${(bytes / 1024).toFixed(1)}k`);
  const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  const shortDate = (yyyymm) => (yyyymm ? `${MONTHS[Number(yyyymm.slice(5, 7)) - 1]} ${yyyymm.slice(0, 4)}` : "");

  function measureCols() {
    const probe = span("0".repeat(40), "probe");
    out.append(probe);
    const charWidth = probe.getBoundingClientRect().width / 40 || 8;
    probe.remove();
    return Math.max(20, Math.floor(out.clientWidth / charWidth));
  }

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

  function openUrl(href) {
    window.open(href, "_blank", "noopener");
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
          if (!target || target.hidden) return print(`help: no such command: ${name}`, "err");
          print(`${name} — ${target.desc}`);
          if (target.usage) print(`usage: ${target.usage}`, "muted");
          return;
        }
        print("commands (click any of them):", "muted");
        const list = grid("help");
        for (const [name, cmd] of Object.entries(commands)) {
          if (cmd.hidden || cmd.unlisted) continue;
          list.append(cmdButton(name), span(cmd.desc, "muted"));
        }
        print("");
        print("programs in ~/bin:", "muted");
        const programs = grid("help");
        for (const [name, demo] of Object.entries(demos)) programs.append(cmdButton(name), span(demo.desc, "muted"));
        print("");
        print("also: pwd · echo · date · resume · email · github · source", "muted");
        print("keys: tab completes · ↑ ↓ history · ctrl+c stops a program · ctrl+l clears · cmd1 && cmd2 chains", "muted");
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
        else if (dirs.has(target)) items = children(target);
        else return print(`ls: ${paths[0]}: no such file or directory`, "err");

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
        const table = grid("lsl");
        table.before(print(`total ${items.length}`, "muted"));
        for (const item of items) {
          const perms = item.isDir ? "drwxr-xr-x" : item.entry.kind === "exe" ? "-rwxr-xr-x" : "-rw-r--r--";
          const bytes = item.isDir ? treeBytes(item.abs) : item.entry.bytes;
          const date = item.isDir ? "" : shortDate(item.entry.date);
          table.append(span(perms, "muted"), span("rishabh", "muted"), span(humanSize(bytes), "num"), span(date, "muted"), fileButton(item));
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
        updatePrompt();
      },
    },

    pwd: { desc: "print the current directory", unlisted: true, run() { print(cwd); } },

    cat: {
      desc: "read a file",
      usage: "cat <file> [file…]",
      run(args) {
        if (!args.length) {
          printLine(span("usage: cat <file>   try: ", "muted"), cmdButton("cat about.md"), " ", cmdButton("ls"));
          return false;
        }
        let ok = true;
        for (const arg of args) {
          const abs = resolve(arg);
          const entry = files.get(abs);
          if (!entry) {
            ok = false;
            if (dirs.has(abs)) { printLine(span(`cat: ${arg}: is a directory. `, "err"), cmdButton(`ls ${display(abs)}`)); continue; }
            const guesses = suggestFiles(arg);
            const row = printLine(span(`cat: ${arg}: no such file`, "err"));
            if (guesses.length) {
              row.append(span(" · did you mean ", "muted"));
              guesses.forEach((g, i) => row.append(i ? " " : "", cmdButton(`cat ${display(g)}`, display(g))));
            }
            continue;
          }
          if (entry.kind === "binary") { printLine(span(`cat: ${arg}: binary file (pdf). `, "muted"), cmdButton(`open ${display(abs)}`)); continue; }
          if (entry.kind === "exe") { printLine(span(`${baseName(abs)} is a program. run it: `, "muted"), cmdButton(baseName(abs))); continue; }
          renderDoc(abs, entry.node);
          history.replaceState(null, "", `#${relative(abs)}`);
        }
        return ok;
      },
    },

    open: {
      desc: "open a file or link (resume, github, email, source)",
      usage: "open <file | resume | github | email | source>",
      run(args) {
        const what = (args[0] || "").toLowerCase();
        if (!what) { print(`usage: ${commands.open.usage}`, "muted"); return false; }
        const shortcuts = {
          resume: () => files.get(`${HOME}/resume.pdf`).link.click(),
          github: () => openUrl(`https://github.com/${GITHUB_USER}`),
          email: () => document.getElementById("email-link").click(),
          source: () => document.getElementById("source-link").click(),
        };
        if (shortcuts[what]) { shortcuts[what](); print(`opened ${what}`, "muted"); return; }
        const abs = resolve(what);
        const entry = files.get(abs);
        if (entry?.kind === "binary") { entry.link.click(); print(`opened ${baseName(abs)} in a new tab`, "muted"); return; }
        if (entry?.kind === "doc") { showInPage(entry.node.id); return; }
        if (entry?.kind === "exe") { printLine(span("it's a program. run it: ", "muted"), cmdButton(baseName(abs))); return false; }
        print(`open: ${args[0]}: no such file`, "err");
        return false;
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
          const items = children(dir);
          items.forEach((item, i) => {
            const last = i === items.length - 1;
            printLine(span(prefix + (last ? "└── " : "├── "), "muted"), fileButton(item));
            if (item.isDir) { dirCount++; walk(item.abs, prefix + (last ? "    " : "│   ")); }
            else fileCount++;
          });
        };
        walk(start, "");
        print(`\n${dirCount} directories, ${fileCount} files`, "muted");
      },
    },

    grep: {
      desc: "search everything I’ve written",
      usage: "grep <text> [path]",
      run(args) {
        const [pattern, scopeArg] = args.filter((a) => !a.startsWith("-"));
        if (!pattern) {
          printLine(span("usage: grep <text> [path]   try: ", "muted"), cmdButton("grep pytorch"), " ", cmdButton("grep world"));
          return false;
        }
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
            if (from) from = text.indexOf(" ", from) + 1 || from;      // start on a word
            const snippet = (from ? "…" : "") + text.slice(from, from + 110) + (from + 110 < text.length ? "…" : "");
            const row = printLine(cmdButton(`cat ${display(abs)}`, relative(abs)), span(": ", "muted"));
            let last = 0;
            needle.lastIndex = 0;
            for (const m of snippet.matchAll(needle)) {
              row.append(snippet.slice(last, m.index), Object.assign(document.createElement("mark"), { textContent: m[0] }));
              last = m.index + m[0].length;
            }
            row.append(snippet.slice(last));
          }
        }
        if (!matches) { print(`no matches for "${pattern}"`, "muted"); return false; }
        print(`${matches} ${matches === 1 ? "match" : "matches"} in ${filesHit.size} ${filesHit.size === 1 ? "file" : "files"}`, "muted");
      },
    },

    whoami: { desc: "who is this", run() { renderDoc(`${HOME}/about.md`, files.get(`${HOME}/about.md`).node); } },

    activity: {
      desc: "my latest commits, live from GitHub",
      async run(args, io) {
        const loading = print(`asking github for ${GITHUB_USER}'s latest commits…`, "muted");
        const res = await fetch(`https://api.github.com/search/commits?q=author:${GITHUB_USER}&sort=author-date&order=desc&per_page=15`, {
          signal: io.signal,
          headers: { Accept: "application/vnd.github+json" },
        });
        loading.remove();
        if (res.status === 403 || res.status === 429) {
          printLine(span("github's search limit for this connection is used up (10 a minute). try again shortly, or see ", "muted"), externalLink(`https://github.com/${GITHUB_USER}`, `github.com/${GITHUB_USER}`));
          return false;
        }
        if (!res.ok) throw new Error(`github api returned ${res.status}`);
        const { total_count: total, items } = await res.json();
        if (!items.length) { print("no public commits found.", "muted"); return; }
        print(`${total.toLocaleString()} public commits. latest ${items.length}:`, "muted");
        const table = grid("act");
        for (const item of items) {
          const repo = item.repository.full_name;
          const short = repo.startsWith(`${GITHUB_USER}/`) ? repo.slice(GITHUB_USER.length + 1) : repo;
          table.append(
            span(item.commit.author.date.slice(0, 10), "muted"),
            externalLink(item.repository.html_url, short),
            externalLink(item.html_url, item.commit.message.split("\n")[0]),
          );
        }
        print("live from the github api. private repos (most of the research) don't show up here.", "muted");
      },
    },

    history: {
      desc: "commands you’ve run",
      run() { historyList.forEach((cmd, i) => printLine(span(String(i + 1).padStart(4) + "  ", "muted"), cmdButton(cmd))); },
    },

    clear: { desc: "clear the screen", run() { out.replaceChildren(); } },
    echo: { desc: "print text", unlisted: true, run(args) { print(args.join(" ")); } },
    date: { desc: "print the date", unlisted: true, run() { print(new Date().toString()); } },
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
    resume: { desc: "open my resume (pdf)", unlisted: true, run() { return commands.open.run(["resume"]); } },
    email: { desc: "email me", unlisted: true, run() { return commands.open.run(["email"]); } },
    github: { desc: "open my github", unlisted: true, run() { return commands.open.run(["github"]); } },
    source: { desc: "read this site’s code", unlisted: true, run() { return commands.open.run(["source"]); } },
    page: { desc: "switch to a normal web page", run() { setView("page"); } },

    git: {
      hidden: true,
      run(args, io) {
        if (args[0] === "log") return commands.activity.run([], io);
        printLine(span("git: this is a website, not a repo. the real ones: ", "muted"), externalLink(`https://github.com/${GITHUB_USER}`, `github.com/${GITHUB_USER}`));
      },
    },
    sudo: { hidden: true, run() { print("rishabh is not in the sudoers file. this incident will be reported.", "err"); return false; } },
    rm: { hidden: true, run() { print("rm: permission denied. nice try.", "err"); return false; } },
    vim: { hidden: true, run() { print("no editors here, only cat. (you'd never get out of vim anyway.)", "muted"); } },
  };

  const ALIASES = {
    ll: ["ls", ["-l"]], dir: ["ls", []], la: ["ls", ["-l"]],
    less: ["cat", []], more: ["cat", []], bat: ["cat", []], head: ["cat", []], type: ["cat", []],
    man: ["help", []], exit: ["page", []], logout: ["page", []], gui: ["page", []],
    nano: ["vim", []], vi: ["vim", []], emacs: ["vim", []], nvim: ["vim", []],
    cls: ["clear", []], log: ["activity", []],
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
    const sleep = (ms) => new Promise((resolveSleep, reject) => {
      if (signal.aborted) return reject(stopped());
      const onAbort = () => { clearTimeout(timer); reject(stopped()); };
      const timer = setTimeout(() => { signal.removeEventListener("abort", onAbort); resolveSleep(); }, ms);
      signal.addEventListener("abort", onAbort, { once: true });
    });
    return { args, signal, cols: measureCols(), print, line: printLine, node: append, cmd: cmdButton, sleep, yield: () => sleep(0) };
  }

  async function runOne(raw) {
    const [first, ...args] = tokenize(raw);
    if (!first) return true;
    const name = first.toLowerCase();
    const io = makeIO(args);
    try {
      const demo = demoFor(name);
      if (demo) { await demo.run(io); return true; }
      const [commandName, extraArgs] = ALIASES[name] || [name, []];
      const command = commands[commandName];
      if (command) return (await command.run([...extraArgs, ...args], io)) !== false;

      const abs = resolve(first);
      if (dirs.has(abs)) { cwd = abs; updatePrompt(); return true; }          // zsh-style autocd
      if (files.has(abs)) {
        printLine(span(`zsh: permission denied: ${first} `, "err"), span("· it's a file, read it: ", "muted"), cmdButton(`cat ${display(abs)}`));
        return false;
      }
      const row = printLine(span(`zsh: command not found: ${first}`, "err"));
      const names = [...Object.keys(commands).filter((n) => !commands[n].hidden), ...Object.keys(demos)];
      const close = names.map((n) => [n, editDistance(name, n)]).sort((a, b) => a[1] - b[1])[0];
      if (close && close[1] <= 2) row.append(span(" · did you mean ", "muted"), cmdButton(close[0]), span("?", "muted"));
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

  async function exec(raw, { echo = true } = {}) {
    if (running) return;
    raw = raw.trim();
    if (echo) echoCommand(raw);
    if (!raw) return;
    if (historyList[historyList.length - 1] !== raw) historyList.push(raw);
    historyIndex = -1;
    line.hidden = true;
    for (const part of raw.split("&&")) {
      if (!(await runOne(part.trim()))) break;
    }
    line.hidden = false;
    scrollToEnd();
    if (!coarsePointer && root.dataset.view === "term") input.focus({ preventScroll: true });
  }

  // ------------------------------------------------------------------ completion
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
      candidates = children(dir).filter((c) => c.name.startsWith(base)).map((c) => dirPart + c.name + (c.isDir ? "/" : ""));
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

  // ------------------------------------------------------------------ input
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
      historyIndex += e.key === "ArrowUp" ? -1 : 1;
      historyIndex = Math.max(0, historyIndex);
      if (historyIndex >= historyList.length) { historyIndex = -1; input.value = draft; }
      else input.value = historyList[historyIndex];
      const end = input.value.length;
      input.setSelectionRange(end, end);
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

  // While a program runs the prompt is hidden, so ctrl+c / esc are caught at the document.
  document.addEventListener("keydown", (e) => {
    if (!running) return;
    if ((e.ctrlKey && e.key.toLowerCase() === "c") || e.key === "Escape") {
      e.preventDefault();
      running.abort();
    }
  });

  document.addEventListener("click", (e) => {
    const view = e.target.closest("[data-switch-view]");
    if (view) { e.preventDefault(); setView(view.dataset.switchView); return; }
    const command = e.target.closest("[data-cmd]");
    // In the page view, links with data-cmd are plain anchors; only buttons hand off to the terminal.
    if (command && (term.contains(command) || command.tagName === "BUTTON")) {
      e.preventDefault();
      if (term.contains(command)) exec(command.dataset.cmd);
      else setView("term", command.dataset.cmd);
      return;
    }
    if (term.contains(e.target) && !e.target.closest("a, button") && !String(getSelection()) && !line.hidden) {
      input.focus({ preventScroll: true });
    }
  });

  // ------------------------------------------------------------------ views
  let booted = false;

  // `command` runs once the terminal is showing (after the boot sequence on first open).
  function setView(view, command) {
    root.dataset.view = view;
    try { localStorage.setItem("view", view); } catch { /* private mode */ }
    if (view === "page") {
      if (location.hash !== "#page" && !page.querySelector(`[id="${CSS.escape(location.hash.slice(1))}"]`)) history.replaceState(null, "", "#page");
      return;
    }
    history.replaceState(null, "", location.pathname + location.search);
    if (!booted) boot({ command });
    else if (command) exec(command);
    else if (!coarsePointer && !line.hidden) input.focus({ preventScroll: true });
  }

  function showInPage(id) {
    setView("page");
    history.replaceState(null, "", `#${id}`);
    document.getElementById(id).scrollIntoView();
  }

  function docForHash(hash) {
    const path = decodeURIComponent(hash.slice(1)).replace(/^~\//, "");
    if (!path.includes("/") && !path.endsWith(".md")) return null;
    const abs = resolve(`~/${path}`);
    return files.get(abs)?.kind === "doc" ? abs : null;
  }

  function route() {
    const doc = docForHash(location.hash);
    if (doc) {
      if (root.dataset.view !== "term") root.dataset.view = "term";
      if (!booted) boot({ deepLink: doc });
      else exec(`cat ${display(doc)}`);
      return;
    }
    if (location.hash === "#page" || (location.hash.length > 1 && document.getElementById(location.hash.slice(1)))) {
      root.dataset.view = "page";
      try { localStorage.setItem("view", "page"); } catch { /* private mode */ }
    }
  }
  window.addEventListener("hashchange", route);

  async function typeCommand(command, skip) {
    for (const ch of command) {
      if (skip.now) break;
      input.value += ch;
      await new Promise((r) => setTimeout(r, 70));
    }
    input.value = "";
    await exec(command);
  }

  async function boot({ deepLink, command } = {}) {
    booted = true;
    updatePrompt();
    const banner = document.createElement("div");
    banner.className = "banner";
    const when = new Date().toString().slice(0, 21).toLowerCase();
    banner.append(
      Object.assign(document.createElement("p"), { className: "banner__name", textContent: "Rishabh Rao" }),
      Object.assign(document.createElement("p"), { className: "muted", textContent: `last login: ${when} on ttys001 · rishrao.com` }),
    );
    append(banner);

    const skip = { now: reducedMotion || Boolean(deepLink || command) };
    const skipNow = () => { skip.now = true; };
    document.addEventListener("keydown", skipNow, { once: true });
    document.addEventListener("pointerdown", skipNow, { once: true });
    if (!skip.now) await new Promise((r) => setTimeout(r, 350));
    await typeCommand("whoami", skip);
    document.removeEventListener("keydown", skipNow);
    document.removeEventListener("pointerdown", skipNow);

    const tips = printLine(span("try ", "muted"));
    ["ls", "tree", "wildfire", "graceful 16", "grep pytorch", "activity"].forEach((c) => tips.append(cmdButton(c), " "));
    tips.append(span("· or ", "muted"), cmdButton("help"), span(" · prefer a normal page? ", "muted"));
    const pageButton = cmdButton("page view");
    delete pageButton.dataset.cmd;
    pageButton.dataset.switchView = "page";
    tips.append(pageButton);

    if (deepLink) await exec(`cat ${display(deepLink)}`);
    if (command) await exec(command);
    else if (!deepLink) screen.scrollTop = 0;   // on short screens, open on the name, not the prompt
    if (!coarsePointer) input.focus({ preventScroll: true });
  }

  // The inline script in <head> already chose the view; a doc deep link wins.
  const deepLink = docForHash(location.hash);
  if (deepLink) root.dataset.view = "term";
  if (root.dataset.view === "term") boot({ deepLink });
})();
