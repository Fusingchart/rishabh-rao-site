// Programs that live in ~/bin. ide.js runs them in the terminal panel with an `io` object:
// io.args, io.signal, io.cols and io.rows (panel size in characters), io.print(text, cls),
// io.line(...parts), io.node(el), io.cmd(command, label),
// io.sleep(ms) and io.yield() (both reject with an AbortError on ctrl+c).
(() => {
  "use strict";

  function mulberry32(seed) {
    return () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // --name=value and --name value
  function parseFlags(args, allowed) {
    const flags = {};
    const rest = [];
    for (let i = 0; i < args.length; i++) {
      const m = /^--([a-z]+)(?:=(.*))?$/.exec(args[i]);
      if (!m) { rest.push(args[i]); continue; }
      if (!allowed.includes(m[1])) return { error: `unknown option --${m[1]}` };
      flags[m[1]] = m[2] !== undefined ? m[2] : args[++i];
      if (flags[m[1]] === undefined) return { error: `--${m[1]} needs a value` };
    }
    return { flags, rest };
  }

  function parseSeed(value) {
    if (value === undefined) return { seed: (Math.random() * 2 ** 31) >>> 0 };
    const seed = Number(value);
    return Number.isInteger(seed) && seed >= 0 ? { seed } : { error: "--seed must be a non-negative integer" };
  }

  // ---------------------------------------------------------------- wildfire
  const WIND = { n: [0, -1], ne: [1, -1], e: [1, 0], se: [1, 1], s: [0, 1], sw: [-1, 1], w: [-1, 0], nw: [-1, -1], calm: [0, 0] };
  const ARROW = { n: "↑ north", ne: "↗ northeast", e: "→ east", se: "↘ southeast", s: "↓ south", sw: "↙ southwest", w: "← west", nw: "↖ northwest", calm: "· calm" };
  const NO_FUEL = 0, GRASS = 1, FOREST = 2;
  const SPREAD = [0, 0.5, 0.3];   // per-step ignition chance with no wind
  const BURN_STEPS = [0, 2, 5];   // grass flashes over, forest smolders

  function smoothNoise(w, h, rand) {
    let a = new Float32Array(w * h).map(() => rand());
    let b = new Float32Array(w * h);
    for (let pass = 0; pass < 4; pass++) {
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          let sum = 0, count = 0;
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -2; dx <= 2; dx++) {   // cells are ~2x taller than wide
              const xx = x + dx, yy = y + dy;
              if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
              sum += a[yy * w + xx]; count++;
            }
          }
          b[y * w + x] = sum / count;
        }
      }
      [a, b] = [b, a];
    }
    return a;
  }

  function quantile(values, q) {
    const sorted = Float32Array.from(values).sort();
    return sorted[Math.floor(q * (sorted.length - 1))];
  }

  // One tick of the fire. Every burning cell may ignite each of its 8 neighbours: grass catches
  // more easily than forest, downwind more easily than upwind, diagonals a little less. Then every
  // burning cell burns down one step; a cell at zero is ash.
  function spreadStep(f, rand) {
    const { W, H, fuel, burn, burned, wx, wy } = f;
    const windLen = Math.hypot(wx, wy);
    const ignite = [];
    for (let i = 0; i < burn.length; i++) {
      if (!burn[i]) continue;
      const x = i % W, y = (i / W) | 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const xx = x + dx, yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
          const j = yy * W + xx;
          if (!fuel[j] || burn[j] || burned[j]) continue;
          const along = windLen ? (dx * wx + dy * wy) / (Math.hypot(dx, dy) * windLen) : 0;
          const p = SPREAD[fuel[j]] * (1 + 1.3 * along) * (dx && dy ? 0.7 : 1);
          if (rand() < Math.min(0.95, Math.max(0.02, p))) ignite.push(j);
        }
      }
    }
    let burning = 0, burnedNow = 0;
    for (let i = 0; i < burn.length; i++) {
      if (!burn[i]) continue;
      if (--burn[i] === 0) { burned[i] = 1; burnedNow++; } else burning++;
    }
    for (const j of ignite) {
      if (burn[j] || burned[j]) continue;
      burn[j] = BURN_STEPS[fuel[j]];
      burning++;
    }
    return { burning, burnedNow };
  }

  async function wildfire(io) {
    const parsed = parseFlags(io.args, ["wind", "seed"]);
    if (parsed.error) return usageError(io, parsed.error, wildfire.usage);
    const windName = (parsed.flags.wind || "e").toLowerCase();
    if (!WIND[windName]) return usageError(io, `unknown wind "${windName}"`, wildfire.usage);
    const seedResult = parseSeed(parsed.flags.seed);
    if (seedResult.error) return usageError(io, seedResult.error, wildfire.usage);

    const W = Math.max(24, Math.min(io.cols - 1, 96));
    const H = Math.max(8, Math.min(io.rows - 6, W < 48 ? 12 : 20));
    const rand = mulberry32(seedResult.seed);
    const [wx, wy] = WIND[windName];

    const noise = smoothNoise(W, H, rand);
    const lakeLevel = quantile(noise, 0.12), treeLine = quantile(noise, 0.55);
    const fuel = new Uint8Array(W * H);
    let fuelCells = 0;
    for (let i = 0; i < fuel.length; i++) {
      fuel[i] = noise[i] < lakeLevel ? NO_FUEL : noise[i] < treeLine ? GRASS : FOREST;
      if (fuel[i]) fuelCells++;
    }

    // Light it on the upwind side so the wind has room to push it.
    const burn = new Uint8Array(W * H);    // steps left burning
    const burned = new Uint8Array(W * H);
    const ix = Math.round((wx > 0 ? 0.15 : wx < 0 ? 0.85 : 0.5) * (W - 1));
    const iy = Math.round((wy > 0 ? 0.2 : wy < 0 ? 0.8 : 0.5) * (H - 1));
    let start = -1, best = Infinity;
    for (let i = 0; i < fuel.length; i++) {
      if (!fuel[i]) continue;
      const d = Math.hypot((i % W) - ix, ((i / W) | 0) - iy);
      if (d < best) { best = d; start = i; }
    }
    burn[start] = BURN_STEPS[fuel[start]];

    io.print(`toy wildfire · ${W}×${H} cells · wind ${ARROW[windName]} · seed ${seedResult.seed} · ctrl+c to stop`, "muted");
    const status = io.print("", "muted");
    const pre = document.createElement("pre");
    pre.className = "wf";
    pre.setAttribute("aria-hidden", "true");
    io.node(pre);
    const legend = io.line();
    legend.className = "wf-legend";
    legend.innerHTML = '<span class="wf-grass">.</span> grass  <span class="wf-forest">♣</span> forest  <span class="wf-water">~</span> water/rock  <span class="wf-f3">▲</span> burning  <span class="wf-ash">░</span> burned';

    const draw = (step, burning, burnedCount) => {
      let html = "";
      for (let y = 0; y < H; y++) {
        let run = "", cls = "";
        for (let x = 0; x < W; x++) {
          const i = y * W + x;
          let c, k;
          if (burn[i]) {
            const left = burn[i] / BURN_STEPS[fuel[i]];
            c = "▲"; k = left > 0.66 ? "wf-f3" : left > 0.33 ? "wf-f2" : "wf-f1";
          } else if (burned[i]) { c = "░"; k = "wf-ash"; }
          else if (fuel[i] === FOREST) { c = "♣"; k = "wf-forest"; }
          else if (fuel[i] === GRASS) { c = "."; k = "wf-grass"; }
          else { c = "~"; k = "wf-water"; }
          if (k !== cls) {
            if (run) html += `<span class="${cls}">${run}</span>`;
            run = ""; cls = k;
          }
          run += c;
        }
        html += `<span class="${cls}">${run}</span>\n`;
      }
      pre.innerHTML = html;
      status.textContent = `step ${step} · burning ${burning} · burned ${burnedCount} of ${fuelCells} cells`;
    };

    const fire = { W, H, fuel, burn, burned, wx, wy };
    let step = 0, burnedCount = 0, burning = 1;
    draw(step, burning, burnedCount);
    while (burning > 0 && step < 600) {
      await io.sleep(70);
      step++;
      const result = spreadStep(fire, rand);
      burning = result.burning;
      burnedCount += result.burnedNow;
      draw(step, burning, burnedCount);
    }

    const pct = Math.round((100 * burnedCount) / fuelCells);
    io.print(`burned out after ${step} steps: ${burnedCount} of ${fuelCells} burnable cells (${pct}%).`);
    io.line(
      "a toy, not a forecast. the real model: ",
      io.cmd("open ~/research/wildfire.md", "research/wildfire.md"),
      " · again with another wind: ",
      io.cmd(`wildfire --wind ${windName === "e" ? "nw" : "e"}`),
    );
  }
  wildfire.usage = "wildfire [--wind n|ne|e|se|s|sw|w|nw|calm] [--seed N]";

  // ---------------------------------------------------------------- graceful
  // Uniform random labelled tree from a random Prüfer sequence.
  function randomTree(n, rand) {
    const adj = Array.from({ length: n }, () => []);
    const seq = Array.from({ length: n - 2 }, () => Math.floor(rand() * n));
    const degree = new Array(n).fill(1);
    for (const v of seq) degree[v]++;
    for (const v of seq) {
      for (let leaf = 0; leaf < n; leaf++) {
        if (degree[leaf] !== 1) continue;
        adj[leaf].push(v); adj[v].push(leaf);
        degree[leaf]--; degree[v]--;
        break;
      }
    }
    const [a, b] = degree.flatMap((d, v) => (d === 1 ? [v] : []));
    adj[a].push(b); adj[b].push(a);
    return adj;
  }

  // Exhaustive backtracking: vertices in BFS order from the highest-degree vertex, each child
  // tries labels that use the largest still-unused edge difference first (the large differences
  // are the scarce ones: n-1 only fits between 0 and n-1). The root only tries labels up to
  // (n-1)/2, since f -> n-1-f maps graceful labelings to graceful labelings.
  async function searchGraceful(adj, io, onProgress) {
    const n = adj.length;
    let root = 0;
    for (let v = 1; v < n; v++) if (adj[v].length > adj[root].length) root = v;
    const order = [root], parent = new Int32Array(n).fill(-1), seen = new Uint8Array(n);
    seen[root] = 1;
    for (let i = 0; i < order.length; i++) {
      for (const w of adj[order[i]]) if (!seen[w]) { seen[w] = 1; parent[w] = order[i]; order.push(w); }
    }

    const label = new Int32Array(n).fill(-1);
    const usedLabel = new Uint8Array(n), usedDiff = new Uint8Array(n), next = new Int32Array(n);
    let k = 0, nodes = 0;
    for (;;) {
      if (k === n) return { label, nodes };
      const v = order[k];
      if (label[v] >= 0) {
        usedLabel[label[v]] = 0;
        if (k > 0) usedDiff[Math.abs(label[v] - label[parent[v]])] = 0;
        label[v] = -1;
      }
      let placed = false;
      if (k === 0) {
        if (next[0] <= (n - 1) >> 1) { const L = next[0]++; label[v] = L; usedLabel[L] = 1; placed = true; }
      } else {
        const p = label[parent[v]];
        while (next[k] < 2 * (n - 1)) {
          const c = next[k]++, d = n - 1 - (c >> 1), L = c & 1 ? p - d : p + d;
          if (L < 0 || L >= n || usedLabel[L] || usedDiff[d]) continue;
          label[v] = L; usedLabel[L] = 1; usedDiff[d] = 1; placed = true;
          break;
        }
      }
      nodes++;
      if (placed) { k++; if (k < n) next[k] = 0; }
      else { next[k] = 0; if (--k < 0) return { label: null, nodes }; }
      if ((nodes & 0x3ffff) === 0) { onProgress(nodes); await io.yield(); }
    }
  }

  async function graceful(io) {
    const parsed = parseFlags(io.args, ["seed"]);
    if (parsed.error) return usageError(io, parsed.error, graceful.usage);
    const n = parsed.rest.length ? Number(parsed.rest[0]) : 12;
    if (!Number.isInteger(n) || n < 3 || n > 20) return usageError(io, "n must be a whole number from 3 to 20 (the c search went up to 20)", graceful.usage);
    const seedResult = parseSeed(parsed.flags.seed);
    if (seedResult.error) return usageError(io, seedResult.error, graceful.usage);

    const adj = randomTree(n, mulberry32(seedResult.seed));
    io.print(`random ${n}-vertex tree (prüfer sequence, seed ${seedResult.seed}). goal: number the vertices 0–${n - 1} so the ${n - 1} edge differences are all different.`, "muted");
    const status = io.print("searching…", "muted");
    const t0 = performance.now();
    const result = await searchGraceful(adj, io, (nodes) => { status.textContent = `searching… ${nodes.toLocaleString()} partial labelings tried`; });
    const ms = Math.max(1, Math.round(performance.now() - t0));

    if (!result.label) {
      status.textContent = `search exhausted after ${result.nodes.toLocaleString()} partial labelings with no graceful labeling.`;
      io.print("that would disprove a 60-year-old conjecture. please email me this seed.", "err");
      return;
    }
    status.textContent = `found one after ${result.nodes.toLocaleString()} partial labelings in ${ms} ms:`;

    const { label } = result;
    const root = label.indexOf(0);
    const children = Array.from({ length: n }, () => []);
    const seen = new Uint8Array(n);
    seen[root] = 1;
    for (const queue = [root]; queue.length;) {
      const v = queue.shift();
      for (const w of adj[v]) if (!seen[w]) { seen[w] = 1; children[v].push(w); queue.push(w); }
      children[v].sort((a, b) => label[a] - label[b]);
    }
    const lines = [];
    const walk = (v, prefix, isLast, depth) => {
      const branch = depth === 0 ? "" : prefix + (isLast ? "└── " : "├── ");
      lines.push([branch, String(label[v]), depth === 0 ? "" : `  diff ${Math.abs(label[v] - label[parentOf.get(v)])}`]);
      const kids = children[v];
      kids.forEach((w, i) => walk(w, depth === 0 ? "" : prefix + (isLast ? "    " : "│   "), i === kids.length - 1, depth + 1));
    };
    const parentOf = new Map();
    children.forEach((kids, v) => kids.forEach((w) => parentOf.set(w, v)));
    walk(root, "", true, 0);

    const pre = document.createElement("pre");
    pre.className = "gt";
    for (const [branch, value, diff] of lines) {
      const row = document.createElement("span");
      row.append(branch);
      const b = document.createElement("b");
      b.textContent = value;
      row.append(b);
      if (diff) { const d = document.createElement("span"); d.className = "muted"; d.textContent = diff; row.append(d); }
      row.append("\n");
      pre.append(row);
    }
    io.node(pre);

    const diffs = [];
    for (let v = 0; v < n; v++) for (const w of adj[v]) if (v < w) diffs.push(Math.abs(label[v] - label[w]));
    diffs.sort((a, b) => a - b);
    const distinct = diffs.every((d, i) => d === i + 1);
    io.print(`edge differences: ${diffs.join(" ")}  ${distinct ? "✓ all different" : "✗ repeated"}`, distinct ? "ok" : "err");
    io.line(
      "my c program did this for all 1,346,023 trees up to 20 vertices: ",
      io.cmd("open ~/projects/graceful-tree.md", "projects/graceful-tree.md"),
      n < 20 ? " · bigger: " : " · another: ",
      io.cmd(`graceful ${Math.min(20, n + 4)}`),
    );
  }
  graceful.usage = "graceful [n=12, 3–20] [--seed N]";

  function usageError(io, message, usage) {
    io.print(message, "err");
    io.print(`usage: ${usage}`, "muted");
  }

  // `source` is shown in the editor next to the run button; `related` is the write-up it comes from.
  window.rrDemos = {
    wildfire: {
      run: wildfire,
      usage: wildfire.usage,
      example: "wildfire --wind ne",
      date: "2026-08",
      desc: "toy wildfire spread with wind (ctrl+c stops it)",
      about: "A cellular automaton on random terrain with grass, forest, and water or rock that never burns. Each step, a burning cell may set its neighbors on fire, more easily downwind and in grass than in forest. It’s a toy that shows the idea of fire spread, and it doesn’t predict real fires.",
      related: "research/wildfire.md",
      sourceTitle: "the spread rule",
      source: spreadStep,
    },
    graceful: {
      run: graceful,
      usage: graceful.usage,
      example: "graceful 16",
      date: "2026-08",
      desc: "search a random tree for a graceful labeling",
      about: "Picks a random tree and searches for a graceful labeling, which numbers its n vertices 0 to n−1 so that the n−1 edge differences are all different. The search places the largest unused difference first, since only a few pairs of numbers can make a big difference. My C version of this search checked all 1,346,023 trees with up to 20 vertices.",
      related: "projects/graceful-tree.md",
      sourceTitle: "the search",
      source: searchGraceful,
    },
  };
})();
