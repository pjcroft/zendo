use super::command as child_command;
use crate::config::{Config, HarnessConfig};
use std::path::Path;
use tokio::process::Command;

pub(super) const SOURCE: &str = include_str!("command-guard.mjs");

pub(super) fn codex_command(config: &Config, profile: &HarnessConfig) -> Command {
    let mut command = guarded_command(config, profile, None);
    command.args(["app-server", "--listen", "stdio://"]);
    command
}

/// `settings` is Claude's settings JSON: the guard adds its hooks and passes the result as the one `--settings`.
pub(super) fn claude_command(config: &Config, profile: &HarnessConfig, settings: &str) -> Command {
    guarded_command(config, profile, Some(settings))
}

fn guarded_command(config: &Config, profile: &HarnessConfig, settings: Option<&str>) -> Command {
    let claude = settings.is_some();
    // Prepare as the agent account, then exec the harness: no persistent wrapper process.
    let prepare = format!(
        "{}\n{}",
        SOURCE,
        r#"
import { existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
// Core's own copy, where only Core can write (linux.rs helpers). The fallback is for a Core
// running without disk protection, in tests, where /run/cloudroom isn't ours to use.
let path = "/run/cloudroom/agent/command-guard.mjs";
let hookArgs = " --cloudroom-hook";
if (!existsSync(path)) {
  const directory = process.argv[1];
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const source = codexHookSource();
  path = join(directory, createHash("sha256").update(source).digest("hex") + ".mjs");
  const temporary = path + "." + process.pid;
  writeFileSync(temporary, source, { mode: 0o600 });
  renameSync(temporary, path);
  hookArgs = "";
}
// No `|| true`: a hook that can't run should be a visible failure, not a silent pass.
const command = shellQuote(process.execPath) + " " + shellQuote(path) + hookArgs;
const config = codexGuardConfig(command);
function toml(value) {
  if (Array.isArray(value)) return "[" + value.map(toml).join(",") + "]";
  if (typeof value === "object") return "{" + Object.entries(value).map(([key, val]) => JSON.stringify(key) + "=" + toml(val)).join(",") + "}";
  return JSON.stringify(value);
}
if (process.argv[2] === "claude") {
  const settings = JSON.parse(process.argv[3]);
  console.log(JSON.stringify({ ...settings, hooks: { ...settings.hooks, PreToolUse: [...(settings.hooks?.PreToolUse ?? []), ...config["hooks.PreToolUse"]] } }));
} else {
  console.log("hooks=" + toml({ PreToolUse: config["hooks.PreToolUse"], state: config["hooks.state"] }));
}
"#
    );
    let node = if cfg!(target_os = "macos") && Path::new("/opt/homebrew/bin/node").is_file() {
        "/opt/homebrew/bin/node"
    } else {
        "node"
    };
    let mut command = child_command(Path::new("/bin/sh"), config);
    if !claude {
        let method = super::codex_auth::selected(config);
        super::codex_auth::apply(&mut command, profile, method);
    }
    command
        .args(["-c", &format!("set -eu\n{}\n{}", super::codex_auth::PREPARE, "guard=$(\"$3\" --input-type=module -e \"$1\" \"$2\" \"$4\" \"$5\"); flag=$6; shift 6; exec \"$@\" \"$flag\" \"$guard\""), "cloudroom-command-guard"])
        .arg(prepare)
        .arg(profile.home.join("cloudroom-command-guard"))
        .arg(node)
        .arg(if claude { "claude" } else { "codex" })
        .arg(settings.unwrap_or(""))
        .arg(if claude { "--settings" } else { "-c" })
        .arg(&profile.binary);
    command
}

/// How long the checker gets. It parses one command and, at worst, asks git about one tree
/// (itself capped at three seconds), so this is generous for honest work and short enough that
/// a wedged Node can't hold a harness's receive path — and every record behind it — hostage.
const CHECK_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(8);

/// Runs the checker to completion or kills it at the deadline, whichever comes first. Stdin and
/// stdout ride their own threads because either pipe can fill while the other side isn't moving:
/// a long command into a Node that never reads, or a reason out of one that never exits.
fn run_checker(
    mut child: std::process::Child,
    input: String,
    timeout: std::time::Duration,
) -> Option<Vec<u8>> {
    use std::io::{Read, Write};
    let mut stdin = child.stdin.take()?;
    let writer = std::thread::spawn(move || {
        let _ = stdin.write_all(input.as_bytes());
    });
    let mut stdout = child.stdout.take()?;
    let reader = std::thread::spawn(move || {
        let mut out = Vec::new();
        let _ = stdout.read_to_end(&mut out);
        out
    });
    let deadline = std::time::Instant::now() + timeout;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Some(status),
            Ok(None) if std::time::Instant::now() < deadline => {
                std::thread::sleep(std::time::Duration::from_millis(5));
            }
            _ => {
                // The whole group, not just Node: a git the checker started inherits both
                // pipes, and killing Node alone left the reader waiting on git's own clock.
                // Callers spawn the checker in a group of its own.
                if let Ok(group) = i32::try_from(child.id()) {
                    unsafe extern "C" {
                        fn kill(pid: i32, signal: i32) -> i32;
                    }
                    // SAFETY: a plain signal to the process group this checker started in.
                    unsafe { kill(-group, 9) };
                }
                let _ = child.kill();
                let _ = child.wait();
                break None;
            }
        }
    };
    // The kill closed both pipes, so the threads end either way.
    let _ = writer.join();
    let out = reader.join().ok()?;
    status.filter(|status| status.success()).map(|_| out)
}

