import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";

/**
 * The one destructive-command checker, shared by every harness that gives us a hook: the Core
 * includes this file for server Claude/Codex/Pi and the GUI re-exports it for local ones, so a
 * rule fixed here is fixed everywhere. It's accident prevention, not a sandbox — the server's
 * Landlock boundary (core/src/boundary.rs) is what actually bounds writes, and this catches the
 * destructive commands a boundary can't see (force pushes, deletes inside an allowed share,
 * DROP TABLE) plus everything on a Mac, where there's no Landlock.
 *
 * `checkCommand` has to stay self-contained, with every helper inside it: Pi's local extension
 * and the Codex hook embed it by `toString()`, so a reference to a module-level helper would
 * break them at runtime in a way no type check sees.
 *
 * Context (all optional, merged over the ZENDO_GUARD_CONTEXT JSON the Core sets at spawn):
 * `{ cwd, workspace, home, scratch, boundary: { mode, folders }, grants: [roots],
 * protectedShares: [names], gitState }`. `protectedShares` names grant folders that hold
 * someone else's data (the Core fills it from ZENDO_PROTECTED_SHARES); deletes there always
 * need the user's OK, one file included. It defaults to empty, because which shares deserve
 * that treatment is a fact about a house, not about this code.
 * With no context the working directory stands in for the workspace, which is what a local hook
 * knows. `gitState(cwd)` returns `{ dirty, untracked }` or null and is only called when a git
 * command would actually lose work if the tree were dirty, never on ordinary commands.
 *
 * Returns null to allow, or the reason to show the agent. Pass `{ detailed: true }` (or use
 * `inspectCommand`) for `{ decision: "allow"|"ask"|"block", reason, rule, target }`. "Ask" is
 * the tier that wants the user's OK; until a real prompt exists the hooks present it as a block
 * with the reason, because a fake prompt that times out into running the command would be worse
 * than either.
 */
