//! OpenCode over ACP (ADR 0172). Reuses the Cursor ACP protocol; OpenCode keeps its sessions in its own SQLite file.
use super::{Handle, Model, Resume, command as child_command, cursor};
use crate::config::{Config, HarnessConfig};
use serde_json::{Value, json};
use std::{io, path::Path};
use tokio::process::Command;

pub(super) const OPENCODE: cursor::Flavor = cursor::Flavor {
    harness: "opencode",
    name: "OpenCode",
    native_path: |home, _| home.join(DATABASE),
    valid_id,
    capture: false,
    notices: &[],
    replay: true,
    explain_stops: true,
    empty_turn: None,
    cumulative_text: false,
};
const DATABASE: &str = "opencode.db";
/// Cloudroom levels for OpenCode; each model offers its own subset of efforts.
pub const REASONING_LEVELS: &[&str] = &["none", "low", "medium", "high", "xhigh", "max"];

/// OpenCode's efforts for a Cloudroom level, in the order Local threads try them (provider-bridge-acp).
fn efforts(level: &str) -> Vec<&str> {
    match level {
        "low" => vec!["low", "minimal"],
        "max" => vec!["max", "xhigh"],
        _ => vec![level],
    }
}

fn invalid(message: String) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidInput, message)
}

pub(super) fn command(config: &Config, profile: &HarnessConfig) -> io::Result<Command> {
    let mut command = base(config, profile)?;
    command.arg("acp");
    Ok(command)
}

fn base(config: &Config, profile: &HarnessConfig) -> io::Result<Command> {
    let home = config.account_home.join(".local/share/opencode");
    if profile.home.canonicalize()? != home.canonicalize()? {
        return Err(invalid(
            "OpenCode home must belong to the configured agent account".into(),
        ));
    }
    let mut command = child_command(&profile.binary, config);
    // The image pins the OpenCode version. OpenCode 2's question tool ends the turn over ACP, and
    // Cloudroom asks in plain chat (ADR 0108). OpenCode 1 and 2 both read this config.
    command.env("OPENCODE_DISABLE_AUTOUPDATE", "1").env(
        "OPENCODE_CONFIG_CONTENT",
        r#"{"autoupdate":false,"permission":{"question":"deny"}}"#,
    );
    Ok(command)
}

/// Teleport: OpenCode resumes only sessions in its own database, so the exported session is imported
/// from the cloud folder, which also rebinds it to that folder. OpenCode 1 re-imports add only new messages.
/// `staged` is Core's own verified copy of `export`, which sits where the agent can write.
pub async fn import(
    config: &Config,
    profile: &HarnessConfig,
    export: &str,
    staged: &Path,
    cwd: &Path,
    storage: &crate::workspace::storage::Guard,
) -> io::Result<String> {
    // OpenCode 2 moved import under `session` (#2686); `--standalone` runs it on a private server that exits with it,
    // not on a background service left running. An unreadable version runs OpenCode 1's.
    let version = run(config, profile, cwd, storage, vec!["--version"])
        .await
        .unwrap_or_default()
        .0;
    let session = |action| match major(&String::from_utf8_lossy(&version)) {
        Some(2..) => vec!["session", action, "--standalone"],
        _ => vec![action],
    };
    let (_, stderr) = run(
        config,
        profile,
        cwd,
        storage,
        [session("import"), vec![export]].concat(),
    )
    .await?;
    // OpenCode 2 keeps a session it already has instead of adding its new messages. Only a copy with the same
    // messages, as a retried move leaves, counts as imported; resuming an older one would lose turns. Any doubt refuses.
    if String::from_utf8_lossy(&stderr).contains("Session already exists") {
        let same = async {
            use std::io::Read;
            let mut bytes = Vec::new();
            std::fs::File::open(staged)?
                .take(OUTPUT_LIMIT + 1)
                .read_to_end(&mut bytes)?;
            let incoming: Value = serde_json::from_slice(&bytes)?;
            let id = incoming["info"]["id"].as_str().filter(|id| valid_id(id));
            let id = id.ok_or_else(|| invalid("OpenCode export has no valid session ID".into()))?;
            let local: Value = serde_json::from_slice(
                &run(
                    config,
                    profile,
                    cwd,
                    storage,
                    [session("export"), vec![id]].concat(),
                )
                .await?
                .0,
            )?;
            Ok::<_, io::Error>(
                local["messages"].is_array() && local["messages"] == incoming["messages"],
            )
        };
        if !same.await.unwrap_or(false) {
            return Err(io::Error::other(
                "OpenCode already has an older copy of this session",
            ));
        }
    }
    Ok(profile.home.join(DATABASE).to_string_lossy().into_owned())
}

