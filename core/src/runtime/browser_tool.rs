//! The one core browser, offered to every harness as a real tool.
//!
//! Until build 57 no harness had a browser tool at all: Claude and Pi saw
//! skill files, cloud Antigravity wasn't even guaranteed those, and the
//! thread that succeeded on 2026-12-18 did it by hand-rolling control
//! calls against a Chrome it had launched itself. The tool lives at
//! `/usr/local/bin/warroom-browser` on a host that has the browser service
//! (that service isn't in this repository — see the README); its presence is the switch,
//! so a cloud sandbox without the service simply doesn't offer it.
//!
//! One MCP stdio server covers Claude Code, Codex and every ACP harness
//! (Antigravity, Cursor, OpenCode, Devin, Droid, Hermes, Kimi, fx,
//! OpenClaw, Agent Zero — they all attach through `cursor::attach`). Pi
//! has no MCP, so its extension registers the same tools against the same
//! program's CLI. Tool calls land in the thread as ordinary tool activity
//! rows, which is how Paul sees a thread reading the browser.
//!
//! Guard note: the tool talks to 127.0.0.1:9222 and starts one systemd
//! unit. It never touches the browser profile on disk, so a Landlock
//! filesystem boundary can deny the profile outright and this still works,
//! as long as the harness can exec the tool and reach loopback.

use serde_json::{Value, json};
use std::path::Path;

pub(super) const TOOL: &str = "/usr/local/bin/warroom-browser";

pub(super) fn available() -> bool {
    Path::new(TOOL).exists()
}

/// ACP `mcpServers` entry. Stdio servers are the one kind every ACP agent
/// must accept, which is why the tool is stdio rather than HTTP.
pub(super) fn acp_server() -> Value {
    json!({"name": "warroom-browser", "command": TOOL, "args": ["mcp"], "env": []})
}

/// Add the browser to an ACP session's params, when this host has it and
/// the harness didn't already name a server of its own by that name.
/// Says whether this call added it, so the attach can retry without it.
pub(super) fn offer_acp(params: &mut Value) -> bool {
    if !available() {
        return false;
    }
    let Some(servers) = params.get_mut("mcpServers").and_then(Value::as_array_mut) else {
        return false;
    };
    if servers.iter().any(|s| s["name"] == "warroom-browser") {
        return false;
    }
    servers.push(acp_server());
    true
}

/// Take the browser back out of params `offer_acp` added it to, leaving
/// every server the harness named itself.
pub(super) fn withdraw_acp(params: &mut Value) {
    if let Some(servers) = params.get_mut("mcpServers").and_then(Value::as_array_mut) {
        servers.retain(|s| s["name"] != "warroom-browser");
    }
}

/// Claude Code's `--mcp-config`, the SDK cloudroom server plus the browser
/// when this host has one.
pub(super) fn claude_mcp_config() -> String {
    if available() {
        json!({"mcpServers": {
            "cloudroom": {"type": "sdk", "name": "cloudroom"},
            "warroom-browser": {"type": "stdio", "command": TOOL, "args": ["mcp"]},
        }})
        .to_string()
    } else {
        r#"{"mcpServers":{"cloudroom":{"type":"sdk","name":"cloudroom"}}}"#.to_owned()
    }
}

/// Codex takes MCP servers through its config table.
pub(super) fn offer_codex(params: &mut Value) {
    if available() {
        params["config"]["mcp_servers.warroom-browser"] =
            json!({"command": TOOL, "args": ["mcp"]});
    }
}