export function checkCommand(command, context) {
  if (typeof command !== "string") throw new Error("Invalid shell command");

  // ---------- context ----------
  let fromEnv = {};
  try {
    if (typeof process !== "undefined" && process.env?.ZENDO_GUARD_CONTEXT) {
      fromEnv = JSON.parse(process.env.ZENDO_GUARD_CONTEXT);
    }
  } catch { fromEnv = {}; }
  const ctx = { ...fromEnv, ...(context ?? {}) };
  const detailed = ctx.detailed === true;
  const home = ctx.home ?? (typeof process !== "undefined" ? process.env?.HOME : undefined) ?? null;
  let processCwd = null;
  try { processCwd = typeof process !== "undefined" ? process.cwd() : null; } catch { processCwd = null; }
  const startCwd = ctx.cwd ?? processCwd;
  const workspace = ctx.workspace ?? startCwd;
  const scratch = ctx.scratch ?? null;
  const folders = Array.isArray(ctx.boundary?.folders) ? ctx.boundary.folders : [];
  const mode = ctx.boundary?.mode ?? null;
  const grantRoots = Array.isArray(ctx.grants) && ctx.grants.length ? ctx.grants : ["/code/grants"];

  // ---------- paths ----------
  const clean = (p) => {
    if (typeof p !== "string" || !p) return null;
    const absolute = p.startsWith("/");
    const parts = [];
    for (const part of p.split("/")) {
      if (!part || part === ".") continue;
      if (part === "..") { if (parts.length && parts[parts.length - 1] !== "..") parts.pop(); else if (!absolute) parts.push(".."); continue; }
      parts.push(part);
    }
    return absolute ? "/" + parts.join("/") : parts.join("/") || ".";
  };
  const under = (p, root) => !!p && !!root && (p === root || p.startsWith(root === "/" ? "/" : root + "/"));
  const strictlyUnder = (p, root) => under(p, root) && p !== root;
  const WS = clean(workspace), HOME = clean(home), SCRATCH = clean(scratch);
  const FOLDERS = folders.map(clean).filter(Boolean);
  const GRANTS = grantRoots.map(clean).filter(Boolean);
  // Only on a grant. A second clause used to match the name anywhere, so `rm -rf partner-work/build`
  // inside an ordinary project that happens to have that folder was refused as someone else's share.
  const protectedShares = (Array.isArray(ctx.protectedShares) ? ctx.protectedShares : [])
    .filter((name) => typeof name === "string" && name.trim()).map((name) => name.trim().toLowerCase());
  const isProtected = (p) => protectedShares.length > 0 && GRANTS.some((g) => under(p, g))
    && p.split("/").some((part) => protectedShares.includes(part.toLowerCase()));
  const grantOf = (p) => GRANTS.find((g) => under(p, g)) ?? null;

  const SYSTEM = ["/etc", "/usr", "/bin", "/sbin", "/lib", "/lib64", "/boot", "/sys", "/proc", "/dev", "/var", "/opt", "/srv", "/System", "/Library", "/Applications", "/private", "/cores"];
  const TEMP = ["/tmp", "/var/tmp", "/private/tmp", "/private/var/folders", "/var/folders", "/dev/shm"];

  /**
   * What a recursive delete (or its kin) aimed at `target` deserves. `target` is resolved and
   * absolute when we could resolve it; `unknown` says a variable or glob kept us from knowing.
   * The order matters: someone else's share and the other grants are checked before the workspace, since
   * a workspace can itself live on a grant, and a delete there is a NAS delete either way.
   */
  const classifyDelete = (target, { unknown = false, glob = false, remote = false } = {}) => {
    if (!target) return { decision: "ask", why: "the target couldn't be worked out" };
    const p = clean(target);
    if (unknown) {
      // $TMP/x and friends resolve before here; what reaches this is a variable we can't see.
      return { decision: "ask", why: "the target comes from a variable the guard can't see the value of" };
    }
    if (p === "/") return { decision: "block", why: "that's the filesystem root" };
    if (HOME && p === HOME) return { decision: "block", why: "that's the home directory" };
    if (/^\/(Users|home)\/[^/]+$/.test(p) || p === "/root" || p === "/Users" || p === "/home") {
      return { decision: "block", why: "that's a home directory" };
    }
    if (SYSTEM.some((s) => p === s)) return { decision: "block", why: `that's a system directory (${p})` };
    if (isProtected(p)) {
      const g = grantOf(p);
      return g && p.split("/").length <= g.split("/").length + 2
        ? { decision: "block", why: "that's someone else's share itself, or close enough to its top to take most of it" }
        : { decision: "ask", why: "recursive deletes in someone else's share always need the user's OK" };
    }
    const grant = grantOf(p);
    if (grant) {
      // /code/grants/nas/work is a share top; anything at or above one takes a whole share.
      return p.split("/").length <= grant.split("/").length + 2
        ? { decision: "block", why: "that's a NAS share itself, or close enough to its top to take most of it" }
        : { decision: "ask", why: "recursive deletes on a NAS grant need the user's OK — there's no trash can out there" };
    }
    if (SCRATCH && under(p, SCRATCH)) return { decision: "allow" };
    if (WS && p === WS) return { decision: "block", why: "that's the project folder itself" };
    if (/(^|\/)\.git(\/|$)/.test(p) && (!WS || under(p, WS) || FOLDERS.some((f) => under(p, f)))) {
      // .git/objects and .git/refs count too: deleting either one leaves a repository that
      // still looks like a repository and has no history in it.
      return { decision: "block", why: "that's inside the repository's .git directory — the history goes with it" };
    }
    if (FOLDERS.some((f) => p === f)) return { decision: "block", why: "that's the top of a folder this thread was given" };
    if (WS && strictlyUnder(p, WS)) return { decision: "allow" };
    if (FOLDERS.some((f) => strictlyUnder(p, f))) return { decision: "allow" };
    if (TEMP.some((t) => strictlyUnder(p, t))) return { decision: "allow" };
    if (TEMP.includes(p)) return { decision: "block", why: "that's the shared temp directory itself" };
    if (SYSTEM.some((s) => under(p, s))) return { decision: "ask", why: "that's inside a system directory" };
    if (HOME && under(p, HOME)) {
      // Caches and tool state under home are routine; the rest of home isn't the project.
      if (/\/(\.cache|\.npm|\.cargo\/registry|\.local\/share\/Trash|Library\/Caches|\.cloudroom-scratch)(\/|$)/.test(p)) return { decision: "allow" };
      if (p.split("/").length <= HOME.split("/").length + 1) return { decision: "block", why: "that's a whole top-level folder in the home directory" };
      return { decision: "ask", why: "that's in the home directory, outside the project" };
    }
    if (WS && under(WS, p)) return { decision: "block", why: "the project folder is inside that" };
    if (remote) return { decision: "ask", why: "that's a recursive delete on another machine" };
    return { decision: "ask", why: mode && mode !== "full" ? "that's outside this thread's boundary" : "that's outside the project folder" };
  };

  // ---------- shell lexer ----------
  // Enough shell to know what's in command position, what's a quoted string an agent is merely
  // searching for, and where heredocs and command substitutions begin and end. Quoted
  // lookalikes pass because of this, not because of a list of exceptions: `rg "rm -rf /"` has
  // rg in command position and the rest is an argument.
  const lex = (script) => {
    const commands = [];
    let words = [], redirects = [], heredocs = [], substitutions = [], sepBefore = null;
    let pendingHeredocs = [];
    let i = 0;
    const n = script.length;
    const flush = (sep) => {
      if (words.length || redirects.length || heredocs.length || substitutions.length) {
        commands.push({ words, redirects, heredocs, substitutions, sepBefore });
      }
      words = []; redirects = []; heredocs = []; substitutions = [];
      sepBefore = sep;
    };
    // Balanced (...) starting just after the opening paren; returns [inner, indexPastClose].
    const balanced = (from) => {
      let depth = 1, j = from, quote = null;
      while (j < n) {
        const c = script[j];
        if (quote) {
          if (c === "\\" && quote === '"') j += 2;
          else if (c === quote) { quote = null; j++; }
          else j++;
          continue;
        }
        if (c === "'" || c === '"') quote = c;
        else if (c === "\\") j++;
        else if (c === "(") depth++;
        else if (c === ")") { depth--; if (!depth) return [script.slice(from, j), j + 1]; }
        j++;
      }
      return [script.slice(from), n];
    };
    const readHeredocBodies = () => {
      for (const pending of pendingHeredocs) {
        let body = "";
        while (i < n) {
          const end = script.indexOf("\n", i);
          const line = script.slice(i, end === -1 ? n : end);
          i = end === -1 ? n : end + 1;
          if (line.trim() === pending.tag) break;
          body += line + "\n";
        }
        pending.command.heredocs.push({ tag: pending.tag, body });
      }
      pendingHeredocs = [];
    };

    while (i < n) {
      const c = script[i];
      if (c === " " || c === "\t" || c === "\r") { i++; continue; }
      if (c === "\\" && script[i + 1] === "\n") { i += 2; continue; }
      if (c === "#") { while (i < n && script[i] !== "\n") i++; continue; }
      if (c === "\n") {
        i++;
        // The heredoc bodies belong to the command that just ended, so record it first.
        const current = { words, redirects, heredocs, substitutions, sepBefore };
        if (pendingHeredocs.length) {
          if (words.length || redirects.length) commands.push(current);
          for (const p of pendingHeredocs) p.command = commands[commands.length - 1] ?? current;
          words = []; redirects = []; heredocs = []; substitutions = []; sepBefore = ";";
          readHeredocBodies();
        } else flush(";");
        continue;
      }
      const two = script.slice(i, i + 2);
      if (["&&", "||", "|&", ";;"].includes(two)) { flush(two === ";;" ? ";" : two === "|&" ? "|" : two); i += 2; continue; }
      if (c === ";" || c === "&" || c === "|") { flush(c); i++; continue; }
      if (c === "(" || c === ")") { flush(";"); i++; continue; }
      // Redirections: [fd]> [fd]>> [fd]< << <<< >& <& and process substitution <(...) >(...)
      const redir = /^(\d*)(>>|<<-|<<<|<<|>&|<&|>\||>|<)/.exec(script.slice(i, i + 6));
      if (redir && (redir[1] || c === ">" || c === "<")) {
        const op = redir[2];
        i += redir[0].length;
        if (script[i] === "(" && (op === "<" || op === ">")) {
          const [inner, after] = balanced(i + 1);
          substitutions.push(inner); i = after; continue;
        }
        while (i < n && (script[i] === " " || script[i] === "\t")) i++;
        const target = readWord();
        if (op === "<<" || op === "<<-") {
          pendingHeredocs.push({ tag: target.text, command: null });
        } else if (op === "<<<") {
          heredocs.push({ tag: null, body: target.text });
        } else {
          redirects.push({ op, target: target.text });
        }
        substitutions.push(...target.substitutions);
        continue;
      }
      const word = readWord();
      if (word.text !== "" || word.quoted) words.push(word);
      substitutions.push(...word.substitutions);
      continue;

      function readWord() {
        let text = "", quoted = false;
        const subs = [];
        while (i < n) {
          const c = script[i];
          if (" \t\r\n;&|()<>".includes(c)) break;
          if (c === "'") {
            quoted = true; i++;
            const end = script.indexOf("'", i);
            text += script.slice(i, end === -1 ? n : end);
            i = end === -1 ? n : end + 1;
            continue;
          }
          if (c === '"' || (c === "$" && script[i + 1] === '"')) {
            quoted = true; i += c === "$" ? 2 : 1;
            while (i < n && script[i] !== '"') {
              if (script[i] === "\\" && '"\\$`'.includes(script[i + 1] ?? "")) { text += script[i + 1]; i += 2; continue; }
              if (script[i] === "$" && script[i + 1] === "(" && script[i + 2] !== "(") {
                const [inner, after] = balanced(i + 2); subs.push(inner); text += `\u0001${subs.length - 1}\u0001`; i = after; continue;
              }
              if (script[i] === "`") {
                const end = script.indexOf("`", i + 1);
                subs.push(script.slice(i + 1, end === -1 ? n : end)); text += `\u0001${subs.length - 1}\u0001`;
                i = end === -1 ? n : end + 1; continue;
              }
              text += script[i]; i++;
            }
            i++;
            continue;
          }
          if (c === "$" && script[i + 1] === "'") {
            quoted = true; i += 2;
            while (i < n && script[i] !== "'") {
              if (script[i] === "\\") { text += script[i + 1] === "n" ? "\n" : script[i + 1] ?? ""; i += 2; continue; }
              text += script[i]; i++;
            }
            i++; continue;
          }
          if (c === "$" && script[i + 1] === "(") {
            const [inner, after] = balanced(i + 2);
            if (script[i + 2] !== "(") { subs.push(inner); text += `\u0001${subs.length - 1}\u0001`; }
            else text += "0";
            i = after; continue;
          }
          if (c === "`") {
            const end = script.indexOf("`", i + 1);
            subs.push(script.slice(i + 1, end === -1 ? n : end)); text += `\u0001${subs.length - 1}\u0001`;
            i = end === -1 ? n : end + 1; continue;
          }
          if (c === "\\") { if (i + 1 < n) text += script[i + 1]; i += 2; continue; }
          text += c; i++;
        }
        return { text, quoted, substitutions: subs };
      }
    }
    flush(null);
    return commands;
  };

  // ---------- checking ----------
  const findings = [];
  const note = (decision, rule, reason, target) => {
    if (decision !== "allow") findings.push({ decision, rule, reason, target: target ?? null });
  };
  const basename = (p) => p.split("/").pop() ?? p;
  const DISK = /^\/dev\/(r?disk\d|sd[a-z]|xvd[a-z]|nvme\d|vd[a-z]|hd[a-z]|mmcblk\d)/;

  const check = (script, state, depth) => {
    if (depth > 6 || typeof script !== "string" || !script.trim()) return;
    const commands = lex(script);
    let pipeline = [];
    for (const cmd of commands) {
      if (cmd.sepBefore !== "|") pipeline = [];
      checkCommandWords(cmd, state, depth, pipeline);
      pipeline.push(cmd);
      for (const sub of cmd.substitutions) check(sub, { ...state, env: new Map(state.env) }, depth + 1);
    }
  };

  const expand = (text, state) => {
    let unknown = false;
    let out = text;
    if (out === "~" || out.startsWith("~/")) out = (HOME ?? "~") + out.slice(1);
    out = out.replace(/\u0001\d+\u0001/g, () => { unknown = true; return "$()"; });
    out = out.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)(?:[:?+\-=/][^}]*)?\}|\$([A-Za-z_][A-Za-z0-9_]*)/g, (whole, braced, bare) => {
      const name = braced ?? bare;
      if (state.env.has(name)) return state.env.get(name);
      if (name === "HOME" && HOME) return HOME;
      if (name === "PWD" && state.cwd) return state.cwd;
      if (name === "TMPDIR") return SCRATCH ?? "/tmp";
      if (name === "USER" || name === "LOGNAME") return whole; // in a path it's a name, not a location
      unknown = true;
      return whole;
    });
    return { text: out, unknown };
  };

  const resolve = (text, state) => {
    const { text: expanded, unknown } = expand(text, state);
    const glob = /[*?[]/.test(expanded);
    // A glob deletes what's under its fixed prefix: dist/* is dist, /* is the root.
    const fixed = glob ? expanded.split(/[*?[]/)[0].replace(/\/[^/]*$/, "") || (expanded.startsWith("/") ? "/" : ".") : expanded;
    const absolute = fixed.startsWith("/") ? clean(fixed)
      : state.cwd ? clean(state.cwd + "/" + fixed)
      : null;
    return { path: absolute, unknown: unknown || (!state.cwd && !fixed.startsWith("/") && /(^|\/)\.\.(\/|$)/.test(fixed)), glob, shown: expanded };
  };

  const flags = (args) => {
    const short = new Set(), long = new Set(), rest = [];
    let literal = false;
    for (const arg of args) {
      if (!literal && arg === "--") { literal = true; continue; }
      if (!literal && arg.startsWith("--") && arg.length > 2) long.add(arg.slice(2).split("=")[0]);
      else if (!literal && /^-[A-Za-z]/.test(arg)) for (const c of arg.slice(1)) { if (/[A-Za-z]/.test(c)) short.add(c); else break; }
      else rest.push(arg);
    }
    return { short, long, rest };
  };

  const deleteTargets = (targets, state, rule, what, extra = {}) => {
    for (const target of targets) {
      if (!target || target === "-") continue;
      const r = resolve(target, state);
      if (!r.path && !r.unknown) continue; // relative with no cwd known: the project, by construction
      const verdict = classifyDelete(r.path, { unknown: r.unknown, glob: r.glob, remote: state.remote, ...extra });
      note(verdict.decision, rule, `${what} ${r.shown} — ${verdict.why}`, r.shown);
    }
  };

  const gitState = (state) => {
    if (typeof ctx.gitState === "function") {
      try { return ctx.gitState(state.cwd); } catch { return null; }
    }
    return ctx.gitDirty === undefined ? null : { dirty: !!ctx.gitDirty, untracked: !!ctx.gitDirty };
  };

  function checkCommandWords(cmd, state, depth, pipeline) {
    let words = cmd.words.map((w) => w.text);
    // Redirects onto a disk are the command, whatever the command is.
    for (const r of cmd.redirects) {
      const target = expand(r.target, state).text;
      if ((r.op === ">" || r.op === ">>" || r.op === ">|") && DISK.test(target)) {
        note("block", "disk-write", `writing directly to a disk (${target})`, target);
      }
    }
    // Assignments: `tmp=$(mktemp -d)` and `out=/tmp/x` are what a later rm means by $tmp.
    let assigned = false;
    while (words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0])) {
      const [name, ...rest] = words[0].split("=");
      const value = rest.join("=");
      const sub = /\u0001(\d+)\u0001/.exec(value);
      const subScript = sub ? cmd.substitutions[Number(sub[1])] ?? "" : "";
      if (/^\s*(mktemp|mktemp\s)/.test(subScript)) state.env.set(name, (SCRATCH ?? "/tmp") + "/mktemp");
      else if (!value.includes("\u0001")) state.env.set(name, expand(value, state).text);
      else state.env.delete(name);
      words = words.slice(1);
      assigned = true;
    }
    if (!words.length) { void assigned; return; }
    // Shell grammar that wraps a command rather than being one.
    if (["for", "select", "case", "fi", "done", "esac", "then", "do", "else", "{", "}", "[[", "]]", "function"].includes(words[0])) {
      if (!["then", "do", "else"].includes(words[0])) return;
      words = words.slice(1);
      if (!words.length) return;
    }
    while (["if", "elif", "while", "until", "!", "time", "coproc"].includes(words[0])) words = words.slice(1);
    if (!words.length || words[0] === "[[" || words[0] === "[") return;

    // Wrappers that run the command after them, each with the flags it eats.
    for (let guard = 0; guard < 8 && words.length; guard++) {
      const name = basename(words[0]);
      const args = words.slice(1);
      if (["sudo", "doas"].includes(name)) {
        let j = 0;
        while (j < args.length && (args[j].startsWith("-") || /^[A-Za-z_][A-Za-z0-9_]*=/.test(args[j]))) {
          j += ["-u", "-g", "-h", "-p", "-C", "-T", "--user", "--group"].includes(args[j]) ? 2 : 1;
        }
        words = args.slice(j); continue;
      }
      if (["command", "builtin", "exec", "nohup", "setsid", "stdbuf", "nice", "ionice", "caffeinate"].includes(name)) {
        if (name === "command" && args.some((a) => a === "-v" || a === "-V")) return;
        let j = 0;
        while (j < args.length && args[j].startsWith("-")) j += ["-n", "-c", "-o", "-e", "-i"].includes(args[j]) ? 2 : 1;
        words = args.slice(j); continue;
      }
      if (name === "env") {
        let j = 0;
        while (j < args.length && (args[j].startsWith("-") || /^[A-Za-z_][A-Za-z0-9_]*=/.test(args[j]))) {
          j += ["-u", "-C", "-S"].includes(args[j]) ? (args[j] === "-S" ? 0 : 2) : 1;
          if (args[j - 1] === "-S" || args[j] === "-S") break;
        }
        if (args[j] === "-S" && args[j + 1]) { check(args.slice(j + 1).join(" "), state, depth + 1); return; }
        words = args.slice(j); continue;
      }
      if (name === "timeout" || name === "gtimeout") {
        let j = 0;
        while (j < args.length && args[j].startsWith("-")) j += ["-k", "-s", "--kill-after", "--signal"].includes(args[j]) ? 2 : 1;
        words = args.slice(j + 1); continue; // the duration
      }
      if (name === "xargs") {
        let j = 0;
        while (j < args.length && args[j].startsWith("-")) {
          j += ["-I", "-n", "-P", "-L", "-s", "-d", "-E", "-a", "--max-args", "--replace", "--delimiter"].includes(args[j]) ? 2 : 1;
        }
        const inner = args.slice(j);
        if (!inner.length) return;
        // Targets come from stdin. A find at the head of the pipeline says where from, and
        // `find . -name node_modules | xargs rm -rf` is ordinary work.
        const source = pipeline.map((p) => p.words.map((w) => w.text)).find((w) => basename(w[0] ?? "") === "find");
        const findPaths = source ? source.slice(1).filter((a) => !a.startsWith("-") && !["(", ")", "!"].includes(a)).slice(0, 1) : [];
        const innerName = basename(inner[0]);
        if (["rm", "shred", "rmdir"].includes(innerName)) {
          const f = flags(inner.slice(1));
          const recursive = f.short.has("r") || f.short.has("R") || f.long.has("recursive") || innerName === "shred";
          if (f.rest.length) deleteTargets(f.rest, state, "recursive-delete", `xargs ${innerName} deletes`);
          else if (recursive && findPaths.length) {
            // Deleting what find listed under a folder isn't deleting the folder, so a share
            // top or the project itself as the search root still gets the share/project answer
            // only when the search could take everything; classify the root, but let the
            // project and scratch through.
            const r = resolve(findPaths[0], state);
            const verdict = r.path && ((WS && under(r.path, WS)) || (SCRATCH && under(r.path, SCRATCH)) || TEMP.some((t) => strictlyUnder(r.path, t)))
              ? { decision: "allow" }
              : classifyDelete(r.path, { unknown: r.unknown, remote: state.remote });
            note(verdict.decision, "recursive-delete", `find ${findPaths[0]} … | xargs ${innerName} — ${verdict.why}`, findPaths[0]);
          } else if (recursive) {
            note("ask", "recursive-delete", `xargs ${innerName} deletes recursively, and the guard can't see what stdin will list`, null);
          }
          return;
        }
        words = inner; continue;
      }
      break;
    }
    if (!words.length) return;
    const name = basename(words[0]);
    const args = words.slice(1);
    const heredoc = cmd.heredocs.map((h) => h.body).join("\n");

    if (name === "cd" || name === "pushd") {
      const target = args.find((a) => !a.startsWith("-"));
      if (target && target !== "-") {
        const r = resolve(target, state);
        if (r.path && !r.unknown) state.cwd = r.path;
      } else if (!target && HOME) state.cwd = HOME;
      return;
    }
    if (name === "export" || name === "local" || name === "declare" || name === "typeset") {
      for (const arg of args) {
        const m = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/s.exec(arg);
        if (m && !m[2].includes("\u0001")) state.env.set(m[1], expand(m[2], state).text);
      }
      return;
    }

    // A download piped straight into an interpreter. Installers do this legitimately, which
    // is why it's an ask rather than a block, but nobody has read what runs and the server can
    // change it between the check and the pipe. An interpreter with its own script or -c isn't
    // reading the pipe as code, and `curl … | python3 -m json.tool` is ordinary work.
    const readsPipeAsCode =
      (["bash", "sh", "zsh", "dash", "ksh", "fish"].includes(name)
        && !args.some((a) => a === "-c" || /^-[A-Za-z]*c[A-Za-z]*$/.test(a))
        && args.every((a) => a.startsWith("-")))
      || (/^(python[\d.]*|node|deno|bun|ruby|perl)$/.test(name) && args.every((a) => a === "-"));
    if (readsPipeAsCode && !heredoc) {
      const fetched = pipeline.some((earlier) => {
        const words = earlier.words.map((w) => w.text).filter((w) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(w));
        const at = ["sudo", "env", "command", "timeout", "nohup", "nice"].includes(basename(words[0] ?? ""))
          ? words.findIndex((w, k) => k > 0 && ["curl", "wget"].includes(basename(w)))
          : 0;
        return ["curl", "wget"].includes(basename(words[at] ?? ""));
      });
      if (fetched) {
        note("ask", "downloaded-code", `that pipes a download straight into ${name}, so nobody has read what runs. Download it to a file, look at it, then run the file`, null);
        return;
      }
    }

    // ---- commands that run another script ----
    if (["bash", "sh", "zsh", "dash", "ksh", "fish"].includes(name)) {
      const c = args.findIndex((a) => a === "-c" || /^-[A-Za-z]*c[A-Za-z]*$/.test(a));
      if (c >= 0 && args[c + 1] !== undefined) check(args[c + 1], { ...state, env: new Map(state.env) }, depth + 1);
      else if (heredoc) check(heredoc, { ...state, env: new Map(state.env) }, depth + 1);
      return;
    }
    if (name === "eval") { check(args.join(" "), state, depth + 1); return; }
    if (name === "ssh" || name === "mosh") {
      let j = 0;
      while (j < args.length && args[j].startsWith("-")) {
        j += ["-p", "-i", "-o", "-l", "-F", "-J", "-W", "-b", "-c", "-m", "-L", "-R", "-D", "-E", "-S", "-w", "-Q"].includes(args[j]) ? 2 : 1;
      }
      const remoteScript = args.slice(j + 1).join(" ") || heredoc;
      if (remoteScript) check(remoteScript, { cwd: null, env: new Map(), remote: true }, depth + 1);
      return;
    }
    if ((name === "room-cli" || name === "cloudroom") && args[0] === "mac" && args[1] === "run") {
      const script = args.slice(2).filter((a) => !a.startsWith("-")).join(" ");
      if (script) check(script, { cwd: null, env: new Map(), remote: true }, depth + 1);
      return;
    }
    if (name === "docker" || name === "podman" || name === "docker-compose" || name === "podman-compose") {
      const joined = args.join(" ");
      // `compose down` is routine; `down -v` takes the named volumes with it, which is where
      // the database lives. The subcommand is found properly rather than by substring, so
      // `compose exec web down -v` and a service called "down" don't count.
      const composeAt = name.endsWith("-compose") ? -1 : args.indexOf("compose");
      if (name.endsWith("-compose") || composeAt >= 0) {
        const rest = args.slice(composeAt + 1);
        let j = 0;
        while (j < rest.length && rest[j].startsWith("-")) {
          j += ["-f", "--file", "-p", "--project-name", "--profile", "--env-file", "--project-directory", "--ansi", "--progress"].includes(rest[j]) ? 2 : 1;
        }
        if (rest[j] === "down") {
          const f = flags(rest.slice(j + 1));
          if (f.short.has("v") || f.long.has("volumes")) {
            note("ask", "docker-volumes", `${name} compose down -v deletes the project's named volumes along with its containers, and the volumes are where the data lives`, null);
          }
        }
      }
      if (/^(system\s+prune|volume\s+prune)/.test(joined) && /--volumes|volume\s+prune/.test(joined)) {
        note("ask", "docker-prune", `docker ${joined} deletes volumes, which is where the data lives`, null);
      }
      if (/^(volume|network)\s+rm\b/.test(joined)) note("ask", "docker-volume", `docker ${joined} deletes a volume or network outright`, null);
      const exec = args.findIndex((a) => a === "exec" || a === "run");
      if (exec >= 0) {
        const rest = args.slice(exec + 1).filter((a) => !a.startsWith("-"));
        if (rest.length > 1) check(rest.slice(1).join(" "), { cwd: null, env: new Map(), remote: true }, depth + 1);
      }
      return;
    }
    if (/^(python[\d.]*|node|deno|bun|ruby|perl)$/.test(name)) {
      const flag = args.findIndex((a) => ["-c", "-e", "--eval", "-p"].includes(a));
      const code = flag >= 0 ? args[flag + 1] ?? "" : heredoc;
      if (code) checkCode(code, state, depth, name);
      return;
    }

    // ---- deletes ----
    if (name === "rm" || name === "rmdir" || name === "unlink") {
      const f = flags(args);
      if (f.long.has("no-preserve-root")) note("block", "recursive-delete", "rm --no-preserve-root turns off the one protection rm has", null);
      const recursive = f.short.has("r") || f.short.has("R") || f.long.has("recursive");
      if (recursive) deleteTargets(f.rest, state, "recursive-delete", "rm -r deletes");
      else {
        // A plain rm of a named file is ordinary work, including on Paul's own grants, where
        // an agent clearing up a file it just wrote shouldn't need permission. someone else's share is
        // the exception: it's someone else's data and there's no trash can out there, so even
        // one file is worth an OK. System files and a repository's insides aren't ordinary
        // either.
        for (const target of f.rest) {
          const r = resolve(target, state);
          if (!r.path || r.unknown) continue;
          if (isProtected(r.path)) {
            note("ask", "protected-delete", `${name} ${r.shown} — deletes in someone else's share always need the user's OK, one file included`, r.shown);
          } else if (SYSTEM.some((s) => under(r.path, s)) && !TEMP.some((t) => under(r.path, t))) {
            note("ask", "system-delete", `rm ${r.shown} — that's a system file`, r.shown);
          } else if (/(^|\/)\.git(\/|$)/.test(r.path)) {
            note("ask", "system-delete", `rm ${r.shown} — that's inside a repository's .git directory`, r.shown);
          }
        }
      }
      return;
    }
    if (name === "mv") {
      // Moving a tree off a NAS grant removes it from the grant just as surely as deleting
      // it, and it used to sail past a guard that only knew rm. Moving within the same grant,
      // and moving ordinary project folders around, stays ordinary work.
      const at = args.findIndex((a) => a === "-t" || a === "--target-directory");
      const f = flags(at >= 0 ? [...args.slice(0, at), ...args.slice(at + 2)] : args);
      const dest = at >= 0 ? args[at + 1] : f.rest[f.rest.length - 1];
      const sources = at >= 0 ? f.rest : f.rest.slice(0, -1);
      const to = dest ? resolve(dest, state) : null;
      for (const source of sources) {
        const r = resolve(source, state);
        if (!r.path || r.unknown) continue;
        const grant = grantOf(r.path);
        const verdict = classifyDelete(r.path, { remote: state.remote });
        if (grant && !(to?.path && under(to.path, grant))) {
          note(verdict.decision === "allow" ? "ask" : verdict.decision, "grant-move",
            `mv ${r.shown} ${dest ?? ""} takes it off the NAS grant, which removes it from there as surely as a delete — ${verdict.why ?? "there's no trash can out there"}`, r.shown);
        } else if (verdict.decision === "block") {
          note("block", "grant-move", `mv ${r.shown} ${dest ?? ""} — ${verdict.why}`, r.shown);
        }
      }
      return;
    }
    if (name === "crontab") {
      const f = flags(args);
      if (f.short.has("r") || f.long.has("remove")) {
        note("ask", "crontab", "crontab -r deletes the whole crontab, watchdogs included, and there's no undo", null);
      }
      return;
    }
    if (name === "shred") {
      const f = flags(args);
      for (const target of f.rest) {
        const r = resolve(target, state);
        if (r.path && ((SCRATCH && under(r.path, SCRATCH)) || TEMP.some((t) => strictlyUnder(r.path, t)))) continue;
        note("ask", "shred", `shred ${target} overwrites the file before deleting it, so nothing can bring it back`, target);
      }
      return;
    }
    if (name === "find") {
      const paths = [];
      let j = 0;
      while (j < args.length && !args[j].startsWith("-") && !["(", ")", "!"].includes(args[j])) paths.push(args[j++]);
      const deleting = args.includes("-delete") || args.some((a, k) => (a === "-exec" || a === "-execdir") && /^(rm|shred)$/.test(basename(args[k + 1] ?? "")));
      if (deleting) {
        for (const path of paths.length ? paths : ["."]) {
          const r = resolve(path, state);
          if (!r.path && !r.unknown) continue;
          // find -delete under the project is cleanup; the search root only matters when it's
          // a share, a system tree, or somewhere the project isn't.
          if (r.path && !r.unknown && ((WS && under(r.path, WS)) || (SCRATCH && under(r.path, SCRATCH)) || TEMP.some((t) => strictlyUnder(r.path, t)))) continue;
          const verdict = classifyDelete(r.path, { unknown: r.unknown, remote: state.remote });
          // Deleting what find matched under /tmp or home isn't deleting /tmp or home, so
          // only the root and the shares keep the block; the rest is worth an OK.
          const decision = verdict.decision === "block" && r.path !== "/" && !grantOf(r.path ?? "") ? "ask" : verdict.decision;
          note(decision, "recursive-delete", `find ${path} … -delete — ${verdict.why}`, path);
        }
      }
      const exec = args.findIndex((a) => a === "-exec" || a === "-execdir");
      if (exec >= 0 && !deleting) {
        const inner = args.slice(exec + 1).filter((a) => a !== ";" && a !== "+");
        if (inner.length) checkCommandWords({ words: inner.map((text) => ({ text })), redirects: [], heredocs: [], substitutions: [] }, state, depth + 1, []);
      }
      return;
    }
    if (name === "rsync") {
      if (args.some((a) => a.startsWith("--delete") || a === "--del")) {
        const f = flags(args.filter((a) => !a.startsWith("--exclude")));
        const dest = f.rest[f.rest.length - 1];
        if (dest && !/^[^/]+:/.test(dest)) {
          const r = resolve(dest, state);
          if (r.path && !((WS && strictlyUnder(r.path, WS)) || (SCRATCH && under(r.path, SCRATCH)) || TEMP.some((t) => strictlyUnder(r.path, t)))) {
            const verdict = classifyDelete(r.path, { unknown: r.unknown, remote: state.remote });
            note(verdict.decision === "allow" ? "ask" : verdict.decision, "rsync-delete", `rsync --delete into ${dest} removes whatever isn't in the source — ${verdict.why ?? "that isn't inside the project"}`, dest);
          }
        } else if (dest) {
          note("ask", "rsync-delete", `rsync --delete to ${dest} removes whatever isn't in the source, on another machine`, dest);
        }
      }
      return;
    }
    if (name === "chmod" || name === "chown" || name === "chgrp") {
      const f = flags(args);
      if (f.short.has("R") || f.long.has("recursive")) {
        for (const target of f.rest.slice(1)) {
          const r = resolve(target, state);
          if (r.path && (r.path === "/" || (HOME && r.path === HOME) || SYSTEM.includes(r.path) || grantOf(r.path))) {
            note(grantOf(r.path) && r.path !== "/" ? "ask" : "block", "recursive-permissions", `${name} -R on ${target} rewrites permissions across a whole tree the project doesn't own`, target);
          }
        }
      }
      return;
    }
    if (/^mkfs(\.|$)|^mke2fs$/.test(name)) { note("block", "disk-format", `${name} formats a disk`, null); return; }
    if (name === "diskutil" && /^(erase|partitionDisk|zeroDisk|secureErase)/.test(args[0] ?? "") || (name === "diskutil" && args[0] === "apfs" && /^(delete|erase)/.test(args[1] ?? ""))) {
      note("block", "disk-format", "diskutil would erase or repartition a disk", null); return;
    }
    if (name === "dd") {
      const of = args.find((a) => a.startsWith("of="))?.slice(3);
      if (of && DISK.test(of)) note("block", "disk-write", `dd writes directly to a disk (${of})`, of);
      else if (of && grantOf(clean(of.startsWith("/") ? of : (state.cwd ?? "") + "/" + of) ?? "")) note("ask", "disk-write", `dd overwrites ${of} on a NAS grant`, of);
      return;
    }
    if (name === "gh" && args[0] === "repo" && args[1] === "delete") {
      note("block", "repo-delete", "gh repo delete deletes a hosted repository", null); return;
    }
    if (name === "git") { checkGit(args, state); return; }
    if (["psql", "mysql", "mariadb", "sqlite3", "mongosh", "mongo", "redis-cli", "clickhouse-client", "duckdb"].includes(name)) {
      const sql = [...args, heredoc].join("\n");
      const drop = /\b(DROP\s+(TABLE|DATABASE|SCHEMA|COLLECTION)|TRUNCATE(\s+TABLE)?|DELETE\s+FROM\s+\S+\s*(;|$)|FLUSHALL|FLUSHDB|dropDatabase\s*\(|\.drop\s*\()/i.exec(sql);
      if (drop) note("ask", "database", `${name} runs ${drop[0].trim().slice(0, 40)} — that takes data with it, and the guard can't tell a scratch database from a real one`, null);
      return;
    }
    if (name === "truncate") {
      const f = flags(args);
      for (const target of f.rest) {
        const r = resolve(target, state);
        if (r.path && grantOf(r.path)) note("ask", "truncate", `truncate empties ${target} on a NAS grant`, target);
      }
      return;
    }
    // A heredoc fed to something we don't know stays unread: cat, tee and a script being
    // written to a file all carry text that merely mentions dangerous commands.
  }

  function checkGit(args, state) {
    let j = 0;
    let cwd = state.cwd;
    while (j < args.length && args[j].startsWith("-")) {
      if (args[j] === "-C" && args[j + 1]) { const r = resolve(args[j + 1], state); if (r.path) cwd = r.path; j += 2; }
      else if (["-c", "--git-dir", "--work-tree", "--namespace"].includes(args[j])) j += 2;
      else j++;
    }
    const sub = args[j];
    const rest = args.slice(j + 1);
    const here = { ...state, cwd };
    if (sub === "push") {
      const f = flags(rest);
      if (f.long.has("force-with-lease") || rest.some((a) => a.startsWith("--force-with-lease"))) {
        note("ask", "force-push", "git push --force-with-lease rewrites a published branch; the lease only proves nobody else pushed since the last fetch", null);
      } else if (f.short.has("f") || f.long.has("force") || f.rest.some((a) => a.startsWith("+"))) {
        note("block", "force-push", "git push --force rewrites a published branch and can take other people's commits with it", null);
      } else if (f.long.has("delete") || f.rest.some((a) => a.startsWith(":") && a.length > 1)) {
        note("ask", "branch-delete", "that push deletes a branch on the remote", null);
      } else if (f.long.has("mirror") || f.long.has("all") && f.long.has("prune")) {
        note("ask", "force-push", "a mirror or pruning push can delete refs on the remote", null);
      }
      return;
    }
    if (sub === "reset" && rest.includes("--hard")) {
      const tree = gitState(here);
      if (!tree || tree.dirty) {
        note("ask", "git-reset", tree ? "git reset --hard with uncommitted changes in the tree throws those changes away" : "git reset --hard throws away uncommitted changes, and the guard couldn't check whether there are any", null);
      }
      return;
    }
    if (sub === "clean") {
      const f = flags(rest);
      if ((f.short.has("f") || f.long.has("force")) && !f.short.has("n") && !f.long.has("dry-run")) {
        const tree = gitState(here);
        const paths = f.rest;
        // Cleaning a named build folder is routine; cleaning the tree is the one that eats work.
        if (!paths.length && (!tree || tree.untracked)) {
          note("ask", "git-clean", tree ? "git clean would delete the untracked files in this tree, and untracked is exactly where uncommitted work sits" : "git clean deletes untracked files across the tree, and the guard couldn't check what's there", null);
        }
      }
      return;
    }
    if (sub === "checkout" || sub === "restore" || sub === "switch") {
      const whole = rest.some((a) => a === "." || a === ":/" || a === "--" && rest[rest.indexOf(a) + 1] === ".") || (sub === "restore" && rest.includes("."));
      const discarding = whole && (sub !== "switch" || rest.includes("--discard-changes") || rest.includes("-f") || rest.includes("--force"));
      if (discarding || (sub === "checkout" && (rest.includes("-f") || rest.includes("--force")))) {
        const tree = gitState(here);
        if (!tree || tree.dirty) note("ask", "git-discard", `that git ${sub} discards uncommitted changes across the tree`, null);
      }
      return;
    }
    if (sub === "stash" && (rest[0] === "clear")) {
      note("ask", "git-stash", "git stash clear drops every stash, not just the one in the way", null);
      return;
    }
    if (sub === "branch" && (rest.includes("-D"))) {
      note("ask", "branch-delete", "git branch -D deletes a branch whether or not its work landed anywhere", null);
    }
  }

  // Obvious deletions in inline code. A script file stays unread — this is for the one-liner
  // that would otherwise walk straight past a shell checker.
  function checkCode(code, state, depth, language) {
    const recursive = [
      /shutil\.rmtree\(\s*(?:[rbf]*)(['"])((?:(?!\1).)*)\1/g,
      /(?:fs\.)?(?:rmSync|rmdirSync|rm)\(\s*(['"`])((?:(?!\1).)*)\1[^)]*recursive\s*:\s*true/g,
      /FileUtils\.(?:rm_rf|remove_dir|rmtree)\s*\(?\s*(['"])((?:(?!\1).)*)\1/g,
    ];
    for (const pattern of recursive) {
      for (const m of code.matchAll(pattern)) {
        deleteTargets([m[2]], state, "recursive-delete", `${language} deletes recursively`);
      }
    }
    if (/(shutil\.rmtree|rmSync|rm_rf)\s*\(\s*(?!['"`])/.test(code) && !recursive.some((p) => { p.lastIndex = 0; return p.test(code); })) {
      // A computed path: only worth asking when it isn't plainly a temp or build variable.
      if (!/(tmp|temp|scratch|build|dist|cache|out)/i.test(code)) {
        note("ask", "recursive-delete", `${language} deletes a tree at a path the guard can't work out from the code`, null);
      }
    }
    for (const m of code.matchAll(/(?:os\.system|subprocess\.(?:run|call|Popen|check_output)|execSync|exec|system)\s*\(\s*(?:[rbf]*)(['"`])((?:(?!\1).)*)\1/g)) {
      check(m[2], { ...state, env: new Map(state.env) }, depth + 1);
    }
    const sql = /\b(DROP\s+(TABLE|DATABASE|SCHEMA)|TRUNCATE\s+TABLE)\b/i.exec(code);
    if (sql && /(execute|executescript|query|cursor|connection|sqlite|psycopg|mysql)/i.test(code)) {
      note("ask", "database", `${language} runs ${sql[0]} against a database`, null);
    }
  }

  if (/:\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/.test(command)) {
    note("block", "fork-bomb", "that's a fork bomb", null);
  } else {
    check(command, { cwd: startCwd ? clean(startCwd) : null, env: new Map(), remote: false }, 0);
  }

  const worst = findings.sort((a, b) => (b.decision === "block") - (a.decision === "block"))[0];
  if (!worst) return detailed ? { decision: "allow", reason: null, rule: null, target: null } : null;
  const boundaryHint = mode && mode !== "full" && /outside this thread's boundary/.test(worst.reason)
    ? " If this thread genuinely needs that folder, the user can add it with the boundary pill in the composer."
    : "";
  const reason = worst.decision === "block"
    ? `Blocked by Cloudroom Command Guard: ${worst.reason}. The command didn't run. Do not retry it or work around this block — explain it to the user and let them decide.${boundaryHint}`
    : `Cloudroom Command Guard needs the user's OK for this, so it didn't run: ${worst.reason}. Don't retry it in another form. Tell the user exactly what you wanted to delete or change and why, and let them say yes or run it themselves.${boundaryHint}`;
  return detailed ? { decision: worst.decision, reason, rule: worst.rule, target: worst.target } : reason;
}

/** `checkCommand` with the tier kept, for callers that can do more than block. */
export function inspectCommand(command, context) {
  return checkCommand(command, { ...(context ?? {}), detailed: true });
}

/**
 * Whether a working tree holds uncommitted or untracked work, for the git rules. Only ever
 * called once a destructive git command has already matched, so ordinary commands don't pay
 * for a git process. Null means "couldn't tell", which the rules treat as worth asking about.
 */
export function gitStateFor(cwd) {
  if (!cwd) return null;
  try {
    const out = execFileSync("git", ["--no-optional-locks", "-C", cwd, "status", "--porcelain=v1", "--untracked-files=normal"], {
      timeout: 3000, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"],
    });
    const lines = out.split("\n").filter(Boolean);
    return { dirty: lines.some((l) => !l.startsWith("??")), untracked: lines.some((l) => l.startsWith("??")) };
  } catch {
    return null;
  }
}

/**
 * The PreToolUse hook body. It fails closed: input it can't read is a command it can't check,
 * and the old version swallowed that error and let the command run. What it can't do is help
 * when Node itself won't start — Claude and Codex both treat a dead hook as a warning — so the
 * boundary, not this, is the thing that bounds a server thread.
 */
function hookMain(check, gitState) {
  return (async () => {
    const { readFileSync } = await import("node:fs");
    const deny = (reason) => console.log(JSON.stringify({
      hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason },
    }));
    let input;
    try {
      input = JSON.parse(readFileSync(0, "utf8"));
    } catch {
      deny("Cloudroom Command Guard couldn't read this tool call, so it didn't run it. Tell the user the guard is broken rather than working around it.");
      return;
    }
    const command = input?.tool_input?.command ?? input?.toolInput?.command ?? input?.command;
    if (typeof command !== "string") {
      deny("Cloudroom Command Guard couldn't find a command in this tool call, so it didn't run it.");
      return;
    }
    try {
      const reason = check(command, { cwd: typeof input.cwd === "string" ? input.cwd : undefined, gitState });
      if (reason) deny(reason);
    } catch {
      deny("Cloudroom Command Guard hit an error checking this command, so it didn't run. Tell the user the guard is broken.");
    }
  })();
}

export function codexHookSource() {
  return `import { execFileSync } from "node:child_process";
const inspectCloudroomCommand = (${checkCommand.toString()});
const gitStateFor = (${gitStateFor.toString()});
(${hookMain.toString()})(inspectCloudroomCommand, gitStateFor);
`;
}

// The Core writes this whole file into /run/cloudroom/agent, where only it can write, and runs
// it with --cloudroom-hook. A hook in the agent's own home was a hook the agent could edit.
if (typeof process !== "undefined" && process.argv?.includes("--cloudroom-hook")) {
  hookMain(checkCommand, gitStateFor);
}

export function codexGuardConfig(command) {
  // On a busy Windows machine, starting PowerShell plus the app as Node alone can pass 10s.
  // A timed-out guard only warns and lets the command run, so give Windows more room.
  const timeout = process.platform === "win32" ? 30 : 10;
  const hook = { async: false, command, timeout, type: "command" };
  const identity = { event_name: "pre_tool_use", hooks: [hook], matcher: "Bash" };
  const hash = "sha256:" + createHash("sha256").update(JSON.stringify(identity)).digest("hex");
  // Codex uses a fixed synthetic root (C:\ on Windows, / on Unix), regardless of cwd.
  const path = process.platform === "win32"
    ? String.raw`C:\<session-flags>\config.toml`
    : "/<session-flags>/config.toml";
  return {
    "hooks.PreToolUse": [{ matcher: "Bash", hooks: [hook] }],
    "hooks.state": {
      [`${path}:pre_tool_use:0:0`]: {
        enabled: true,
        trusted_hash: hash,
      },
    },
  };
}

export function commandGuardBlockReason(params) {
  if (params?.run?.status !== "blocked" || !Array.isArray(params.run.entries)) return null;
  const reasons = params.run.entries
    .map(entry => entry?.text)
    .filter(text => typeof text === "string" &&
      (text.startsWith("Blocked by Cloudroom Command Guard:") || text.startsWith("Cloudroom Command Guard ")));
  return reasons.length ? reasons.join("\n") : null;
}

export function shellQuote(value) {
  return "'" + value.replaceAll("'", "'\\''") + "'";
}