/// Bytes read from an OpenCode command's output or a staged export.
const OUTPUT_LIMIT: u64 = 64 << 20;

/// Runs OpenCode through the storage guard, as every agent command, and returns its stdout and stderr, each up to
/// `OUTPUT_LIMIT`. A non-zero exit or longer output fails.
async fn run(
    config: &Config,
    profile: &HarnessConfig,
    cwd: &Path,
    storage: &crate::workspace::storage::Guard,
    args: Vec<&str>,
) -> io::Result<(Vec<u8>, Vec<u8>)> {
    use tokio::io::AsyncReadExt;
    let mut command = base(config, profile)?;
    command
        .current_dir(cwd)
        .stdin(std::process::Stdio::null())
        .args(args);
    let (mut child, _workload) = storage.spawn_writer(&mut command)?;
    let (mut out, mut err) = (Vec::new(), Vec::new());
    let (stdout, stderr) = (child.stdout.take(), child.stderr.take());
    let status = tokio::time::timeout(std::time::Duration::from_secs(60), async {
        if let (Some(stdout), Some(stderr)) = (stdout, stderr) {
            // Each pipe closes as soon as its read ends, so output past the cap can't block OpenCode until the timeout.
            async fn read(
                pipe: impl tokio::io::AsyncRead + Unpin,
                buf: &mut Vec<u8>,
            ) -> io::Result<usize> {
                pipe.take(OUTPUT_LIMIT + 1).read_to_end(buf).await
            }
            tokio::try_join!(read(stdout, &mut out), read(stderr, &mut err))?;
        }
        child.wait().await
    })
    .await
    .map_err(|_| io::Error::other("OpenCode session import timed out"))??;
    if !status.success() || out.len() as u64 > OUTPUT_LIMIT || err.len() as u64 > OUTPUT_LIMIT {
        return Err(io::Error::other(format!(
            "OpenCode session import failed: {}",
            String::from_utf8_lossy(&err[..err.len().min(4096)]).trim()
        )));
    }
    Ok((out, err))
}

/// The major version in `opencode --version` output: "1.19.6" or "opencode v2.3.0".
fn major(version: &str) -> Option<u32> {
    version
        .split(|c: char| !c.is_ascii_digit() && c != '.')
        .find(|token| token.contains('.'))?
        .split('.')
        .next()?
        .parse()
        .ok()
}