/// The checker, asked from Rust for a harness that gives us no hook of its own. ACP harnesses
/// send `session/request_permission` for the tools their own policy wants a say on, and the Core
/// used to answer allow_once to every one of them without looking. This looks.
///
/// It's a Node process per permission request, which is why it only runs when the request
/// actually carries a command — an edit or a fetch doesn't pay for it, and the boundary is what
/// bounds those anyway. This runs on the harness's receive path, so it carries a deadline: a
/// checker that won't run, or won't finish, returns the reason to refuse, not a pass and not a
/// hang.
pub(super) fn check_from_rust(command: &str, context: Option<&str>) -> Option<String> {
    let path = super::linux::command_guard_path();
    let mut child = if path.is_file() {
        let mut c = std::process::Command::new("node");
        c.arg(&path).arg("--cloudroom-hook");
        c
    } else {
        let mut c = std::process::Command::new("node");
        c.args(["--input-type=module", "-e", SOURCE, "--", "--cloudroom-hook"]);
        c
    };
    if let Some(context) = context {
        child.env("ZENDO_GUARD_CONTEXT", context);
    }
    {
        use std::os::unix::process::CommandExt;
        child.process_group(0);
    }
    child
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null());
    let refused = || {
        Some(
            "Cloudroom Command Guard couldn't check this command, so it didn't run. \
             Tell the user the guard is broken rather than working around it."
                .to_owned(),
        )
    };
    let Ok(child) = child.spawn() else { return refused() };
    let input = serde_json::json!({"tool_input": {"command": command}}).to_string();
    let Some(output) = run_checker(child, input, CHECK_TIMEOUT) else { return refused() };
    let text = String::from_utf8_lossy(&output);
    let text = text.trim();
    if text.is_empty() {
        return None;
    }
    match serde_json::from_str::<serde_json::Value>(text) {
        Ok(value) => value["hookSpecificOutput"]["permissionDecisionReason"]
            .as_str()
            .map(str::to_owned)
            .or_else(refused),
        Err(_) => refused(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::{Command, Stdio};
    use std::time::{Duration, Instant};

    fn spawn(script: &str) -> std::process::Child {
        use std::os::unix::process::CommandExt;
        let mut command = Command::new("sh");
        command.process_group(0);
        command
            .args(["-c", script])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .unwrap()
    }

    /// The guard sits on a harness's receive path, so a wedged checker used to stop every
    /// record behind it. It gets killed at the deadline and the command is refused.
    #[test]
    fn a_wedged_checker_is_killed_at_the_deadline() {
        let started = Instant::now();
        assert!(run_checker(spawn("sleep 30"), "{}".into(), Duration::from_millis(150)).is_none());
        assert!(started.elapsed() < Duration::from_secs(5), "{:?}", started.elapsed());
        // A checker that never reads stdin can't block the write either, however long the command.
        let started = Instant::now();
        assert!(run_checker(spawn("sleep 30"), "x".repeat(1_000_000), Duration::from_millis(150)).is_none());
        assert!(started.elapsed() < Duration::from_secs(5), "{:?}", started.elapsed());
    }

    #[test]
    fn a_working_checker_answers_and_a_crashing_one_refuses() {
        assert_eq!(
            run_checker(spawn("cat"), "hello".into(), Duration::from_secs(5)).unwrap(),
            b"hello"
        );
        assert!(run_checker(spawn("exit 3"), "{}".into(), Duration::from_secs(5)).is_none());
    }
}
