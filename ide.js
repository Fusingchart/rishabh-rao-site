// The workbench: a VS Code-style editor around the site's content.
// Files are the <article data-path> elements in #content (also the no-JS version of the site),
// every [data-file] link is a binary, and every program in window.rrDemos is ~/bin/<name>.js.
(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const app = $("app"), content = $("content"), main = $("main");
  const tree = $("tree"), outline = $("outline"), sidebar = $("sidebar"), scrim = $("scrim");
  const tabsEl = $("tabs"), actionsEl = $("editor-actions"), crumbs = $("crumbs"), editor = $("editor"), docEl = $("doc");
  const panel = $("panel"), screen = $("screen"), out = $("out"), line = $("line"), promptEl = $("prompt"), input = $("cmd");
  const palette = $("palette"), paletteInput = $("palette-input"), paletteList = $("palette-list");
  const searchInput = $("search-input"), searchSummary = $("search-summary"), searchResults = $("search-results");
  const demos = window.rrDemos || {};
  const coarsePointer = matchMedia("(pointer: coarse)").matches;
  const narrow = matchMedia("(max-width: 820px)");
  const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
  const MOD = isMac ? "⌘" : "Ctrl+";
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
    addFile(`bin/${name}.js`, { kind: "exe", name, demo, date: demo.date, bytes: byteSize(demo.run.toString()) });
  }
  const programPath = (name) => `${HOME}/bin/${name}.js`;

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

  // The explorer keeps a portfolio's order rather than VS Code's alphabetical one.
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

  // ------------------------------------------------------------------ DOM helpers
  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }
  const span = (text, cls) => el("span", cls, text);

  function icon(name, cls) {
    const i = el("i", `codicon codicon-${name}${cls ? " " + cls : ""}`);
    i.setAttribute("aria-hidden", "true");
    return i;
  }

  function link(href, text, external = /^https?:/.test(href)) {
    const a = el("a", null, text);
    a.href = href;
    if (external) { a.target = "_blank"; a.rel = "noopener"; }
    return a;
  }

  function button(cls, ...children) {
    const b = el("button", cls);
    b.type = "button";
    b.append(...children);
    return b;
  }

  // Seti-style file icons, the way VS Code draws them by default.
  function fileIcon(abs) {
    const kind = files.get(abs)?.kind;
    if (kind === "exe") return span("JS", "fi fi--js");
    if (kind === "binary") return icon("file-pdf", "fi fi--pdf");
    return icon("markdown", "fi fi--md");
  }

  const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  // ------------------------------------------------------------------ editor state
  const tabs = [];
  let active = null;
  const sourceTabs = new Set();      // markdown files showing source instead of the preview
  let pendingHighlight = null;       // set by search before navigating
  const isPreview = (abs) => files.get(abs)?.kind === "doc" && !sourceTabs.has(abs);

  function languageOf(abs) {
    const kind = files.get(abs)?.kind;
    if (kind === "exe") return "JavaScript";
    return isPreview(abs) ? "Markdown Preview" : "Markdown";
  }

  // ------------------------------------------------------------------ explorer
  const collapsed = new Set();

  function renderTree() {
    const build = (dir, depth) => entriesIn(dir).map((item) => {
      const li = el("li");
      if (item.isDir) {
        const open = !collapsed.has(item.abs);
        const row = button("tree-row tree-row--dir", icon(open ? "chevron-down" : "chevron-right", "twistie"), span(item.name, "tree-row__name"));
        row.style.setProperty("--depth", depth);
        row.setAttribute("aria-expanded", String(open));
        row.addEventListener("click", () => {
          if (open) collapsed.add(item.abs); else collapsed.delete(item.abs);
          renderTree();
        });
        li.append(row);
        if (open) {
          const group = el("ul", "tree-group");
          group.style.setProperty("--depth", depth);
          group.append(...build(item.abs, depth + 1));
          li.append(group);
        }
      } else {
        const binary = item.entry.kind === "binary";
        const row = link(binary ? item.entry.href : `#${relative(item.abs)}`, null, binary);
        row.className = "tree-row";
        row.style.setProperty("--depth", depth);
        row.append(span("", "twistie"), fileIcon(item.abs), span(item.name, "tree-row__name"));
        if (item.abs === active) row.setAttribute("aria-current", "page");
        li.append(row);
      }
      return li;
    });
    tree.replaceChildren(...build(HOME, 0));
  }

  function renderOutline() {
    outline.replaceChildren();
    if (!active) { outline.append(el("li", "sb-empty", "No editor is open.")); return; }
    const entry = files.get(active);
    if (entry.kind === "exe") {
      const fn = /function\s+([\w$]+)/.exec(entry.demo.source.toString())?.[1];
      const row = button("outline-row outline-row--code", icon("symbol-method", "sym sym--method"), span(fn || entry.name));
      row.style.setProperty("--depth", 0);
      row.addEventListener("click", () => docEl.querySelector(".code-row--lens")?.scrollIntoView({ block: "start" }));
      const li = el("li");
      li.append(row);
      outline.append(li);
      return;
    }
    entry.node.querySelectorAll("h3, h4").forEach((heading, index) => {
      const row = button("outline-row", icon("symbol-string", "sym"), span(heading.textContent.trim()));
      row.style.setProperty("--depth", heading.tagName === "H3" ? 0 : 1);
      row.addEventListener("click", () => {
        if (!isPreview(active)) setMode("preview");
        docEl.querySelectorAll("h3, h4")[index]?.scrollIntoView({ block: "start" });
      });
      const li = el("li");
      li.append(row);
      outline.append(li);
    });
  }

  // Section headers (RISHABH-RAO, OUTLINE) fold their list.
  document.querySelectorAll(".section-head").forEach((head) => {
    head.addEventListener("click", () => {
      const open = head.getAttribute("aria-expanded") !== "true";
      head.setAttribute("aria-expanded", String(open));
      head.querySelector(".codicon").className = `codicon codicon-chevron-${open ? "down" : "right"}`;
      $(head.getAttribute("aria-controls")).hidden = !open;
    });
  });

  // ------------------------------------------------------------------ editor views
  function previewView(node) {
    const doc = node.cloneNode(true);
    doc.removeAttribute("id");
    doc.querySelectorAll("[id]").forEach((n) => n.removeAttribute("id"));
    const stack = doc.querySelector(".stack");
    if (stack) {
      const items = stack.textContent.split("·").map((s) => s.trim()).filter(Boolean);
      stack.replaceChildren(...items.map((t) => span(t, "chip")));
    }
    const wrap = el("div", "preview");
    wrap.append(doc, pagerFor(active));
    return wrap;
  }

  function pagerFor(abs) {
    const nav = el("nav", "pager");
    nav.setAttribute("aria-label", "Next and previous file");
    const index = readingOrder.indexOf(abs);
    const item = (target, label, cls) => {
      const a = link(`#${relative(target)}`, null);
      a.className = cls;
      a.append(span(label, "pager__label"), span(relative(target), "pager__path"));
      return a;
    };
    if (index > 0) nav.append(item(readingOrder[index - 1], "← previous", "pager__prev"));
    if (index < readingOrder.length - 1) nav.append(item(readingOrder[index + 1], "next →", "pager__next"));
    return nav;
  }

  // The markdown a preview was rendered from.
  function inlineMarkdown(node) {
    let text = "";
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) { text += child.textContent; continue; }
      if (child.nodeType !== Node.ELEMENT_NODE || child.tagName === "BUTTON") continue;
      const inner = inlineMarkdown(child);
      if (child.tagName === "B" || child.tagName === "STRONG") text += `**${inner}**`;
      else if (child.tagName === "EM") text += `*${inner}*`;
      else if (child.tagName === "I") text += `_${inner}_`;
      else if (child.tagName === "A") {
        const href = child.getAttribute("href");
        text += `[${inner.trim()}](${href.startsWith("#") ? href.slice(1) : href})`;
      } else text += inner;
    }
    return text;
  }

  function markdownOf(article) {
    const lines = [];
    const gap = () => { if (lines.length && lines[lines.length - 1] !== "") lines.push(""); };
    const flat = (node) => inlineMarkdown(node).replace(/\s+/g, " ").trim();
    for (const child of article.children) {
      const tag = child.tagName, cls = child.classList;
      if (cls.contains("tip")) continue;
      if (tag === "H3") lines.push(`# ${flat(child)}`);
      else if (tag === "H4") { gap(); lines.push(`## ${flat(child)}`); }
      else if (tag === "UL" || tag === "OL") [...child.children].forEach((li, i) => lines.push(`${tag === "OL" ? `${i + 1}.` : "-"} ${flat(li)}`));
      else if (tag === "DL") child.querySelectorAll("dt").forEach((dt) => lines.push(`- **${dt.textContent.trim()}**: ${dt.nextElementSibling.textContent.trim()}`));
      else if (cls.contains("stack")) lines.push(child.textContent.split("·").map((s) => "`" + s.trim() + "`").join(" "));
      else if (cls.contains("meta")) lines.push(`*${flat(child)}*`);
      else if (cls.contains("award")) lines.push(`> **${flat(child)}**`);
      else if (flat(child)) lines.push(flat(child));
      else continue;
      gap();
    }
    while (lines[lines.length - 1] === "") lines.pop();
    return lines;
  }

  function highlightMarkdown(lineText) {
    const frag = document.createDocumentFragment();
    if (/^#{1,6} /.test(lineText)) { frag.append(span(lineText, "md-heading")); return frag; }
    let rest = lineText;
    const lead = /^([-*>]|\d+\.)\s/.exec(lineText);
    if (lead) { frag.append(span(lead[1], "md-marker"), " "); rest = lineText.slice(lead[0].length); }
    let last = 0;
    for (const m of rest.matchAll(/(\*\*[^*]+\*\*)|(\*[^*]+\*|_[^_]+_)|(`[^`]+`)|\[([^\]]+)\]\(([^)]+)\)/g)) {
      frag.append(rest.slice(last, m.index));
      if (m[1]) frag.append(span(m[1], "md-bold"));
      else if (m[2]) frag.append(span(m[2], "md-italic"));
      else if (m[3]) frag.append(span(m[3], "md-code"));
      else frag.append(span("[", "md-punct"), span(m[4], "md-link"), span("](", "md-punct"), span(m[5], "md-url"), span(")", "md-punct"));
      last = m.index + m[0].length;
    }
    frag.append(rest.slice(last));
    return frag;
  }

  // Dark Modern colours declarations and control flow differently.
  const KEYWORDS = new Set("const let var function new async typeof true false null undefined".split(" "));
  const CONTROL = new Set("return if else for while of in await break continue".split(" "));
  const JS_TOKEN = /(\/\/.*)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|(\b0x[\da-fA-F]+\b|\b\d[\d_]*(?:\.\d+)?\b)|([A-Za-z_$][\w$]*)/g;

  function highlightJs(lineText) {
    const frag = document.createDocumentFragment();
    let last = 0;
    for (const m of lineText.matchAll(JS_TOKEN)) {
      if (m.index > last) frag.append(lineText.slice(last, m.index));
      const end = m.index + m[0].length;
      let cls = null;
      if (m[1]) cls = "tk-comment";
      else if (m[2]) cls = "tk-string";
      else if (m[3]) cls = "tk-number";
      else if (CONTROL.has(m[4])) cls = "tk-control";
      else if (KEYWORDS.has(m[4])) cls = "tk-keyword";
      else if (/^\s*\(/.test(lineText.slice(end, end + 3))) cls = "tk-fn";
      else if (/^[A-Z]/.test(m[4])) cls = "tk-type";
      else cls = "tk-var";
      frag.append(span(m[0], cls));
      last = end;
    }
    frag.append(lineText.slice(last));
    return frag;
  }

  // Function.toString keeps the file's indentation on every line but the first.
  function dedent(source) {
    const lines = source.split("\n");
    const indents = lines.slice(1).filter((l) => l.trim()).map((l) => /^ */.exec(l)[0].length);
    const cut = indents.length ? Math.min(...indents) : 0;
    return [lines[0], ...lines.slice(1).map((l) => l.slice(Math.min(cut, /^ */.exec(l)[0].length)))];
  }

  function wrapComment(text, width) {
    const lines = [];
    let current = "//";
    for (const word of text.split(/\s+/)) {
      if (current.length + word.length + 1 > width) { lines.push(current); current = "//"; }
      current += " " + word;
    }
    lines.push(current);
    return lines;
  }

  function codeView(lines, highlighter, cls, lens) {
    const view = el("div", `code-view ${cls}`);
    lines.forEach((text, i) => {
      if (lens && lens.before === i) {
        const row = el("div", "code-row code-row--lens");
        row.append(span("", "code-num"), lens.node);
        view.append(row);
      }
      const row = el("div", "code-row");
      const code = span(null, "code-text");
      code.append(highlighter(text));
      row.append(span(String(i + 1), "code-num"), code);
      view.append(row);
    });
    return view;
  }

  // A program opens as its source: a header comment, a CodeLens to run it, then the code.
  function programView(abs) {
    const { demo, name } = files.get(abs);
    const header = [...wrapComment(`${name}.js: ${demo.about}`, 92), `// usage: ${demo.usage}`, ""];
    const source = dedent(demo.source.toString());
    const lens = el("span", "codelens");
    const run = button("codelens__item", `▶ Run ${name}`);
    run.dataset.run = name;
    const example = button("codelens__item", `Run "${demo.example}"`);
    example.dataset.run = demo.example;
    const writeup = link(`#${demo.related}`, `Open ${demo.related}`);
    writeup.className = "codelens__item";
    const full = link(SOURCE_URL, "Full source ↗");
    full.className = "codelens__item";
    lens.append(run, span(" | ", "codelens__sep"), example, span(" | ", "codelens__sep"), writeup, span(" | ", "codelens__sep"), full);
    return codeView([...header, ...source], highlightJs, "code-view--js", { before: header.length, node: lens });
  }

  function watermark() {
    const wrap = el("div", "watermark");
    wrap.append(el("p", "watermark__name", "rishabh rao"));
    const list = el("dl", "watermark__keys");
    const row = (label, keys, action) => {
      const dt = el("dt");
      const b = button("watermark__action", label);
      b.addEventListener("click", action);
      dt.append(b);
      const dd = el("dd");
      keys.forEach((k) => dd.append(el("kbd", null, k)));
      list.append(dt, dd);
    };
    row("Show All Commands", isMac ? ["⇧", "⌘", "P"] : ["Ctrl", "Shift", "P"], () => openPalette(">"));
    row("Go to File", isMac ? ["⌘", "P"] : ["Ctrl", "P"], () => openPalette(""));
    row("Toggle Terminal", ["⌃", "`"], () => setPanelVisible(!panelVisible()));
    row("Open about.md", [], () => navigate(ABOUT));
    wrap.append(list);
    return wrap;
  }

  function renderEditor() {
    editor.className = "editor";
    if (!active) {
      editor.classList.add("is-empty");
      docEl.replaceChildren(watermark());
      return;
    }
    const entry = files.get(active);
    if (entry.kind === "exe") { editor.classList.add("is-code"); docEl.replaceChildren(programView(active)); }
    else if (!isPreview(active)) { editor.classList.add("is-code"); docEl.replaceChildren(codeView(markdownOf(entry.node), highlightMarkdown, "code-view--md")); }
    else docEl.replaceChildren(previewView(entry.node));
    editor.scrollTop = 0;
    if (pendingHighlight) { revealMatch(pendingHighlight); pendingHighlight = null; }
  }

  // Scroll to the first place a search term appears, and mark it.
  function revealMatch(term) {
    const needle = new RegExp(escapeRegExp(term), "gi");
    const blocks = docEl.querySelectorAll(".preview h3, .preview h4, .preview p, .preview li, .preview dd, .code-row");
    // `search` ignores lastIndex, so `matchAll` below always starts from 0.
    const block = [...blocks].find((b) => b.textContent.search(needle) !== -1);
    if (!block) return;
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    const textNodes = [];
    while (walker.nextNode()) textNodes.push(walker.currentNode);
    for (const node of textNodes) {
      const text = node.textContent;
      if (text.search(needle) === -1) continue;
      const frag = document.createDocumentFragment();
      let last = 0;
      for (const m of text.matchAll(needle)) {
        frag.append(text.slice(last, m.index), el("mark", "find-match", m[0]));
        last = m.index + m[0].length;
      }
      frag.append(text.slice(last));
      node.replaceWith(frag);
    }
    block.scrollIntoView({ block: "center" });
  }

  function renderTabs() {
    tabsEl.replaceChildren(...tabs.map((abs) => {
      const tab = el("div", abs === active ? "tab is-active" : "tab");
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-selected", String(abs === active));
      const label = link(`#${relative(abs)}`, null);
      label.className = "tab__label";
      const previewing = isPreview(abs);
      label.append(previewing ? icon("open-preview", "fi fi--preview") : fileIcon(abs), span(previewing ? `Preview ${baseName(abs)}` : baseName(abs), "tab__name"));
      const close = button("tab__close", icon("close"));
      close.title = `Close ${baseName(abs)}`;
      close.setAttribute("aria-label", `Close ${baseName(abs)}`);
      close.addEventListener("click", (e) => { e.preventDefault(); closeTab(abs); });
      tab.addEventListener("auxclick", (e) => { if (e.button === 1) { e.preventDefault(); closeTab(abs); } });
      tab.append(label, close);
      return tab;
    }));
    tabsEl.querySelector(".is-active")?.scrollIntoView({ inline: "nearest", block: "nearest" });
  }

  function renderActions() {
    actionsEl.replaceChildren();
    if (!active || files.get(active).kind !== "doc") return;
    const toSource = isPreview(active);
    const toggle = button("editor-action", icon(toSource ? "go-to-file" : "open-preview"));
    toggle.title = toSource ? "Show Markdown Source" : "Open Preview";
    toggle.setAttribute("aria-label", toggle.title);
    toggle.addEventListener("click", () => setMode(toSource ? "source" : "preview"));
    actionsEl.append(toggle);
  }

  function renderCrumbs() {
    crumbs.replaceChildren();
    if (!active) return;
    crumbs.append(span("rishabh-rao", "crumb"));
    const parts = relative(active).split("/");
    parts.forEach((part, i) => {
      crumbs.append(icon("chevron-right", "crumb__sep"));
      const crumb = span(null, "crumb");
      if (i === parts.length - 1) crumb.append(fileIcon(active));
      crumb.append(part);
      crumbs.append(crumb);
    });
  }

  function renderAll() {
    renderTabs();
    renderActions();
    renderCrumbs();
    renderEditor();
    renderTree();
    renderOutline();
    $("status-lang").textContent = active ? languageOf(active) : "";
    document.title = !active || active === ABOUT ? "rishabh rao" : `${baseName(active)} — rishabh rao`;
  }

  function setMode(next) {
    if (!active || files.get(active).kind !== "doc") return;
    if (next === "source") sourceTabs.add(active); else sourceTabs.delete(active);
    renderAll();
  }

  function openFile(abs) {
    if (!tabs.includes(abs)) {
      tabs.splice(active ? tabs.indexOf(active) + 1 : tabs.length, 0, abs);
      if (tabs.length > 10) tabs.splice(tabs.findIndex((t) => t !== abs), 1);
    }
    active = abs;
    renderAll();
    if (narrow.matches) setDrawer(false);
    if (!running) restorePanelHeight();
  }

  function closeTab(abs) {
    const index = tabs.indexOf(abs);
    tabs.splice(index, 1);
    sourceTabs.delete(abs);
    if (abs !== active) { renderTabs(); return; }
    const next = tabs[Math.min(index, tabs.length - 1)];
    if (next) { navigate(next); return; }
    active = null;
    history.replaceState(null, "", location.pathname + location.search);
    renderAll();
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

  // ------------------------------------------------------------------ side bar views
  const activityButtons = document.querySelectorAll(".activitybar [data-view]");
  let view = "explorer";

  function setDrawer(open) {
    document.body.classList.toggle("drawer-open", open);
    $("drawer-toggle").setAttribute("aria-expanded", String(open));
    scrim.hidden = !open;
  }

  function sidebarVisible() {
    return narrow.matches ? document.body.classList.contains("drawer-open") : !app.classList.contains("sidebar-hidden");
  }

  function setSidebarVisible(visible) {
    if (narrow.matches) setDrawer(visible);
    else app.classList.toggle("sidebar-hidden", !visible);
  }

  // Like VS Code: clicking the active view's icon hides the side bar.
  function showView(name, { toggle = false } = {}) {
    if (toggle && name === view && sidebarVisible()) { setSidebarVisible(false); return; }
    view = name;
    activityButtons.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.view === name)));
    document.querySelectorAll(".pane").forEach((pane) => { pane.hidden = pane.dataset.pane !== name; });
    setSidebarVisible(true);
    if (name === "search") searchInput.focus();
    if (name === "scm") loadCommits();
  }

  activityButtons.forEach((b) => b.addEventListener("click", () => showView(b.dataset.view, { toggle: true })));
  $("drawer-toggle").addEventListener("click", () => setDrawer(!document.body.classList.contains("drawer-open")));
  scrim.addEventListener("click", () => setDrawer(false));

  // Search
  let searchTimer = 0;
  searchInput.addEventListener("input", () => { clearTimeout(searchTimer); searchTimer = setTimeout(runSearch, 120); });

  function runSearch() {
    const term = searchInput.value.trim();
    searchResults.replaceChildren();
    searchSummary.textContent = "";
    if (!term) return;
    const needle = new RegExp(escapeRegExp(term), "gi");
    let total = 0, fileCount = 0;
    for (const [abs, entry] of files) {
      if (entry.kind !== "doc") continue;
      const hits = [];
      for (const block of entry.node.querySelectorAll("h3, h4, p, li, dt, dd")) {
        const text = block.textContent.replace(/\s+/g, " ").trim();
        const index = text.search(needle);
        if (index !== -1) hits.push({ text, index });
      }
      if (!hits.length) continue;
      fileCount++;
      total += hits.length;
      const group = el("div", "search-file");
      const dir = relative(parentOf(abs));
      group.append(el("div", "search-file__head"));
      group.firstChild.append(icon("chevron-down", "twistie"), fileIcon(abs), span(baseName(abs), "search-file__name"), span(dir === HOME ? "" : dir, "search-file__dir"), span(String(hits.length), "badge"));
      for (const hit of hits) {
        let from = Math.max(0, hit.index - 24);
        if (from) from = hit.text.indexOf(" ", from) + 1 || from;
        const snippet = (from ? "…" : "") + hit.text.slice(from, from + 90);
        const row = button("search-hit");
        let last = 0;
        for (const m of snippet.matchAll(needle)) {
          row.append(snippet.slice(last, m.index), el("mark", null, m[0]));
          last = m.index + m[0].length;
        }
        row.append(snippet.slice(last));
        row.addEventListener("click", () => {
          pendingHighlight = term;
          sourceTabs.delete(abs);
          if (active === abs) { renderAll(); return; }
          navigate(abs);
        });
        group.append(row);
      }
      searchResults.append(group);
    }
    searchSummary.textContent = total ? `${total} result${total === 1 ? "" : "s"} in ${fileCount} file${fileCount === 1 ? "" : "s"}` : "No results found.";
  }

  // Run and Debug
  function renderRunView() {
    const list = $("run-list");
    list.append(el("p", "pane__note", "Two programs that run in your browser. Output goes to the terminal."));
    for (const [name, demo] of Object.entries(demos)) {
      const card = el("div", "run-card");
      const title = link(`#bin/${name}.js`, null);
      title.className = "run-card__title";
      title.append(span("JS", "fi fi--js"), span(`${name}.js`));
      const run = button("btn btn--primary", icon("play"), `Run ${name}`);
      run.dataset.run = name;
      const example = button("btn btn--secondary", demo.example);
      example.dataset.run = demo.example;
      const actions = el("div", "run-card__actions");
      actions.append(run, example);
      card.append(title, el("p", "run-card__desc", demo.desc), el("code", "run-card__usage", demo.usage), actions);
      list.append(card);
    }
  }

  // Source Control: latest public commits from GitHub, cached so view switches don't use up the
  // search API's 10-per-minute limit.
  let commits = null, commitsAt = 0;

  async function fetchCommits(signal) {
    if (commits && Date.now() - commitsAt < 120_000) return commits;
    const res = await fetch(`https://api.github.com/search/commits?q=author:${GITHUB_USER}&sort=author-date&order=desc&per_page=15`, {
      signal,
      headers: { Accept: "application/vnd.github+json" },
    });
    if (res.status === 403 || res.status === 429) throw Object.assign(new Error("rate limited"), { rateLimited: true });
    if (!res.ok) throw new Error(`github api returned ${res.status}`);
    commits = await res.json();
    commitsAt = Date.now();
    return commits;
  }

  async function loadCommits(force = false) {
    const scm = $("scm");
    if (force) commitsAt = 0;
    if (!commits || force) scm.replaceChildren(el("p", "pane__note", "Loading commits from GitHub…"));
    try {
      const { total_count: total, items } = await fetchCommits();
      const head = el("p", "pane__note");
      head.append(`${total.toLocaleString()} public commits by `, link(`https://github.com/${GITHUB_USER}`, GITHUB_USER), ". The latest:");
      const list = el("ul", "commits");
      for (const item of items) {
        const repo = item.repository.full_name;
        const row = link(item.html_url, null);
        row.className = "commit";
        row.append(
          icon("git-commit", "commit__icon"),
          span(item.commit.message.split("\n")[0], "commit__message"),
          span(`${repo.startsWith(`${GITHUB_USER}/`) ? repo.slice(GITHUB_USER.length + 1) : repo} · ${item.commit.author.date.slice(0, 10)}`, "commit__meta"),
        );
        const li = el("li");
        li.append(row);
        list.append(li);
      }
      scm.replaceChildren(head, list, el("p", "pane__note", "Private repos, which hold most of the research, don't show here."));
    } catch (error) {
      const message = el("p", "pane__note");
      message.append(error.rateLimited ? "GitHub's search limit for this connection is used up (10 a minute). Try again shortly, or see " : "Couldn't reach GitHub. See ", link(`https://github.com/${GITHUB_USER}`, `github.com/${GITHUB_USER}`), ".");
      scm.replaceChildren(message);
    }
  }
  $("scm-refresh").addEventListener("click", () => loadCommits(true));

  // ------------------------------------------------------------------ panel
  const panelVisible = () => !main.classList.contains("panel-hidden");

  function setPanelVisible(visible) {
    main.classList.toggle("panel-hidden", !visible);
    if (visible) scrollToEnd();
  }

  function setPanelTab(name) {
    document.querySelectorAll("[data-panel-tab]").forEach((t) => t.setAttribute("aria-selected", String(t.dataset.panelTab === name)));
    document.querySelectorAll("[data-panel-body]").forEach((b) => { b.hidden = b.dataset.panelBody !== name; });
    $("panel-clear").hidden = name !== "terminal";
    document.querySelector(".panel__shell").hidden = name !== "terminal";
  }

  function showTerminal() {
    setPanelVisible(true);
    setPanelTab("terminal");
  }

  document.querySelectorAll("[data-panel-tab]").forEach((t) => t.addEventListener("click", () => setPanelTab(t.dataset.panelTab)));
  $("panel-clear").addEventListener("click", () => out.replaceChildren());
  $("panel-close").addEventListener("click", () => setPanelVisible(false));
  $("panel-max").addEventListener("click", () => {
    const maximized = main.classList.toggle("panel-max");
    $("panel-max").firstElementChild.className = `codicon codicon-chevron-${maximized ? "down" : "up"}`;
    $("panel-max").title = maximized ? "Restore Panel Size" : "Maximize Panel Size";
  });
  $("status-problems").addEventListener("click", () => {
    if (panelVisible() && document.querySelector('[data-panel-tab="problems"]').getAttribute("aria-selected") === "true") setPanelVisible(false);
    else { setPanelVisible(true); setPanelTab("problems"); }
  });

  // Programs draw into the panel, so give them room before they measure it. The next file you
  // open puts the panel back the way it was, so reading space comes back.
  let heightBeforeProgram = null;
  function makeRoomForProgram() {
    showTerminal();
    main.classList.remove("panel-max");
    const want = Math.round(main.clientHeight * (narrow.matches ? 0.65 : 0.55));
    if (panel.offsetHeight >= want) return;
    if (heightBeforeProgram === null) heightBeforeProgram = panel.style.height;
    panel.style.height = `${want}px`;
  }
  function restorePanelHeight() {
    if (heightBeforeProgram === null) return;
    panel.style.height = heightBeforeProgram;
    heightBeforeProgram = null;
  }

  $("panel-resize").addEventListener("pointerdown", (e) => {
    e.preventDefault();
    const handle = e.currentTarget;
    const startY = e.clientY, startHeight = panel.offsetHeight;
    heightBeforeProgram = null;      // the user chose a size; keep it
    main.classList.remove("panel-max");
    handle.setPointerCapture(e.pointerId);
    const move = (ev) => {
      panel.style.height = `${Math.min(main.clientHeight - 80, Math.max(90, startHeight + startY - ev.clientY))}px`;
    };
    const stop = () => { handle.removeEventListener("pointermove", move); handle.removeEventListener("pointerup", stop); };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", stop);
  });

  // ------------------------------------------------------------------ command palette
  let paletteItems = [], paletteIndex = 0;

  const COMMANDS = [
    ["View: Toggle Terminal", "⌃`", () => { setPanelVisible(!panelVisible()); setPanelTab("terminal"); }],
    ["View: Show Explorer", isMac ? "⇧⌘E" : "Ctrl+Shift+E", () => showView("explorer")],
    ["View: Show Search", isMac ? "⇧⌘F" : "Ctrl+Shift+F", () => showView("search")],
    ["View: Show Run and Debug", isMac ? "⇧⌘D" : "Ctrl+Shift+D", () => showView("run")],
    ["View: Show Source Control", isMac ? "⇧⌘G" : "Ctrl+Shift+G", () => showView("scm")],
    ["View: Close All Editors", "", () => { tabs.length = 0; sourceTabs.clear(); active = null; history.replaceState(null, "", location.pathname + location.search); renderAll(); }],
    ["Markdown: Toggle Preview", "", () => setMode(isPreview(active) ? "source" : "preview")],
    ...Object.entries(demos).map(([name, demo]) => [`Run: ${demo.example}`, "", () => runInTerminal(demo.example)]),
    ["Terminal: Clear", "⌃L", () => out.replaceChildren()],
    ["Open: Resume (PDF)", "", () => files.get(`${HOME}/resume.pdf`).link.click()],
    ["Open: GitHub Profile", "", () => window.open(`https://github.com/${GITHUB_USER}`, "_blank", "noopener")],
    ["Open: Email", "", () => $("email-link").click()],
    ["Open: This Site's Source", "", () => $("source-link").click()],
  ];

  function fuzzyScore(query, text) {
    if (!query) return 0;
    const haystack = text.toLowerCase();
    let from = 0, score = 0, previous = -2;
    for (const ch of query.toLowerCase()) {
      if (ch === " ") continue;
      const i = haystack.indexOf(ch, from);
      if (i < 0) return -1;
      score += i === previous + 1 ? 3 : 1;
      if (i === 0 || "/-. :".includes(haystack[i - 1])) score += 2;
      previous = i;
      from = i + 1;
    }
    return score;
  }

  function updatePalette() {
    const value = paletteInput.value;
    let items;
    if (value.startsWith(">")) {
      const query = value.slice(1).trim();
      items = COMMANDS.map(([label, keys, run]) => ({ label, keys, run, score: fuzzyScore(query, label) }));
    } else {
      items = [...files].filter(([, e]) => e.kind !== "binary").map(([abs]) => ({
        abs, label: baseName(abs), detail: relative(parentOf(abs)) === HOME ? "" : relative(parentOf(abs)),
        run: () => navigate(abs), score: fuzzyScore(value, relative(abs)),
      }));
    }
    paletteItems = items.filter((i) => i.score >= 0).sort((a, b) => b.score - a.score);
    paletteIndex = 0;
    paletteList.replaceChildren(...paletteItems.map((item, index) => {
      const li = el("li", "palette__item");
      li.setAttribute("role", "option");
      if (item.abs) li.append(fileIcon(item.abs));
      li.append(span(item.label, "palette__label"));
      if (item.detail) li.append(span(item.detail, "palette__detail"));
      if (item.keys) li.append(el("kbd", "palette__keys", item.keys));
      li.addEventListener("mousemove", () => selectPalette(index));
      li.addEventListener("click", () => runPalette(index));
      return li;
    }));
    if (!paletteItems.length) paletteList.append(el("li", "palette__empty", value.startsWith(">") ? "No matching commands" : "No matching files"));
    selectPalette(0);
  }

  function selectPalette(index) {
    paletteIndex = index;
    [...paletteList.children].forEach((li, i) => li.setAttribute("aria-selected", String(i === index)));
    paletteList.children[index]?.scrollIntoView({ block: "nearest" });
  }

  function runPalette(index) {
    const item = paletteItems[index];
    closePalette();
    item?.run();
  }

  function openPalette(prefix) {
    palette.hidden = false;
    paletteInput.value = prefix;
    paletteInput.placeholder = prefix ? "" : "Search files by name (type > for commands)";
    updatePalette();
    paletteInput.focus();
  }

  function closePalette() {
    palette.hidden = true;
  }

  paletteInput.addEventListener("input", updatePalette);
  paletteInput.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); selectPalette(Math.min(paletteItems.length - 1, paletteIndex + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); selectPalette(Math.max(0, paletteIndex - 1)); }
    else if (e.key === "Enter") { e.preventDefault(); runPalette(paletteIndex); }
    else if (e.key === "Escape") { e.preventDefault(); closePalette(); }
  });
  palette.addEventListener("mousedown", (e) => { if (e.target === palette) closePalette(); });
  $("command-center").addEventListener("click", () => openPalette(""));
  $("quick-open-key").textContent = isMac ? "⌘P" : "Ctrl+P";

  // ------------------------------------------------------------------ terminal output
  const scrollToEnd = () => { screen.scrollTop = screen.scrollHeight; };
  // Like a real terminal: follow output that grows in place (animations) unless the reader scrolled up.
  let followOutput = true;
  screen.addEventListener("scroll", () => { followOutput = screen.scrollHeight - screen.scrollTop - screen.clientHeight < 24; }, { passive: true });
  new ResizeObserver(() => { if (followOutput) scrollToEnd(); }).observe(out);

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
    const b = el("button", "cmd", label);
    b.type = "button";
    b.dataset.cmd = command;
    return b;
  }

  // What clicking a filesystem entry in the terminal does.
  function openCommand(item) {
    if (item.isDir) return `cd ${display(item.abs)} && ls`;
    return item.entry.kind === "exe" ? item.entry.name : `open ${display(item.abs)}`;
  }

  function fileButton(item) {
    const kind = item.isDir ? "dir" : item.entry.kind;
    const b = el("button", `fname f-${kind}`, item.name + (item.isDir ? "/" : kind === "exe" ? "*" : ""));
    b.type = "button";
    b.dataset.cmd = openCommand(item);
    return b;
  }

  function renderPrompt(target) {
    target.replaceChildren(span("rishabh@rishrao", "p-user"), " ", span(display(cwd), "p-path"), " % ");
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
    const needle = word.toLowerCase().replace(/^\.?\/?/, "").replace(/\.(md|js)$/, "");
    if (!needle) return [];
    return [...files].filter(([abs, entry]) => entry.kind !== "binary" && relative(abs).includes(needle)).map(([abs]) => abs).slice(0, 3);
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
    if (narrow.matches) setPanelVisible(false);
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
        print(`also pwd, echo, date, history, resume, email, github, source. tab completes, ↑ ↓ recalls, ctrl+c stops a program, ctrl+\` hides this panel, ${MOD}p finds files.`, "muted");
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
        const needle = new RegExp(escapeRegExp(pattern), "gi");
        let matches = 0;
        const filesHit = new Set();
        for (const [abs, entry] of files) {
          if (entry.kind !== "doc" || !(abs === scope || abs.startsWith(scope + "/"))) continue;
          for (const block of entry.node.querySelectorAll("h3, h4, p, li, dt, dd")) {
            const text = block.textContent.replace(/\s+/g, " ").trim();
            const index = text.search(needle);
            if (index === -1) continue;
            matches++;
            filesHit.add(abs);
            let from = Math.max(0, index - 40);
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
        let data;
        try {
          data = await fetchCommits(io.signal);
        } catch (error) {
          loading.remove();
          if (!error.rateLimited) throw error;
          printLine(span("github's search limit for this connection is used up (10 a minute). try again shortly, or see ", "muted"), link(`https://github.com/${GITHUB_USER}`, `github.com/${GITHUB_USER}`));
          return false;
        }
        loading.remove();
        const { total_count: total, items } = data;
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
        const demo = demos[(args[0] || "").toLowerCase().replace(/\.js$/, "")];
        if (!demo) {
          const row = printLine(span(args[0] ? `run: no program named ${args[0]}. ` : "programs: ", args[0] ? "err" : "muted"));
          Object.keys(demos).forEach((name, i) => row.append(i ? " " : "", cmdButton(name)));
          return false;
        }
        io.args = args.slice(1);
        await demo.run(io);
      },
    },

    code: {
      desc: "open a file in the editor",
      unlisted: true,
      run(args) { return args.length ? openInEditor(args[0], "code") : (print("usage: code <file>", "muted"), false); },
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
    vim: { hidden: true, run() { print("you're already in an editor. (and you'd never get out of vim.)", "muted"); } },
  };

  const ALIASES = {
    ll: ["ls", ["-l"]], la: ["ls", ["-l"]], dir: ["ls", []],
    less: ["cat", []], more: ["cat", []], bat: ["cat", []], head: ["cat", []], type: ["cat", []],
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
      const demo = demoFor(name);
      if (demo || (name === "run" && demos[(args[0] || "").toLowerCase().replace(/\.js$/, "")])) makeRoomForProgram();
      const io = makeIO(args);
      if (demo) { await demo.run(io); return true; }
      const [commandName, extraArgs] = ALIASES[name] || [name, []];
      const command = commands[commandName];
      if (command) return (await command.run([...extraArgs, ...args], io)) !== false;

      const abs = resolve(first);
      if (dirs.has(abs)) { cwd = abs; renderPrompt(promptEl); return true; }       // zsh-style autocd
      if (files.has(abs)) return openInEditor(first, name);
      const row = printLine(span(`zsh: command not found: ${first}`, "err"));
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
    if (!coarsePointer && panelVisible() && palette.hidden) input.focus({ preventScroll: true });
  }

  function runInTerminal(command) {
    showTerminal();
    exec(command);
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

  const VIEW_KEYS = { e: "explorer", f: "search", d: "run", g: "scm" };

  document.addEventListener("keydown", (e) => {
    const mod = e.metaKey || e.ctrlKey;
    const key = e.key.toLowerCase();
    if (mod && key === "p") { e.preventDefault(); openPalette(e.shiftKey ? ">" : ""); return; }
    if (mod && e.shiftKey && VIEW_KEYS[key]) { e.preventDefault(); showView(VIEW_KEYS[key]); return; }
    if (e.ctrlKey && e.key === "`") {
      e.preventDefault();
      const show = !panelVisible();
      setPanelVisible(show);
      if (show) { setPanelTab("terminal"); input.focus({ preventScroll: true }); }
      return;
    }
    if (running && ((e.ctrlKey && key === "c") || e.key === "Escape")) { e.preventDefault(); running.abort(); return; }
    if (e.key === "Escape" && document.body.classList.contains("drawer-open")) setDrawer(false);
  });

  document.addEventListener("click", (e) => {
    const run = e.target.closest("[data-run]");
    if (run) { e.preventDefault(); runInTerminal(run.dataset.run); return; }
    const command = e.target.closest("[data-cmd]");
    if (command && panel.contains(command)) { e.preventDefault(); exec(command.dataset.cmd); return; }
    const copy = e.target.closest("[data-copy]");
    if (copy) {
      const label = (copy.dataset.label ??= copy.textContent);
      navigator.clipboard.writeText(copy.dataset.copy).then(
        () => { copy.textContent = "Copied"; setTimeout(() => { copy.textContent = label; }, 1500); },
        () => { copy.textContent = copy.dataset.copy; },
      );
      return;
    }
    if (screen.contains(e.target) && !e.target.closest("a, button") && !String(getSelection()) && !line.hidden) {
      input.focus({ preventScroll: true });
    }
  });

  // ------------------------------------------------------------------ start
  renderPrompt(promptEl);
  renderRunView();
  if (narrow.matches) setPanelVisible(false);
  printLine(
    span("type ", "muted"), cmdButton("help"), span(", or try ", "muted"),
    cmdButton("wildfire"), span(" · ", "muted"), cmdButton("graceful 16"), span(" · ", "muted"),
    cmdButton("grep pytorch"), span(" · ", "muted"), cmdButton("activity"),
  );
  openFile(pathFromHash() || ABOUT);
})();