/// Lists configured OpenCode models without creating a session in OpenCode's database.
pub(crate) async fn list_models(
    config: &Config,
    storage: &crate::workspace::storage::Guard,
) -> io::Result<Vec<Model>> {
    let profile = config
        .harnesses
        .get(&super::Kind::OpenCode)
        .ok_or_else(|| io::Error::other("OpenCode is not configured"))?;
    let mut command = base(config, profile)?;
    command
        .current_dir(&config.account_home)
        .stdin(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .arg("models");
    let (child, _workload) = storage.spawn_writer(&mut command)?;
    let output = tokio::time::timeout(std::time::Duration::from_secs(30), child.wait_with_output())
        .await
        .map_err(|_| io::Error::new(io::ErrorKind::TimedOut, "OpenCode model list timed out"))??;
    if !output.status.success() {
        return Err(io::Error::other("OpenCode model list unavailable"));
    }
    let models = parse_models(&String::from_utf8_lossy(&output.stdout));
    if models.is_empty() {
        return Err(io::Error::other("OpenCode model list is empty"));
    }
    Ok(models)
}

fn parse_models(stdout: &str) -> Vec<Model> {
    stdout
        .lines()
        .map(str::trim)
        .filter(|line| {
            !line.is_empty() && line.contains('/') && !line.contains(char::is_whitespace)
        })
        .map(|model| Model {
            model: model.to_owned(),
            reasoning_levels: REASONING_LEVELS
                .iter()
                .map(|level| (*level).to_owned())
                .collect(),
            service_tiers: Vec::new(),
        })
        .collect()
}

fn unavailable_model_message(requested: &str, offered: &[&str]) -> String {
    if let Some((_, suffix)) = requested.split_once('/') {
        let mut alternatives: Vec<&str> = offered
            .iter()
            .copied()
            .filter(|candidate| {
                candidate
                    .split_once('/')
                    .is_some_and(|(_, model)| model == suffix)
            })
            .collect();
        alternatives.truncate(4);
        if !alternatives.is_empty() {
            return format!(
                "OpenCode model {requested} is unavailable in Cloud. Available under another provider: {}. Or sign in to its provider on your computer with `opencode auth login`, add it to ~/.config/opencode/opencode.json (or opencode.jsonc), or add its API key in Settings → Cloud environment.",
                alternatives.join(", ")
            );
        }
    }
    let mut providers: Vec<&str> = Vec::new();
    for candidate in offered {
        if let Some((provider, _)) = candidate.split_once('/')
            && !providers.contains(&provider)
        {
            providers.push(provider);
            if providers.len() == 6 {
                break;
            }
        }
    }
    let context = if providers.is_empty() {
        " (no OpenCode models are available in Cloud)".to_owned()
    } else {
        format!(" (Cloud has providers: {})", providers.join(", "))
    };
    format!(
        "OpenCode model {requested} is unavailable in Cloud{context}. On your computer, sign in to its provider with `opencode auth login`, or add the provider to ~/.config/opencode/opencode.json (or opencode.jsonc); Zendo copies both to Cloud. A provider on your computer's localhost can't be reached from Cloud. Provider keys set only as shell variables are not copied; add them in Settings → Cloud environment."
    )
}

pub(super) async fn start(handle: &Handle) -> io::Result<String> {
    let (id, mut session) = cursor::open(handle, "OpenCode").await?;
    let requested = handle.profile.model.as_str();
    if requested != "default" && cursor::option_value(&session, "model") != Some(requested) {
        let available = choices(&session, "model");
        if !available.contains(&requested) {
            return Err(invalid(unavailable_model_message(requested, &available)));
        }
        session = set(handle, &id, "model", requested).await?;
    }
    // Like Local threads, a model without this effort keeps OpenCode's default (ADR 0133).
    let offered = choices(&session, "effort");
    if let Some(effort) = handle
        .reasoning
        .as_deref()
        .and_then(|reasoning| efforts(reasoning).into_iter().find(|e| offered.contains(e)))
        && cursor::option_value(&session, "effort") != Some(effort)
    {
        // OpenCode can reply before the effort applies, so like Local threads, don't require a confirmation.
        handle
            .call(
                "session/set_config_option",
                json!({"sessionId":id,"configId":"effort","value":effort}),
            )
            .await?;
    }
    Ok(id)
}

async fn set(handle: &Handle, id: &str, option: &str, value: &str) -> io::Result<Value> {
    let result = handle
        .call(
            "session/set_config_option",
            json!({"sessionId":id,"configId":option,"value":value}),
        )
        .await?;
    if cursor::option_value(&result, option) != Some(value) {
        return Err(io::Error::other(format!(
            "OpenCode did not confirm {option} {value}"
        )));
    }
    Ok(result)
}

fn session_option<'a>(session: &'a Value, name: &str) -> Option<&'a Value> {
    session["configOptions"]
        .as_array()?
        .iter()
        .find(|option| option["id"] == name)
}

fn choices<'a>(session: &'a Value, name: &str) -> Vec<&'a str> {
    session_option(session, name)
        .and_then(|option| option["options"].as_array())
        .map(|options| options.iter().filter_map(|o| o["value"].as_str()).collect())
        .unwrap_or_default()
}

pub(super) fn validate(
    profile: &HarnessConfig,
    saved: &Resume,
    identity: super::files::Identity,
) -> io::Result<()> {
    if !valid_id(&saved.id) || saved.path != profile.home.join(DATABASE) {
        return Err(io::Error::other(
            "OpenCode native path does not match its session",
        ));
    }
    let file = super::files::open(&profile.home, Path::new(&saved.path), identity)?;
    if file.metadata()?.len() == 0 {
        return Err(io::Error::new(
            io::ErrorKind::NotFound,
            "OpenCode session store is empty",
        ));
    }
    Ok(())
}

/// What this session has spent, from OpenCode's own database, or None when Core can't say.
///
/// OpenCode's ACP `usage_update` carries a context size and a cost and nothing else — every one in
/// the server's journal is `{"used":33469,"size":1048576,"cost":{"amount":0}}` — so the database is the
/// only exact source, and without it a free-model gate looked unmeasured and got charged an assumed
/// third of its ceiling. Each assistant message there keeps the counts for one model call, and the
/// session's totals are their sum; the server's run 26 Tester sums to 35,507 new input, 460,544 cache
/// reads and 2,094 output across 17 calls, which is the audit's number to the token.
///
/// Input is new input, with cache reads and writes outside it. Reasoning is the trap: unlike
/// Antigravity, OpenCode keeps it *outside* output, and input + output + reasoning + cache is exactly
/// the message's own `total` in all 311 counted messages warroom held on 2026-12-19 (111 of them had
/// reasoning, and leaving it out is what made those totals look wrong). Providers bill reasoning as
/// output, so it's added to output here; the weighted charge downstream would otherwise let a model
/// think for free. Compaction messages count too, because they aren't free either, and so do the child
/// sessions a task tool spawns under this one — that's work this session caused, the way Claude's
/// `modelUsage` already includes its subagents. The walk follows `parent_id` from this session alone,
/// so no other thread's work can reach these totals.
///
/// The read runs as the agent, through Python's own SQLite. Core's account can't open the file anyway
/// (the agent's home is private and the database is 0600, and a WAL database needs its `-shm` as
/// well), and Core already depends on `python3` to open agent files, so this adds no crate and no
/// `sqlite3` binary to what's needed on the box. Every failure — no Python, no database, a schema a
/// newer OpenCode changed, a locked file, a slow disk — is silence, never an error: a turn that did
/// the work must not fail because its accounting couldn't be read, and an unmeasured turn is honest where
/// an invented count wouldn't be.
pub(super) async fn usage(handle: &Handle) -> Option<Value> {
    let session = handle.native().ok().filter(|id| valid_id(id))?;
    let database = handle.profile.home.join(DATABASE);
    let messages = read_messages(&database, &session, handle.file_identity).await?;
    let context = handle.process.progress.borrow().last_usage["contextUsage"].clone();
    totals(&messages, &session, context)
}

/// One model call's counts, as OpenCode saved them, normalised to Core's four fields.
fn counts(message: &Value) -> [u64; 4] {
    let tokens = &message["tokens"];
    let count = |value: &Value| value.as_u64().unwrap_or(0);
    [
        count(&tokens["input"]),
        count(&tokens["cache"]["read"]),
        count(&tokens["cache"]["write"]),
        count(&tokens["output"]).saturating_add(count(&tokens["reasoning"])),
    ]
}

/// Session totals from its messages, in the shape every other harness reports. None when nothing was
/// counted: a session whose only calls errored before a reply holds zeroed messages, and zeroes would
/// read as free work rather than as silence.
fn totals(messages: &[Value], session: &str, context: Value) -> Option<Value> {
    let mut total = [0u64; 4];
    let mut cost = 0.0f64;
    let mut last = [0u64; 4];
    for message in messages {
        let counts = counts(message);
        if counts.iter().all(|count| *count == 0) {
            continue;
        }
        for (total, count) in total.iter_mut().zip(counts) {
            *total = total.saturating_add(count);
        }
        cost += message["cost"].as_f64().filter(|cost| cost.is_finite()).unwrap_or(0.0);
        last = counts;
    }
    if total.iter().all(|count| *count == 0) {
        return None;
    }
    let fields = |counts: [u64; 4], whole: &str| {
        json!({"input":counts[0],"cacheRead":counts[1],"cacheWrite":counts[2],"output":counts[3],
            whole: counts.iter().fold(0u64, |sum, count| sum.saturating_add(*count))})
    };
    let mut usage = json!({"sessionId":session,"tokens":fields(total, "total"),
        "lastUsage":fields(last, "totalTokens")});
    // The context size is the one thing ACP did tell us, and the GUI wants it beside the breakdown.
    if !context.is_null() {
        usage["contextUsage"] = context;
    }
    if cost > 0.0 {
        usage["estimated_cost_usd"] = json!(cost);
    }
    Some(usage)
}

/// The token counts of every message in this session and the sessions under it, oldest first. Only the
/// counts and the cost come back: message rows sit beside credentials in that database, and Core has
/// no business reading a transcript to add up a bill.
async fn read_messages(
    database: &Path,
    session: &str,
    identity: super::files::Identity,
) -> Option<Vec<Value>> {
    const READER: &str = r#"
import json, sqlite3, sys, urllib.parse
path, session = sys.argv[1], sys.argv[2]
db = sqlite3.connect("file:" + urllib.parse.quote(path) + "?mode=ro", uri=True, timeout=5)
try:
    ids = [row[0] for row in db.execute(
        "with recursive tree(id) as (select ? union "
        "select s.id from session s join tree on s.parent_id = tree.id) select id from tree",
        (session,))]
except sqlite3.Error:
    ids = [session]
out = []
marks = ",".join("?" * len(ids))
for (data,) in db.execute(
        f"select data from message where session_id in ({marks}) order by time_created, id", ids):
    try:
        message = json.loads(data)
    except (ValueError, TypeError):
        continue
    if isinstance(message, dict) and isinstance(message.get("tokens"), dict):
        out.append({"tokens": message["tokens"], "cost": message.get("cost")})
print(json.dumps(out))
"#;
    let mut command = Command::new("python3");
    command
        .env_clear()
        .env("PATH", "/usr/local/bin:/usr/bin:/bin")
        .current_dir("/")
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null())
        .kill_on_drop(true)
        .args(["-I", "-c", READER])
        .arg(database)
        .arg(session);
    if let Some((uid, gid)) = identity {
        super::linux::as_agent(&mut command, uid, gid, None, true).ok()?;
    }
    // A result poll shouldn't hang on a busy database; the next one can read it.
    let output = tokio::time::timeout(std::time::Duration::from_secs(10), command.output())
        .await
        .ok()?
        .ok()?;
    if !output.status.success() {
        return None;
    }
    serde_json::from_slice::<Vec<Value>>(&output.stdout).ok()
}

/// OpenCode session IDs look like `ses_` and 26 letters or digits.
fn valid_id(id: &str) -> bool {
    id.strip_prefix("ses_")
        .is_some_and(|rest| rest.len() == 26 && rest.bytes().all(|b| b.is_ascii_alphanumeric()))
}

#[cfg(test)]
#[test]
fn reads_the_major_version_opencode_prints() {
    assert_eq!(major("opencode v2.3.0\n"), Some(2));
    assert_eq!(major("1.19.6\n"), Some(1));
    assert_eq!(major(""), None);
}

#[cfg(test)]
mod usage_tests {
    use super::{read_messages, totals};
    use serde_json::{Value, json};

    fn call(input: u64, output: u64, reasoning: u64, read: u64) -> Value {
        json!({"tokens":{"total":input + output + reasoning + read,"input":input,"output":output,
            "reasoning":reasoning,"cache":{"write":0,"read":read}},"cost":0})
    }

    /// Run 26's Tester, all 17 model calls as OpenCode saved them (ses_d6f0ff3a6ffeggwJzycurZq2yj).
    /// It was charged an assumed third of a ceiling; the work was 92,031 weighted tokens.
    #[test]
    fn the_tester_sums_to_the_audits_numbers() {
        let messages: Vec<Value> = [
            (19_950, 105, 0), (7_320, 158, 19_712), (671, 77, 26_880), (271, 83, 27_392),
            (306, 230, 27_648), (329, 118, 27_904), (486, 344, 28_160), (1_175, 106, 28_416),
            (287, 29, 29_440), (191, 67, 29_696), (275, 29, 29_696), (175, 29, 29_952),
            (219, 29, 29_952), (1_578, 84, 29_952), (174, 48, 31_488), (1_399, 92, 31_488),
            (701, 466, 32_768),
        ]
        .into_iter()
        .map(|(input, output, read)| call(input, output, 0, read))
        .collect();
        let context = json!({"tokens":33_469,"contextWindow":1_048_576});
        let usage = totals(&messages, "ses_d6f0ff3a6ffeggwJzycurZq2yj", context.clone()).unwrap();
        assert_eq!(
            usage["tokens"],
            json!({"input":35_507,"cacheRead":460_544,"cacheWrite":0,"output":2_094,"total":498_145})
        );
        assert_eq!(usage["contextUsage"], context);
        assert_eq!(usage["lastUsage"]["input"], 701);
        // A free model has no cost to report, and inventing one would be worse than saying nothing.
        assert!(usage.get("estimated_cost_usd").is_none());
        let weighted: f64 = 35_507.0 + 0.1 * 460_544.0 + 5.0 * 2_094.0;
        assert_eq!(weighted.round(), 92_031.0);
    }

    #[test]
    fn reasoning_is_output_and_silence_stays_silence() {
        // A real big-pickle call: 9,615 + 8 + 94 + 1,792 is its own total of 11,509, so the 94
        // reasoning tokens sit outside output. Antigravity is the other way round.
        let usage = totals(&[call(9_615, 8, 94, 1_792)], "ses_x", Value::Null).unwrap();
        assert_eq!(usage["tokens"]["output"], 102);
        assert_eq!(usage["tokens"]["total"], 11_509);
        assert!(usage.get("contextUsage").is_none());

        // A call that errored before a reply is saved zeroed. A session of nothing else has no
        // measured work, and zeroes would read as free.
        assert_eq!(totals(&[call(0, 0, 0, 0)], "ses_x", Value::Null), None);
        assert_eq!(totals(&[], "ses_x", Value::Null), None);
        // Cache writes and a real cost come through as themselves.
        let paid = json!({"tokens":{"input":100,"output":10,"reasoning":0,
            "cache":{"write":40,"read":5}},"cost":0.25});
        let usage = totals(&[paid], "ses_x", Value::Null).unwrap();
        assert_eq!(usage["tokens"]["cacheWrite"], 40);
        assert_eq!(usage["estimated_cost_usd"], 0.25);
    }

    /// The reader against a real database in OpenCode's shape: this session, a child it spawned, a
    /// neighbour whose work mustn't leak in, and a compaction that isn't free.
    #[tokio::test]
    async fn the_reader_takes_this_session_and_its_children_only() {
        let dir = std::env::temp_dir().join(format!(
            "zendo-opencode-usage-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let database = dir.join("opencode.db");
        let build = r#"
import json, sqlite3, sys
db = sqlite3.connect(sys.argv[1])
db.execute("pragma journal_mode=wal")
db.execute("create table session (id text primary key, parent_id text, directory text, title text)")
db.execute("create table message (id text primary key, session_id text not null, "
           "time_created integer not null, time_updated integer not null, data text not null)")
for row in [("ses_mine", None), ("ses_child", "ses_mine"), ("ses_grandchild", "ses_child"),
            ("ses_neighbour", None)]:
    db.execute("insert into session values (?,?,?,?)", (*row, "/code", "t"))
def message(id, session, at, data):
    db.execute("insert into message values (?,?,?,?,?)", (id, session, at, at, json.dumps(data)))
def call(input, output, reasoning=0, read=0, agent="build"):
    return {"role": "assistant", "agent": agent, "cost": 0, "tokens": {
        "total": input + output + reasoning + read, "input": input, "output": output,
        "reasoning": reasoning, "cache": {"write": 0, "read": read}}}
message("m1", "ses_mine", 1, {"role": "user", "agent": "build"})
message("m2", "ses_mine", 2, call(19_950, 105))
message("m3", "ses_child", 3, call(1_000, 50, reasoning=25, read=500))
message("m4", "ses_grandchild", 4, call(100, 5))
message("m5", "ses_mine", 5, call(7_794, 736, read=13, agent="compaction"))
message("m6", "ses_neighbour", 6, call(999_999, 999_999, read=999_999))
db.commit()
"#;
        let built = std::process::Command::new("python3")
            .args(["-I", "-c", build])
            .arg(&database)
            .status()
            .unwrap();
        assert!(built.success());

        let messages = read_messages(&database, "ses_mine", None).await.unwrap();
        let usage = totals(&messages, "ses_mine", Value::Null).unwrap();
        assert_eq!(
            usage["tokens"],
            json!({"input":28_844,"cacheRead":513,"cacheWrite":0,"output":921,"total":30_278})
        );
        // A session OpenCode doesn't have, a database that isn't there, and a file that isn't a
        // database are all silence. None of them may fail a turn that did the work.
        assert_eq!(
            totals(&read_messages(&database, "ses_gone", None).await.unwrap(), "ses_gone", Value::Null),
            None
        );
        assert_eq!(read_messages(&dir.join("missing.db"), "ses_mine", None).await, None);
        std::fs::write(dir.join("junk.db"), b"not a database").unwrap();
        assert_eq!(read_messages(&dir.join("junk.db"), "ses_mine", None).await, None);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
