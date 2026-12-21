//! Real delete: a deleted thread's bytes leave this machine, not just its row.
//!
//! Paul's words, 2026-12-17: "When I delete something, I want it gone forever. That's the purpose of
//! delete." Build 53's `gone` tombstone hid a thread reliably and removed nothing — the journal is
//! append-only, so 127 sessions had piled up where Paul saw five. This module is the other half:
//!
//! - A delete lands as it always did (the journaled `gone`, terminal), and now also cascades to the
//!   thread's children and to the sessions an agent switch or project move continued it into or from,
//!   because those hold the same conversation. A tombstone ledger records each dead ID with nothing
//!   else — no title, no content, about a hundred bytes — so a Mac that was offline for a month drops
//!   its copy at sync instead of offering the thread back.
//! - Within minutes, debounced so five deletes rewrite once, the core rewrites the journal without the
//!   dead sessions: survivors renumbered from 1, a fresh snapshot, a new generation ID, verified by
//!   replaying the new journal against a manifest of the live state before anything swaps. The swap
//!   itself runs under a phase marker, so a crash at any point leaves the old journal or the verified
//!   new one; startup finishes or cleans up whatever it finds. No per-delete backup is taken, since a
//!   safety copy of something Paul said should go forever defeats the purpose.
//! - The purge covers the copies outside the journal that can be proven to belong to the session:
//!   attachment files no survivor references, the per-session side files in the state folder, teleport
//!   transfers, the harness's own transcript where the harness keeps one file or folder per session,
//!   and that session's lines in the harness stderr diagnostics. Harnesses that keep every session in
//!   one shared database can't be purged per session without guessing at their schema, so the report
//!   says so plainly instead of deleting by pattern.
//! - Sessions created with `origin: "test"` never appear in any list a GUI reads, and the core purges
//!   them after a week of quiet. Most of the 127 were our own probes; this is the rule that stops the
//!   dumpster refilling.
//!
//! The offline `cloudroom purge-sessions` command wraps the same rewrite for the one-time cleanup.
//! Routine deletes and bulk surgery share one tested path, and no hand-run script ever touches a live
//! journal.
//!
//! One limit is structural: a core that saves history to an external API can't renumber sequences the
//! API already holds, and the API has no delete. Purge refuses there rather than pretending. Paul's
//! core keeps history local, which is the case this was built for.

use super::*;
use std::{
    collections::BTreeSet,
    fs,
    io::{Read, Write},
    os::unix::fs::{DirBuilderExt, OpenOptionsExt},
    path::{Path, PathBuf},
};

#[cfg(test)]
mod tests;

const GENERATION: &str = "generation";
const TOMBSTONES: &str = "tombstones.json";
const MARKER: &str = "rewrite.json";
const NEW: &str = "rewrite-new";
const OLD: &str = "rewrite-old";
const CLEANUP: &str = "purge-cleanup.json";
/// The generation of a journal no rewrite has touched yet. A constant, so opening an old journal writes
/// nothing; the first purge replaces it, and that change is what tells every GUI to reconcile.
const FIRST_GENERATION: &str = "g_initial";
/// How long a marked test session sits quiet before the core purges it. A failed probe keeps its
/// evidence for the week we'd actually look at it; a probe a script reuses keeps moving its own clock.
pub(super) const PROBE_QUIET_MS: u64 = 7 * 24 * 60 * 60 * 1000;
/// A delete's bytes follow within minutes, debounced: the pending set must sit unchanged this long, and
/// no delete waits longer than the cap however steadily more arrive.
const DEBOUNCE: Duration = Duration::from_secs(60);
const DEBOUNCE_CAP: Duration = Duration::from_secs(5 * 60);
const CHECK_EVERY: Duration = Duration::from_secs(15);

/// One dead ID, and nothing that could reconstruct what it was. Kept indefinitely: a Mac offline longer
/// than the tombstone lives is exactly the resurrection case, and a hundred bytes isn't a dumpster.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub(super) struct Tombstone {
    pub session_id: String,
    pub deleted_at_ms: u64,
    pub generation: String,
}

impl Session {
    /// Deleted, by a GUI's `gone` or by the cascade a delete runs here. Terminal in state.rs, and now
    /// also the mark that queues the bytes for the next compaction.
    pub(super) fn gone(&self) -> bool {
        self.thread_meta.contains_key("gone")
    }

    /// What created this session, from its start receipt: `"test"` for our own probes and scripts,
    /// absent for everything a person started. Durable in the journal, so it survives restarts and
    /// rewrites without a snapshot field of its own.
    pub(super) fn origin(&self) -> Option<&str> {
        self.receipts
            .values()
            .find(|r| r.command == "start")
            .and_then(|r| r.input["origin"].as_str())
    }

    pub(super) fn origin_label(&self) -> Option<&str> {
        self.receipts
            .values()
            .find(|r| r.command == "start")
            .and_then(|r| r.input["origin_label"].as_str())
    }

    /// The session an agent switch or project move continued this one from, whatever state that one is
    /// in now. Deleting either end deletes the conversation, so the cascade follows it both ways.
    fn continued_from(&self) -> Option<&str> {
        self.continued.as_ref()?["from"].as_str()
    }

    /// The parent thread metadata names, when the session itself has none.
    ///
    /// Sessions the removed App feature started are plain ones — a real
    /// child would have inherited the Lead's workspace and system
    /// prompt — placed under the Lead with metadata alone (build 66).
    /// A thread Paul drags under another one in the sidebar arrives
    /// the same way. Both are children everywhere he can see, so a
    /// delete that only followed `parent_session` would leave exactly
    /// the orphans the cascade exists to prevent, with the record that
    /// named them already gone.
    fn meta_parent_session(&self) -> Option<&str> {
        self.thread_meta
            .get("parent")
            .and_then(|e| e["value"]["parent_session_id"].as_str())
            .filter(|id| !id.is_empty())
    }
}

impl Local {
    /// Whether a session is one of ours rather than Paul's: marked at creation, or a child or
    /// continuation of a marked session. Walking the ancestors means spawn and fork don't need the
    /// marker threaded through them, and a probe's children stay as invisible as the probe.
    pub(super) fn is_test(&self, id: &str) -> bool {
        let mut seen = BTreeSet::new();
        let mut current = Some(id.to_owned());
        while let Some(id) = current {
            if !seen.insert(id.clone()) {
                return false;
            }
            let Some(session) = self.sessions.get(&id) else {
                return false;
            };
            if session.origin() == Some("test") {
                return true;
            }
            current = session
                .parent_session
                .clone()
                .or_else(|| session.continued_from().map(str::to_owned));
        }
        false
    }

    /// Everything deleting `seeds` must take with it: children however deep — the ones the core
    /// spawned and the ones thread metadata places, which is where the removed App feature's agents live —
    /// and the whole continuation
    /// chain in both directions. A child left behind is the orphan problem the audit found three of,
    /// and a superseded session from an agent switch holds the same conversation as the live one —
    /// keeping either would rebuild the dumpster one level down. A fork is a side chat with a thread of
    /// its own, so it isn't taken.
    pub(super) fn cascade(&self, seeds: &BTreeSet<String>) -> BTreeSet<String> {
        let mut taken: BTreeSet<String> = seeds
            .iter()
            .filter(|id| self.sessions.contains_key(*id))
            .cloned()
            .collect();
        loop {
            let mut grew = false;
            for session in self.sessions.values() {
                let from = session
                    .continued_from()
                    .filter(|from| self.sessions.contains_key(*from));
                let linked = session
                    .parent_session
                    .as_deref()
                    .or_else(|| session.meta_parent_session())
                    .is_some_and(|p| taken.contains(p))
                    || from.is_some_and(|from| taken.contains(from))
                    || taken.contains(&session.session_id);
                if linked && taken.contains(&session.session_id) {
                    if let Some(from) = from
                        && taken.insert(from.to_owned())
                    {
                        grew = true;
                    }
                } else if linked && taken.insert(session.session_id.clone()) {
                    grew = true;
                }
            }
            if !grew {
                return taken;
            }
        }
    }

    /// Marks a deleted thread's whole cascade gone and records every ID in the ledger, at once. The GUI
    /// cascades children itself, but the core does it too, so an orphan can't survive a GUI that missed
    /// one — or an older GUI that never knew. Returns the cascade, so the caller can stop every agent
    /// in it, not just the one Paul clicked.
    pub(super) fn gone_cascade(&mut self, id: &str) -> io::Result<Vec<String>> {
        if !self.sessions.get(id).is_some_and(Session::gone) {
            return Ok(Vec::new());
        }
        let taken = self.cascade(&BTreeSet::from([id.to_owned()]));
        // The family died when Paul deleted the thread he clicked, not when the core caught up.
        let now = self.sessions[id]
            .thread_meta
            .get("gone")
            .and_then(|e| e["changed_at"].as_u64())
            .filter(|at| *at > 0)
            .unwrap_or_else(now_ms);
        for other in taken.iter().filter(|other| {
            self.sessions
                .get(*other)
                .is_some_and(|s| !s.gone())
        }).cloned().collect::<Vec<_>>() {
            self.append(
                &other,
                "thread_meta",
                json!({"field":"gone","value":{"reason":"deleted"},"changed_at":now,
                    "request_id":format!("core_cascade_{now}")}),
                None,
            )?;
        }
        let entries: Vec<_> = taken
            .iter()
            .map(|id| {
                let at = self.sessions[id]
                    .thread_meta
                    .get("gone")
                    .and_then(|e| e["changed_at"].as_u64())
                    .filter(|at| *at > 0)
                    .unwrap_or(now);
                (id.clone(), at)
            })
            .collect();
        self.record_tombstones(&entries)?;
        Ok(taken.into_iter().collect())
    }

    /// Adds dead IDs to the ledger and saves it before returning. The journaled `gone` is already
    /// durable, and startup reconciles the ledger from it, so a failure here costs nothing permanent —
    /// but the common case shouldn't need the reconciliation.
    pub(super) fn record_tombstones(&mut self, entries: &[(String, u64)]) -> io::Result<()> {
        let mut changed = false;
        for (id, at) in entries {
            if !self.tombstones.contains_key(id) {
                self.tombstones.insert(
                    id.clone(),
                    Tombstone {
                        session_id: id.clone(),
                        deleted_at_ms: *at,
                        generation: self.generation.clone(),
                    },
                );
                changed = true;
            }
        }
        if changed {
            write_ledger(self.journal.directory(), &self.tombstones)?;
        }
        Ok(())
    }

    /// Dead sessions whose bytes are still here: deleted threads, and test sessions quiet for a week.
    /// `now` is a parameter so the probe clock is testable. Deleted threads come back with their whole
    /// cascade, in case a child landed after the delete did.
    pub(super) fn purge_pending(&self, now: u64) -> (BTreeSet<String>, BTreeSet<String>) {
        let gone: BTreeSet<String> = self
            .sessions
            .values()
            .filter(|s| s.gone() || self.tombstones.contains_key(&s.session_id))
            .map(|s| s.session_id.clone())
            .collect();
        let deleted = self.cascade(&gone);
        let probes: BTreeSet<String> = self
            .sessions
            .values()
            .filter(|s| !deleted.contains(&s.session_id) && self.is_test(&s.session_id))
            .filter(|s| {
                let quiet_since = s
                    .last_activity
                    .into_iter()
                    .chain(s.created_at)
                    .chain(s.attention_at)
                    .max()
                    .unwrap_or(0);
                now.saturating_sub(quiet_since) >= PROBE_QUIET_MS
            })
            .map(|s| s.session_id.clone())
            .collect();
        let probes = self
            .cascade(&probes)
            .into_iter()
            .filter(|id| !deleted.contains(id))
            .collect();
        (deleted, probes)
    }

    /// The journal's size on disk, cached for a minute: the session list is polled, and statting twenty
    /// thousand record files on every poll isn't free.
    pub(super) fn journal_bytes(&mut self) -> u64 {
        if let Some((at, bytes)) = self.journal_bytes
            && at.elapsed() < Duration::from_secs(60)
        {
            return bytes;
        }
        let bytes = journal_bytes(self.journal.directory());
        self.journal_bytes = Some((Instant::now(), bytes));
        bytes
    }
}

/// Whether a session's agent and every task that might still touch it have settled. Sessions never used
/// to leave the map, so long-lived tasks index it directly; a session only goes once no handle exists,
/// no turn runs, and its state isn't one a launch, resume, close, switch or teleport task owns. The
/// debounce adds a quiet window on top, and the event path checks existence as well.
impl Local {
    /// Which of the pending sessions can go now. A cascade goes whole or not at all: purging a parent
    /// while its child still runs would leave exactly the orphan the cascade exists to prevent, and a
    /// busy family doesn't hold up the deletes that are settled.
    fn ready_to_purge(&self, wanted: &BTreeSet<String>) -> BTreeSet<String> {
        let mut purge = BTreeSet::new();
        let mut considered = BTreeSet::new();
        for id in wanted {
            if considered.contains(id) {
                continue;
            }
            let family = self.cascade(&BTreeSet::from([id.clone()]));
            considered.extend(family.iter().cloned());
            if family
                .iter()
                .all(|id| self.sessions.get(id).is_some_and(quiescent))
            {
                purge.extend(family);
            }
        }
        purge
    }
}

fn quiescent(s: &Session) -> bool {
    s.handle.is_none()
        && s.leftover.is_none()
        && !s.releasing
        && s.current_request.is_none()
        && !s.busy()
        && s.continuing.is_none()
        && s.frozen
            .as_ref()
            .is_none_or(|(_, until)| *until <= now_ms())
        && matches!(
            s.state,
            SessionState::Idle
                | SessionState::Sleeping
                | SessionState::Suspended
                | SessionState::Closed
                | SessionState::Failed
                | SessionState::ProcessLost
        )
}

fn journal_bytes(directory: &Path) -> u64 {
    fs::read_dir(directory)
        .map(|entries| {
            entries
                .flatten()
                .filter(|e| outbox::journal_file(&e.file_name().to_string_lossy()))
                .filter_map(|e| e.metadata().ok())
                .map(|m| m.len())
                .sum()
        })
        .unwrap_or(0)
}

fn atomic_write(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let temporary = path.with_extension("tmp");
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(true)
        .mode(0o600)
        .open(&temporary)?;
    file.write_all(bytes)?;
    file.sync_all()?;
    fs::rename(&temporary, path)?;
    if let Some(parent) = path.parent() {
        outbox::sync_directory(parent)?;
    }
    Ok(())
}

fn write_ledger(directory: &Path, tombstones: &BTreeMap<String, Tombstone>) -> io::Result<()> {
    let list: Vec<_> = tombstones.values().collect();
    atomic_write(
        &directory.join(TOMBSTONES),
        &serde_json::to_vec(&list).map_err(io::Error::other)?,
    )
}

/// The generation and the tombstone ledger, as startup finds them. An unreadable ledger is an error,
/// never an empty one: forgetting dead IDs is how a deleted thread comes back.
pub(super) fn load_ledger(
    directory: &Path,
) -> io::Result<(String, BTreeMap<String, Tombstone>)> {
    let generation = match fs::read_to_string(directory.join(GENERATION)) {
        Ok(value) if !value.trim().is_empty() => value.trim().to_owned(),
        Ok(_) => return Err(io::Error::other("journal generation is empty")),
        Err(e) if e.kind() == io::ErrorKind::NotFound => FIRST_GENERATION.to_owned(),
        Err(e) => return Err(e),
    };
    let tombstones = match fs::read(directory.join(TOMBSTONES)) {
        Ok(bytes) => serde_json::from_slice::<Vec<Tombstone>>(&bytes)
            .map_err(|e| io::Error::other(format!("tombstone ledger is unreadable: {e}")))?
            .into_iter()
            .map(|t| (t.session_id.clone(), t))
            .collect(),
        Err(e) if e.kind() == io::ErrorKind::NotFound => BTreeMap::new(),
        Err(e) => return Err(e),
    };
    Ok((generation, tombstones))
}

fn new_generation() -> String {
    let mut bytes = [0u8; 12];
    if fs::File::open("/dev/urandom")
        .and_then(|mut f| f.read_exact(&mut bytes))
        .is_err()
    {
        let seed = now_ms() ^ u64::from(std::process::id()) << 32;
        bytes[..8].copy_from_slice(&seed.to_le_bytes());
        bytes[8..].copy_from_slice(&(seed >> 17).to_le_bytes()[..4]);
    }
    format!(
        "g_{}",
        bytes.iter().map(|b| format!("{b:02x}")).collect::<String>()
    )
}

// ---------------------------------------------------------------- the swap

/// The phase marker a rewrite runs under. The journal's files live in the state folder beside secrets
/// and preferences, so the rewrite can't swap a whole directory; instead the marker says which side of
/// the swap a crash landed on, and each phase is idempotent. `swapping`: any journal file still in the
/// state folder is the old one, because the new files don't move until the marker advances. `old_out`:
/// any journal file there is the new one. No marker: a leftover staging folder is just litter.
#[derive(Serialize, Deserialize)]
struct Marker {
    phase: String,
    generation: String,
}

fn journal_files(directory: &Path) -> io::Result<Vec<String>> {
    let mut names = Vec::new();
    for entry in fs::read_dir(directory)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if outbox::journal_file(&name) && entry.file_type()?.is_file() {
            names.push(name);
        }
    }
    names.sort();
    Ok(names)
}

fn move_journal(from: &Path, to: &Path) -> io::Result<()> {
    fs::DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(to)?;
    for name in journal_files(from)? {
        fs::rename(from.join(&name), to.join(&name))?;
    }
    outbox::sync_directory(from)?;
    outbox::sync_directory(to)
}

fn set_marker(directory: &Path, phase: &str, generation: &str) -> io::Result<()> {
    atomic_write(
        &directory.join(MARKER),
        &serde_json::to_vec(&Marker {
            phase: phase.into(),
            generation: generation.into(),
        })
        .map_err(io::Error::other)?,
    )
}

fn clear_rewrite(directory: &Path) -> io::Result<()> {
    for name in [NEW, OLD] {
        match fs::remove_dir_all(directory.join(name)) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(e),
            _ => {}
        }
    }
    match fs::remove_file(directory.join(MARKER)) {
        Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(e),
        _ => {}
    }
    outbox::sync_directory(directory)
}

/// Swaps a verified staging journal in, or finishes a swap a crash cut short. One function for both, so
/// the recovery path is the path every purge already exercised.
fn swap(directory: &Path, marker: &Marker) -> io::Result<()> {
    if marker.phase == "swapping" {
        move_journal(directory, &directory.join(OLD))?;
        set_marker(directory, "old_out", &marker.generation)?;
    }
    move_journal(&directory.join(NEW), directory)?;
    clear_rewrite(directory)
}

/// Startup's half, called under the journal lock before anything reads the journal.
pub(super) fn recover(directory: &Path) -> io::Result<()> {
    match fs::read(directory.join(MARKER)) {
        Ok(bytes) => {
            let marker: Marker = serde_json::from_slice(&bytes)
                .map_err(|e| io::Error::other(format!("rewrite marker is unreadable: {e}")))?;
            if !matches!(marker.phase.as_str(), "swapping" | "old_out") {
                return Err(io::Error::other("rewrite marker has an unknown phase"));
            }
            eprintln!(
                "Zendo finished an interrupted journal rewrite (phase {}, generation {})",
                marker.phase, marker.generation
            );
            swap(directory, &marker)
        }
        Err(e) if e.kind() == io::ErrorKind::NotFound => {
            // A staging folder without a marker never passed verification, or never started swapping.
            // Either way the live journal is whole and the staging is litter.
            if directory.join(NEW).exists() || directory.join(OLD).exists() {
                clear_rewrite(directory)?;
            }
            Ok(())
        }
        Err(e) => Err(e),
    }
}

// ------------------------------------------------- the copies outside the journal

/// One path a purge proved belongs to a dead session alone. `empty_dir` is an attachment's request
/// folder, which only goes once nothing is left in it.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub(super) struct CleanupPath {
    pub path: PathBuf,
    pub mode: String,
    pub what: String,
}

/// The cleanup a purge still owes, saved before the swap so a crash can't orphan the copies. It names
/// the sessions, and a retry only runs once those sessions are actually gone from the journal.
#[derive(Default, Serialize, Deserialize)]
#[derive(Debug)]
struct Cleanup {
    sessions: Vec<String>,
    paths: Vec<CleanupPath>,
    /// Sessions whose harness keeps every conversation in one shared store. Named in the report, never
    /// guessed at.
    #[serde(default)]
    unproven: Vec<String>,
}

/// Attachment files a record references, by exact path. Attachments aren't a blob store: an upload lands
/// in the workspace under `.cloudroom/attachments/<request>/`, and a continued thread's copied history
/// lands there too. The workspace is shared across threads, so the reference count across every record
/// is what proves a file belongs to the dead session alone.
fn record_refs(record: &Record, refs: &mut BTreeMap<PathBuf, BTreeSet<String>>) {
    let mut paths = Vec::new();
    match record.kind.as_str() {
        "receipt" => {
            let input = &record.data["input"];
            if record.data["command"] == "attach" {
                paths.extend(input["path"].as_str());
            }
            for attachment in input["attachments"].as_array().into_iter().flatten() {
                paths.extend(attachment["path"].as_str());
            }
        }
        "continued" => paths.extend(record.data["history"].as_str()),
        _ => {}
    }
    for path in paths
        .into_iter()
        .filter(|p| p.contains("/.cloudroom/attachments/"))
    {
        refs.entry(PathBuf::from(path))
            .or_default()
            .insert(record.session_id.clone());
    }
}

/// A native ID safe to put in a path. The harness validators already check their own shapes; this is the
/// purge's own floor, because deleting by a name out of the journal deserves one.
fn safe_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
        && !matches!(id, "." | "..")
}

/// The harness's own copy of one session, where the mapping is proven by the layout the runtime itself
/// validates. An error names why it can't be proven, and that reason reaches the report instead of a
/// deletion by date or filename pattern.
fn native_paths(s: &Session) -> std::result::Result<Vec<CleanupPath>, String> {
    use runtime::Kind;
    let (Some(id), Some(path)) = (s.native_id.as_deref(), s.native_path.as_deref()) else {
        return Ok(Vec::new());
    };
    if !safe_id(id) {
        return Err("native identity isn't a safe name".into());
    }
    let file = |path: PathBuf| CleanupPath {
        path,
        mode: "file".into(),
        what: "native transcript".into(),
    };
    let dir = |path: PathBuf| CleanupPath {
        path,
        mode: "dir".into(),
        what: "native transcript".into(),
    };
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let parent = path.parent().map(Path::to_path_buf).unwrap_or_default();
    let parent_named = parent.file_name().is_some_and(|n| n == id);
    match s.harness {
        // `projects/<folder>/<id>.jsonl`, with the session's subagent transcripts and tool results in
        // the sibling folder named by the same ID.
        Kind::Claude if name == format!("{id}.jsonl") => {
            Ok(vec![file(path.into()), dir(parent.join(id))])
        }
        // A rollout file named with the thread ID. Codex moves archived rollouts beside the sessions
        // folder, so both proven locations go; its `state_*.sqlite` index is shared and stays.
        Kind::Codex if name.contains(id) && name.ends_with(".jsonl") => {
            let mut paths = vec![file(path.into())];
            if let Some(home) = path
                .ancestors()
                .find(|a| a.file_name().is_some_and(|n| n == "sessions"))
                .and_then(Path::parent)
            {
                paths.push(file(home.join("archived_sessions").join(&name)));
            }
            Ok(paths)
        }
        // Core creates the file itself, uniquely, under `sessions/cloudroom/` (pi.rs).
        Kind::Pi if parent.file_name().is_some_and(|n| n == "cloudroom") && name.ends_with(".jsonl") => {
            Ok(vec![file(path.into())])
        }
        // `chats/<md5 of the folder>/<chat ID>/meta.json`: the chat's own folder, store included.
        Kind::Cursor if name == "meta.json" && parent_named => Ok(vec![dir(parent)]),
        Kind::Fx if name == "session.json" && parent_named => Ok(vec![dir(parent)]),
        // One SQLite database per conversation, with its write-ahead log beside it.
        Kind::Antigravity if name == format!("{id}.db") => Ok(["", "-wal", "-shm"]
            .iter()
            .map(|suffix| file(PathBuf::from(format!("{}{suffix}", path.display()))))
            .collect()),
        // The runtime records only the sessions folder, and validates by finding `<id>.jsonl` (Droid) or
        // the `<id>` folder (Kimi) under a working-directory key. The purge finds them the same way.
        Kind::Droid | Kind::Kimi => {
            let mut paths = Vec::new();
            for folder in fs::read_dir(path).into_iter().flatten().flatten() {
                let candidate = if s.harness == Kind::Droid {
                    folder.path().join(format!("{id}.jsonl"))
                } else {
                    folder.path().join(id)
                };
                if candidate.symlink_metadata().is_ok() {
                    paths.push(if s.harness == Kind::Droid {
                        file(candidate)
                    } else {
                        dir(candidate)
                    });
                }
            }
            Ok(paths)
        }
        Kind::Devin | Kind::Hermes | Kind::OpenClaw | Kind::OpenCode => Err(format!(
            "{} keeps every session in one shared database ({}), so one session's rows can't be removed without guessing at its schema",
            json!(s.harness).as_str().unwrap_or("the harness"),
            path.display()
        )),
        Kind::AgentZero => Err(
            "Agent Zero keeps the conversation on its own server, not on this machine".into(),
        ),
        _ => Err(format!(
            "the recorded native path ({}) doesn't match the layout {} sessions are validated against",
            path.display(),
            json!(s.harness).as_str().unwrap_or("the harness")
        )),
    }
}

/// Everything outside the journal that `purge` can prove it owns. A transcript or attachment a surviving
/// session also references stays: forks and shared workspaces make that a real case, not a theoretical
/// one, and deleting a live thread's history to clean up a dead one is the one unforgivable outcome.
fn collect_cleanup(
    local: &Local,
    purge: &BTreeSet<String>,
    refs: &BTreeMap<PathBuf, BTreeSet<String>>,
) -> Cleanup {
    let state = local.journal.directory().to_path_buf();
    let mut cleanup = Cleanup {
        sessions: purge.iter().cloned().collect(),
        ..Cleanup::default()
    };
    let push = |cleanup: &mut Cleanup, path: PathBuf, mode: &str, what: &str| {
        if !cleanup.paths.iter().any(|p| p.path == path) {
            cleanup.paths.push(CleanupPath {
                path,
                mode: mode.into(),
                what: what.into(),
            });
        }
    };
    for (path, owners) in refs {
        if owners.iter().all(|owner| purge.contains(owner)) {
            push(&mut cleanup, path.clone(), "file", "attachment");
            if let Some(parent) = path.parent() {
                push(&mut cleanup, parent.into(), "empty_dir", "attachment folder");
            }
        }
    }
    let survivors: Vec<_> = local
        .sessions
        .values()
        .filter(|s| !purge.contains(&s.session_id))
        .collect();
    for id in purge {
        let Some(session) = local.sessions.get(id) else {
            continue;
        };
        // The per-session side files, each named by the session alone (prompt.rs, children.rs). The
        // histories copy is a full conversation, which is why it matters most of the four.
        for (path, what) in [
            (state.join("notes").join(id), "session note"),
            (state.join("ended-tasks").join(id), "ended tasks note"),
            (state.join("histories").join(id), "copied history"),
            (state.join("replies").join(format!("{id}.json")), "child reply"),
        ] {
            push(&mut cleanup, path, "file", what);
        }
        // A teleport import keeps its manifest in the state folder and its handoff files in the
        // workspace, both under the transfer ID the session ID carries.
        if let Some(transfer) = id.strip_prefix("cr_teleport_").filter(|t| safe_id(t)) {
            push(
                &mut cleanup,
                state.join("teleports").join(transfer),
                "dir",
                "teleport transfer",
            );
            if let Some(workspace) = &session.workspace {
                push(
                    &mut cleanup,
                    workspace.path.join(".cloudroom/teleport").join(transfer),
                    "dir",
                    "teleport handoff files",
                );
            }
        }
        // By native identity, not by path: several harnesses record one shared folder or database as
        // every session's path, and `native_paths` already refuses those on their own terms.
        let shared = session.native_id.as_ref().is_some_and(|native| {
            survivors
                .iter()
                .any(|s| s.native_id.as_ref() == Some(native) && s.harness == session.harness)
        });
        if shared {
            cleanup.unproven.push(format!(
                "{id}: a surviving session references the same native conversation, so it stays"
            ));
            continue;
        }
        match native_paths(session) {
            Ok(paths) => {
                for path in paths {
                    push(&mut cleanup, path.path, &path.mode, &path.what);
                }
            }
            Err(why) => cleanup.unproven.push(format!("{id}: {why}")),
        }
    }
    cleanup
}

fn path_bytes(path: &Path) -> u64 {
    match fs::symlink_metadata(path) {
        Ok(m) if m.is_dir() => fs::read_dir(path)
            .map(|entries| entries.flatten().map(|e| path_bytes(&e.path())).sum())
            .unwrap_or(0),
        Ok(m) => m.len(),
        Err(_) => 0,
    }
}

/// Deletes one proven path. A symlink goes as a link, never through it: an agent can retarget links in
/// its workspace, and a purge must not follow one somewhere else.
/// The bytes removed, or nothing when the path wasn't there to begin with.
pub(super) fn delete_path(item: &CleanupPath) -> std::result::Result<Option<u64>, String> {
    let metadata = match fs::symlink_metadata(&item.path) {
        Ok(m) => m,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e.to_string()),
    };
    let bytes = path_bytes(&item.path);
    let result = if metadata.file_type().is_symlink() || !metadata.is_dir() {
        fs::remove_file(&item.path)
    } else if item.mode == "empty_dir" {
        // A request folder with something left in it holds a file nobody proved dead.
        match fs::remove_dir(&item.path) {
            Err(e) if e.kind() == io::ErrorKind::DirectoryNotEmpty => return Ok(None),
            other => other,
        }
    } else {
        fs::remove_dir_all(&item.path)
    };
    result.map(|()| Some(bytes)).map_err(|e| e.to_string())
}

/// Drops dead sessions' lines from the harness stderr diagnostics. The diagnostics proper carry IDs and
/// counts only and rotate on their own; stderr is the one log that can echo what a thread was about, and
/// each line names its session, so the mapping is proven rather than scrubbed by pattern.
fn filter_stderr(state: &Path, dead: &BTreeSet<String>) -> usize {
    let mut dropped = 0;
    for name in ["stderr.jsonl", "stderr.previous.jsonl"] {
        let path = state.join("harness-diagnostics").join(name);
        let Ok(text) = fs::read_to_string(&path) else {
            continue;
        };
        let mut kept = String::new();
        let mut here = 0;
        for line in text.lines() {
            let dead_line = serde_json::from_str::<Value>(line)
                .ok()
                .and_then(|v| v["session_id"].as_str().map(str::to_owned))
                .is_some_and(|id| dead.contains(&id));
            if dead_line {
                here += 1;
            } else {
                kept.push_str(line);
                kept.push('\n');
            }
        }
        if here > 0 && atomic_write(&path, kept.as_bytes()).is_ok() {
            dropped += here;
        }
    }
    dropped
}

// ---------------------------------------------------------------- the rewrite

/// What one purge did, for the log, the API and the offline command. IDs and counts only.
#[derive(Default, Debug)]
pub struct Report {
    pub purged: Vec<String>,
    pub probes: Vec<String>,
    pub generation: String,
    pub records_before: u64,
    pub records_after: u64,
    pub sessions_before: usize,
    pub sessions_after: usize,
    pub journal_bytes_before: u64,
    pub journal_bytes_after: u64,
    pub files_deleted: usize,
    pub file_bytes: u64,
    pub stderr_lines: usize,
    pub failures: Vec<String>,
    pub unproven: Vec<String>,
    pub deferred: Vec<String>,
}

impl Report {
    pub fn json(&self) -> Value {
        json!({"purged":self.purged,"probes":self.probes,"generation":self.generation,
            "records_before":self.records_before,"records_after":self.records_after,
            "sessions_before":self.sessions_before,"sessions_after":self.sessions_after,
            "journal_bytes_before":self.journal_bytes_before,"journal_bytes_after":self.journal_bytes_after,
            "files_deleted":self.files_deleted,"file_bytes":self.file_bytes,
            "stderr_lines":self.stderr_lines,"failures":self.failures,"unproven":self.unproven,
            "deferred":self.deferred})
    }
}

/// The bulk half of a rewrite, done without holding the session lock: records never change, so the core
/// keeps working while this copies everything up to `upto` and replays the result. The delta that landed
/// meanwhile is small, and only that part runs under the lock.
struct Prepared {
    staging: Local,
    purge: BTreeSet<String>,
    upto: u64,
    seq_map: BTreeMap<u64, u64>,
    refs: BTreeMap<PathBuf, BTreeSet<String>>,
    /// Journal bytes by session, for the offline command's dry run.
    record_bytes: BTreeMap<String, u64>,
}

/// Renumbers one surviving record, including the sequences records embed in each other: a thread report's
/// acknowledgement names the record it settles, and a continuation carries the last app prompt's place.
/// Left alone, the first would resurrect a settled report and the second would point at somebody else's
/// record. Both always name an earlier record, so the map already holds them.
fn renumber(record: &mut Record, next: u64, seq_map: &BTreeMap<u64, u64>) {
    let remap = |value: &mut Value| {
        if let Some(old) = value.as_u64()
            && let Some(new) = seq_map.get(&old)
        {
            *value = json!(new);
        }
    };
    match record.kind.as_str() {
        "thread_report" => remap(&mut record.data["seq"]),
        "continued" => remap(&mut record.data["last_app_prompt"]["sequence"]),
        _ => {}
    }
    record.sequence = next;
}

fn prepare(directory: &Path, purge: BTreeSet<String>, upto: u64) -> io::Result<Prepared> {
    clear_rewrite(directory)?;
    let staging_dir = directory.join(NEW);
    fs::DirBuilder::new().mode(0o700).create(&staging_dir)?;
    let mut reader = outbox::RecordReader::new(directory);
    let (mut seq_map, mut refs, mut record_bytes) =
        (BTreeMap::new(), BTreeMap::new(), BTreeMap::new());
    let mut next = 0;
    for sequence in 1..=upto {
        let raw = reader.read(sequence)?;
        let mut record: Record = serde_json::from_slice(&raw)
            .map_err(|e| io::Error::other(format!("journal record {sequence} is unreadable: {e}")))?;
        if record.sequence != sequence {
            return Err(io::Error::other("journal sequence mismatch"));
        }
        *record_bytes.entry(record.session_id.clone()).or_default() += raw.len() as u64;
        record_refs(&record, &mut refs);
        if purge.contains(&record.session_id) {
            continue;
        }
        next += 1;
        renumber(&mut record, next, &seq_map);
        seq_map.insert(sequence, next);
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(staging_dir.join(outbox::record_name(next)))?;
        file.write_all(&serde_json::to_vec(&record).map_err(io::Error::other)?)?;
        file.sync_all()?;
    }
    outbox::sync_directory(&staging_dir)?;
    // The verification replay reads the staging journal back from disk, snapshot and all, exactly as a
    // restart would. Applying the records we meant to write wouldn't prove what's there.
    let staging = Local::open(&staging_dir)?;
    Ok(Prepared {
        staging,
        purge,
        upto,
        seq_map,
        refs,
        record_bytes,
    })
}

/// One session as the manifest sees it. Titles and metadata are compared in memory and never printed; a
/// mismatch names the session and the field, nothing more. Core-folded metadata carries the record's
/// sequence in its request ID, and renumbering changes that on purpose, so the manifest normalizes it.
fn manifest_entry(local: &Local, s: &Session) -> Value {
    let meta: BTreeMap<_, _> = s
        .thread_meta
        .iter()
        .map(|(field, entry)| {
            let mut entry = entry.clone();
            if entry["request_id"]
                .as_str()
                .is_some_and(|r| r.starts_with("core_"))
            {
                entry["request_id"] = json!("core");
            }
            (field.clone(), entry)
        })
        .collect();
    let receipts: BTreeMap<_, _> = s
        .receipts
        .iter()
        .map(|(id, r)| (id.clone(), json!([r.command, r.state])))
        .collect();
    json!({"records":local.sequences.get(&s.session_id).map_or(0, Vec::len),
        "archived":s.archived,"pinned":s.pinned,"title":s.title,"state":s.state.name(),
        "harness":s.harness,"parent":s.parent_session,"meta":meta,"receipts":receipts,
        "queue":s.queue,"current":s.current_request,"created":s.created_at,
        "attention":s.attention_at,"native":s.native_id,"origin":s.origin(),
        "reasoning":s.reasoning,"workspace":s.workspace.as_ref().map(|w| &w.id),
        "reports":s.thread_reports.len()})
}

/// Checks the replayed staging journal against the live state it claims to replace. Any difference aborts
/// with the live journal untouched, because a rewrite that loses a thread Paul kept is worse than a
/// dumpster.
fn verify(local: &Local, staging: &Local, purge: &BTreeSet<String>) -> io::Result<()> {
    let expected: BTreeSet<_> = local
        .sessions
        .keys()
        .filter(|id| !purge.contains(*id))
        .cloned()
        .collect();
    let found: BTreeSet<_> = staging.sessions.keys().cloned().collect();
    if expected != found {
        return Err(io::Error::other(format!(
            "rewrite verification failed: {} sessions expected, {} replayed",
            expected.len(),
            found.len()
        )));
    }
    let total: usize = staging.sequences.values().map(Vec::len).sum();
    if total as u64 != staging.journal.last() {
        return Err(io::Error::other(
            "rewrite verification failed: sequences aren't contiguous",
        ));
    }
    for id in &expected {
        let (want, got) = (
            manifest_entry(local, &local.sessions[id]),
            manifest_entry(staging, &staging.sessions[id]),
        );
        if want != got {
            let field = want
                .as_object()
                .into_iter()
                .flatten()
                .find(|(k, v)| got[*k] != **v)
                .map(|(k, _)| k.clone())
                .unwrap_or_else(|| "unknown".into());
            return Err(io::Error::other(format!(
                "rewrite verification failed for session {id}: {field} differs after replay"
            )));
        }
    }
    Ok(())
}

/// Finishes a prepared rewrite under the session lock: the delta, the manifest check, the snapshot and
/// ledger, then the swap. `tombstone` names IDs to add to the ledger with this rewrite — the offline
/// command's explicit list. Routine deletes are already in the ledger, and auto-purged probes never
/// enter it, since no GUI ever saw them and a script may reuse the name.
fn finish(
    local: &mut Local,
    mut prepared: Prepared,
    tombstone: &[(String, u64)],
) -> io::Result<(Report, Cleanup)> {
    let directory = local.journal.directory().to_path_buf();
    // A child can land while the bulk pass runs. One whose records are all in the delta simply joins the
    // purge; anything older means the plan was made against a state that no longer holds, so the whole
    // rewrite waits for the next cycle rather than blending two plans.
    let expanded = local.cascade(&prepared.purge);
    for id in expanded.difference(&prepared.purge) {
        if local
            .sequences
            .get(id)
            .and_then(|s| s.first())
            .is_some_and(|first| *first <= prepared.upto)
        {
            let _ = clear_rewrite(&directory);
            return Err(io::Error::other(
                "the purge set changed under the rewrite; it will run again",
            ));
        }
    }
    prepared.purge = expanded;
    let records_before = local.journal.last();
    let sessions_before = local.sessions.len();
    let bytes_before = journal_bytes(&directory);
    for sequence in prepared.upto + 1..=records_before {
        let raw = local.journal.read(sequence)?;
        let mut record: Record = serde_json::from_slice(&raw).map_err(io::Error::other)?;
        record_refs(&record, &mut prepared.refs);
        if prepared.purge.contains(&record.session_id) {
            continue;
        }
        let next = prepared.staging.journal.last() + 1;
        renumber(&mut record, next, &prepared.seq_map);
        prepared.seq_map.insert(sequence, next);
        prepared
            .staging
            .journal
            .append(&serde_json::to_vec(&record).map_err(io::Error::other)?)?;
        prepared.staging.apply(&record)?;
    }
    if let Err(error) = verify(local, &prepared.staging, &prepared.purge) {
        drop(prepared.staging);
        let _ = clear_rewrite(&directory);
        return Err(error);
    }
    let generation = new_generation();
    let mut tombstones = local.tombstones.clone();
    for (id, at) in tombstone {
        tombstones.entry(id.clone()).or_insert(Tombstone {
            session_id: id.clone(),
            deleted_at_ms: *at,
            generation: generation.clone(),
        });
    }
    let cleanup = collect_cleanup(local, &prepared.purge, &prepared.refs);
    let staging_dir = directory.join(NEW);
    prepared.staging.save_snapshot();
    let last = prepared.staging.journal.last();
    let sequences = std::mem::take(&mut prepared.staging.sequences);
    drop(prepared.staging);
    // The staging journal's own lock and scratch files aren't part of the journal that swaps in.
    for name in ["lock", "pending.tmp", "snapshot.tmp", "segment.tmp"] {
        let _ = fs::remove_file(staging_dir.join(name));
    }
    write_ledger(&staging_dir, &tombstones)?;
    atomic_write(&staging_dir.join(GENERATION), generation.as_bytes())?;
    outbox::sync_directory(&staging_dir)?;
    let bytes_after = journal_bytes(&staging_dir);
    // The cleanup list lands before the swap, so a crash between the two can't orphan the copies. A
    // retry checks the sessions are really gone before it deletes anything.
    atomic_write(
        &directory.join(CLEANUP),
        &serde_json::to_vec(&cleanup).map_err(io::Error::other)?,
    )?;
    set_marker(&directory, "swapping", &generation)?;
    swap(
        &directory,
        &Marker {
            phase: "swapping".into(),
            generation: generation.clone(),
        },
    )?;
    // The live state takes up the new journal in place. Survivors keep their handles, their awake agents
    // and everything else memory holds; only the sequences they point at change.
    for id in &prepared.purge {
        local.sessions.remove(id);
    }
    local.sequences = sequences;
    for (id, session) in local.sessions.iter_mut() {
        session.last_sequence = local
            .sequences
            .get(id)
            .and_then(|s| s.last().copied())
            .unwrap_or(0);
        for report in &mut session.thread_reports {
            if let Some(new) = report["seq"].as_u64().and_then(|old| prepared.seq_map.get(&old)) {
                report["seq"] = json!(new);
            }
        }
        if let Some(prompt) = &mut session.last_app_prompt
            && let Some(new) = prompt["sequence"]
                .as_u64()
                .and_then(|old| prepared.seq_map.get(&old))
        {
            prompt["sequence"] = json!(new);
        }
    }
    local.journal.adopt_rewrite(last);
    local.generation = generation.clone();
    local.tombstones = tombstones;
    local.snapshot_at = last;
    local.loud = last;
    local.journal_bytes = None;
    local.changed.send_replace(last);
    let report = Report {
        purged: prepared.purge.into_iter().collect(),
        generation,
        records_before,
        records_after: last,
        sessions_before,
        sessions_after: local.sessions.len(),
        journal_bytes_before: bytes_before,
        journal_bytes_after: bytes_after,
        ..Report::default()
    };
    Ok((report, cleanup))
}

/// Runs the cleanup a purge owes and clears the list once nothing failed. `as_agent` retries the paths
/// the core's own account couldn't remove — transcripts and attachments belong to the agent account, and
/// the core can read them but not unlink them.
fn run_cleanup(
    directory: &Path,
    cleanup: &Cleanup,
    as_agent: &dyn Fn(&[CleanupPath]) -> Vec<std::result::Result<Option<u64>, String>>,
    report: &mut Report,
) {
    let mut refused = Vec::new();
    for item in &cleanup.paths {
        match delete_path(item) {
            Ok(Some(bytes)) => {
                report.files_deleted += 1;
                report.file_bytes += bytes;
            }
            Ok(None) => {}
            Err(_) => refused.push(item.clone()),
        }
    }
    if !refused.is_empty() {
        for (item, result) in refused.iter().zip(as_agent(&refused)) {
            match result {
                Ok(Some(bytes)) => {
                    report.files_deleted += 1;
                    report.file_bytes += bytes;
                }
                Ok(None) => {}
                Err(why) => report
                    .failures
                    .push(format!("{} {}: {why}", item.what, item.path.display())),
            }
        }
    }
    report.stderr_lines += filter_stderr(directory, &cleanup.sessions.iter().cloned().collect());
    report.unproven.extend(cleanup.unproven.iter().cloned());
    if report.failures.is_empty() {
        let _ = fs::remove_file(directory.join(CLEANUP));
    }
}

/// A cleanup list a crash or a permission failure left behind, once its sessions are really gone.
fn owed_cleanup(local: &Local) -> Option<Cleanup> {
    let bytes = fs::read(local.journal.directory().join(CLEANUP)).ok()?;
    let cleanup: Cleanup = serde_json::from_slice(&bytes).ok()?;
    cleanup
        .sessions
        .iter()
        .all(|id| !local.sessions.contains_key(id))
        .then_some(cleanup)
}

// ---------------------------------------------------------------- the live core

impl Manager {
    pub(crate) fn generation(&self) -> String {
        self.local.lock().unwrap().generation.clone()
    }

    /// Makes deletes real on a short timer Paul never sees. The tombstone already took the thread out of
    /// every sidebar the moment he clicked; this loop waits for the pending set to sit still, stops any
    /// agent still holding a dead session, and rewrites once.
    pub fn start_purge_loop(self: &Arc<Self>) {
        if self.history.saves_externally() {
            eprintln!(
                "Zendo can't purge deleted threads here: history saves to an external API, which holds the sequences a rewrite would renumber and has no delete. Deletes stay tombstones."
            );
            return;
        }
        let manager = self.clone();
        tokio::spawn(async move {
            // A cleanup a crash left behind goes first, before anything new is planned.
            manager.finish_owed_cleanup().await;
            let mut seen: Option<(Vec<(String, u64)>, Instant, Instant)> = None;
            let mut nudged: BTreeMap<String, Instant> = BTreeMap::new();
            while !manager.is_stopping() {
                tokio::time::sleep(CHECK_EVERY).await;
                let (fingerprint, unsettled) = {
                    let local = manager.local.lock().unwrap();
                    if local.draining {
                        continue;
                    }
                    let (deleted, probes) = local.purge_pending(now_ms());
                    let pending: BTreeSet<_> = deleted.union(&probes).cloned().collect();
                    let unsettled: Vec<_> = pending
                        .iter()
                        .filter(|id| local.sessions.get(*id).is_some_and(|s| !quiescent(s)))
                        .cloned()
                        .collect();
                    // The fingerprint carries each dead session's last record, so a stopping agent's
                    // final records restart the quiet window rather than racing it.
                    let fingerprint: Vec<_> = pending
                        .iter()
                        .map(|id| (id.clone(), local.sessions[id].last_sequence))
                        .collect();
                    (fingerprint, unsettled)
                };
                // A dead session whose agent still runs gets stopped and slept, at most every few
                // minutes: a delete made during a turn, or a probe left mid-run a week ago.
                for id in unsettled {
                    if nudged
                        .get(&id)
                        .is_some_and(|at| at.elapsed() < Duration::from_secs(180))
                    {
                        continue;
                    }
                    nudged.insert(id.clone(), Instant::now());
                    let base = format!("purge_{}", now_ms());
                    let _ = manager.command(&id, format!("{base}_stop"), "stop", json!({}));
                    let _ = manager.command(
                        &id,
                        format!("{base}_sleep"),
                        "sleep",
                        json!({"end_jobs":true}),
                    );
                }
                if fingerprint.is_empty() {
                    seen = None;
                    continue;
                }
                let now = Instant::now();
                let (stable_since, first_seen) = match &seen {
                    Some((held, stable, first)) if *held == fingerprint => (*stable, *first),
                    Some((_, _, first)) => (now, *first),
                    None => (now, now),
                };
                seen = Some((fingerprint, stable_since, first_seen));
                if now - stable_since < DEBOUNCE && now - first_seen < DEBOUNCE_CAP {
                    continue;
                }
                seen = None;
                match manager.compact_history_now().await {
                    Ok(report) if !report.purged.is_empty() => eprintln!(
                        "Zendo purged {} deleted session(s) and {} test session(s): journal {} -> {} records, {} -> {} bytes, {} file(s) and {} bytes outside it, generation {}{}{}",
                        report.purged.len() - report.probes.len(),
                        report.probes.len(),
                        report.records_before,
                        report.records_after,
                        report.journal_bytes_before,
                        report.journal_bytes_after,
                        report.files_deleted,
                        report.file_bytes,
                        report.generation,
                        if report.probes.is_empty() {
                            String::new()
                        } else {
                            format!("; test sessions {}", report.probes.join(" "))
                        },
                        if report.failures.is_empty() && report.unproven.is_empty() {
                            String::new()
                        } else {
                            format!(
                                "; left behind: {}",
                                report
                                    .failures
                                    .iter()
                                    .chain(&report.unproven)
                                    .cloned()
                                    .collect::<Vec<_>>()
                                    .join(" | ")
                            )
                        }
                    ),
                    Ok(_) => {}
                    Err(error) => eprintln!("Zendo couldn't purge deleted history yet: {error}"),
                }
            }
        });
    }

    async fn finish_owed_cleanup(self: &Arc<Self>) {
        let manager = self.clone();
        let _ = tokio::task::spawn_blocking(move || {
            let cleanup = {
                let local = manager.local.lock().unwrap();
                owed_cleanup(&local)
            };
            if let Some(cleanup) = cleanup {
                let mut report = Report::default();
                run_cleanup(
                    &manager.config.state_dir,
                    &cleanup,
                    &|paths| manager.delete_as_agent(paths),
                    &mut report,
                );
                if !report.failures.is_empty() {
                    eprintln!(
                        "Zendo still owes purge cleanup: {}",
                        report.failures.join(" | ")
                    );
                }
            }
        })
        .await;
    }

    /// One compaction, for the loop and for Settings' "compact now". Sessions whose agents haven't
    /// settled stay pending and come back in the report as deferred, because a purge must never take a
    /// thread out from under a task that's still writing it.
    pub async fn compact_history_now(self: &Arc<Self>) -> io::Result<Report> {
        if self.history.saves_externally() {
            return Err(io::Error::other(
                "history saves to an external API, which has no delete; the journal can't be rewritten here",
            ));
        }
        let _one_at_a_time = self.purging.lock().await;
        let manager = self.clone();
        tokio::task::spawn_blocking(move || manager.compact_blocking())
            .await
            .map_err(|e| io::Error::other(format!("the purge task stopped: {e}")))?
    }

    fn compact_blocking(&self) -> io::Result<Report> {
        let (purge, probes, deferred, upto, directory) = {
            let local = self.local.lock().unwrap();
            if local.journal.saved() > 0 {
                return Err(io::Error::other(
                    "this journal was saved externally once, so its sequences aren't this machine's to renumber",
                ));
            }
            let (deleted, probes) = local.purge_pending(now_ms());
            let wanted: BTreeSet<_> = deleted.union(&probes).cloned().collect();
            let purge = local.ready_to_purge(&wanted);
            let deferred: Vec<_> = local
                .cascade(&wanted)
                .difference(&purge)
                .cloned()
                .collect();
            let probes: Vec<_> = probes.intersection(&purge).cloned().collect();
            (
                purge,
                probes,
                deferred,
                local.journal.last(),
                local.journal.directory().to_path_buf(),
            )
        };
        if purge.is_empty() {
            return Ok(Report {
                generation: self.generation(),
                deferred,
                ..Report::default()
            });
        }
        let prepared = prepare(&directory, purge, upto)?;
        let (mut report, cleanup) = {
            let mut local = self.local.lock().unwrap();
            // The bulk pass ran without the lock, so settle the question again under it: a session that
            // woke meanwhile waits for the next cycle instead of vanishing mid-turn.
            if prepared
                .purge
                .iter()
                .any(|id| local.sessions.get(id).is_some_and(|s| !quiescent(s)))
            {
                drop(prepared.staging);
                let _ = clear_rewrite(&directory);
                return Ok(Report {
                    generation: local.generation.clone(),
                    deferred,
                    ..Report::default()
                });
            }
            finish(&mut local, prepared, &[])?
        };
        report.probes = probes;
        report.deferred = deferred;
        run_cleanup(
            &directory,
            &cleanup,
            &|paths| self.delete_as_agent(paths),
            &mut report,
        );
        Ok(report)
    }

    /// Retries paths the core's account couldn't remove, as the agent account that owns them. The child
    /// is this same binary with a hidden command, handed exact paths on stdin; it gains nothing, since
    /// the agent could already delete its own files.
    fn delete_as_agent(
        &self,
        paths: &[CleanupPath],
    ) -> Vec<std::result::Result<Option<u64>, String>> {
        let refused = |why: String| paths.iter().map(|_| Err(why.clone())).collect::<Vec<_>>();
        let Some(policy) = &self.config.storage else {
            return refused("permission denied, and no agent account is configured".into());
        };
        let Ok(exe) = std::env::current_exe() else {
            return refused("permission denied".into());
        };
        let mut command = tokio::process::Command::new(exe);
        command
            .env_clear()
            .arg("--purge-paths")
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::null());
        if runtime::linux::as_agent(&mut command, policy.agent_uid, policy.agent_gid, None, true)
            .is_err()
        {
            return refused("permission denied, and the agent identity couldn't be taken".into());
        }
        let mut command = command.into_std();
        let Ok(mut child) = command.spawn() else {
            return refused("permission denied, and the cleanup child wouldn't start".into());
        };
        if let Some(mut stdin) = child.stdin.take() {
            let _ = stdin.write_all(&serde_json::to_vec(paths).unwrap_or_default());
        }
        let Ok(output) = child.wait_with_output() else {
            return refused("permission denied".into());
        };
        let answers: Vec<Value> = serde_json::from_slice(&output.stdout).unwrap_or_default();
        if answers.len() != paths.len() {
            return refused("permission denied, and the cleanup child didn't answer".into());
        }
        answers
            .iter()
            .map(|a| match a["error"].as_str() {
                Some(why) => Err(why.to_owned()),
                None => Ok(a["bytes"].as_u64()),
            })
            .collect()
    }
}

/// The hidden cleanup child: exact paths in, one answer each out. It refuses anything that isn't an
/// absolute path with real depth, so a bug upstream can't hand it a root or a home.
pub fn purge_paths_cli() -> io::Result<()> {
    let mut input = Vec::new();
    io::stdin().read_to_end(&mut input)?;
    let paths: Vec<CleanupPath> = serde_json::from_slice(&input).map_err(io::Error::other)?;
    let answers: Vec<Value> = paths
        .iter()
        .map(|item| {
            if !item.path.is_absolute() || item.path.components().count() < 4 {
                return json!({"error":"refused an implausible cleanup path"});
            }
            match delete_path(item) {
                Ok(bytes) => json!({"bytes":bytes}),
                Err(why) => json!({"error":why}),
            }
        })
        .collect();
    println!("{}", serde_json::to_string(&answers).map_err(io::Error::other)?);
    Ok(())
}

// ---------------------------------------------------------------- the offline command

const CLI_HELP: &str = "Usage: cloudroom purge-sessions --state-dir DIR [options] [SESSION_ID...]

Permanently removes sessions from a stopped core's journal, with the copies
outside it that can be proven theirs. The same tested rewrite routine deletes
use. Nothing runs without --yes; without it, this is a dry run.

Options:
  --state-dir DIR        The core's CLOUDROOM_STATE_DIR (required)
  --ids-file FILE        Session IDs, one per line (# comments allowed)
  --probes               Also select sessions marked origin=test
  --older-than-days N    With --probes, only those quiet at least N days (default 0)
  --inventory            List every session (IDs and counts, never titles) and exit
  --no-tombstones        Don't keep tombstones for the purged IDs (a GUI that
                         still holds a copy could then offer it back)
  --allow-external-history
                         Rewrite even though records were saved to an external
                         API. The API's copy is NOT deleted and its sequences
                         will no longer match this journal.
  --yes                  Actually purge. Stop the core first, and take the
                         stage snapshot before you do.

Children and continuation chains always go with a named session; the dry run
lists the whole cascade, the survivors, and every file outside the journal
that would be removed.";

/// `cloudroom purge-sessions`: the one-time cleanup's hands. It opens the journal the way the core does,
/// so a running core refuses it by lock, and a crash-interrupted rewrite gets finished before anything
/// is planned.
pub fn cli(args: &[String]) -> io::Result<i32> {
    let mut state_dir = None;
    let mut ids: Vec<String> = Vec::new();
    let (mut probes, mut inventory, mut yes, mut tombstones, mut external) =
        (false, false, false, true, false);
    let mut older_than_days: u64 = 0;
    let mut args = args.iter();
    while let Some(arg) = args.next() {
        let value = |args: &mut std::slice::Iter<'_, String>, name: &str| {
            args.next()
                .cloned()
                .ok_or_else(|| io::Error::other(format!("{name} needs a value")))
        };
        match arg.as_str() {
            "--state-dir" => state_dir = Some(PathBuf::from(value(&mut args, "--state-dir")?)),
            "--ids-file" => {
                let text = fs::read_to_string(value(&mut args, "--ids-file")?)?;
                ids.extend(
                    text.lines()
                        .map(|l| l.split('#').next().unwrap_or("").trim().to_owned())
                        .filter(|l| !l.is_empty()),
                );
            }
            "--older-than-days" => {
                older_than_days = value(&mut args, "--older-than-days")?
                    .parse()
                    .map_err(|_| io::Error::other("--older-than-days needs a number"))?
            }
            "--probes" => probes = true,
            "--inventory" => inventory = true,
            "--yes" => yes = true,
            "--dry-run" => yes = false,
            "--no-tombstones" => tombstones = false,
            "--allow-external-history" => external = true,
            "--help" | "-h" => {
                println!("{CLI_HELP}");
                return Ok(0);
            }
            other if other.starts_with('-') => {
                eprintln!("Unknown option {other}.\n\n{CLI_HELP}");
                return Ok(2);
            }
            id => ids.push(id.to_owned()),
        }
    }
    let Some(directory) = state_dir else {
        eprintln!("--state-dir is required.\n\n{CLI_HELP}");
        return Ok(2);
    };
    let mut local = Local::open(&directory).map_err(|e| {
        if e.kind() == io::ErrorKind::WouldBlock {
            io::Error::other(
                "the core is running and holds the journal. Stop it first (systemctl stop cloudroom), then run this again.",
            )
        } else {
            e
        }
    })?;
    if inventory {
        print_inventory(&local);
        return Ok(0);
    }
    if local.journal.saved() > 0 && !external {
        eprintln!(
            "Refusing: {} records were saved to an external API, which holds these sequences and has no delete. A rewrite here wouldn't delete the API's copy. Pass --allow-external-history only if that's understood.",
            local.journal.saved()
        );
        return Ok(1);
    }
    let named = ids.len();
    let unknown: Vec<_> = ids
        .iter()
        .filter(|id| !local.sessions.contains_key(*id))
        .cloned()
        .collect();
    if !unknown.is_empty() {
        let (dead, missing): (Vec<_>, Vec<_>) = unknown
            .into_iter()
            .partition(|id| local.tombstones.contains_key(id));
        if !dead.is_empty() {
            eprintln!("Already purged, nothing to do for: {}", dead.join(" "));
        }
        if !missing.is_empty() {
            eprintln!(
                "No such session in this journal: {}. Nothing was purged; check the IDs against --inventory.",
                missing.join(" ")
            );
            return Ok(1);
        }
    }
    let mut seeds: BTreeSet<String> = ids
        .into_iter()
        .filter(|id| local.sessions.contains_key(id))
        .collect();
    if probes {
        let cutoff = now_ms().saturating_sub(older_than_days * 24 * 60 * 60 * 1000);
        seeds.extend(
            local
                .sessions
                .values()
                .filter(|s| local.is_test(&s.session_id))
                .filter(|s| {
                    s.last_activity
                        .into_iter()
                        .chain(s.created_at)
                        .chain(s.attention_at)
                        .max()
                        .unwrap_or(0)
                        <= cutoff
                })
                .map(|s| s.session_id.clone()),
        );
    }
    if seeds.is_empty() {
        if named > 0 {
            // Everything named is already purged, so a deploy script can run this again safely.
            return Ok(0);
        }
        eprintln!("Nothing selected. Name session IDs, or pass --probes, or see --inventory.");
        return Ok(1);
    }
    let purge = local.cascade(&seeds);
    let upto = local.journal.last();
    // The dry run prepares the real staging journal, because that's the only honest way to count what a
    // rewrite would keep. It cleans the staging up again before it exits.
    let prepared = prepare(&directory, purge.clone(), upto)?;
    let cleanup = collect_cleanup(&local, &purge, &prepared.refs);
    let survivors = local.sessions.len() - purge.len();
    let records_after = prepared.staging.journal.last();
    println!(
        "Journal: {} sessions, {} records, {} bytes, generation {}",
        local.sessions.len(),
        upto,
        journal_bytes(&directory),
        local.generation
    );
    println!(
        "\n{} session(s) would go ({} named, {} taken with them as children or continuations):",
        purge.len(),
        seeds.len(),
        purge.len() - seeds.len()
    );
    for id in &purge {
        let s = &local.sessions[id];
        println!(
            "  {id}  {} records, {} bytes, {}{}{}",
            local.sequences.get(id).map_or(0, Vec::len),
            prepared.record_bytes.get(id).copied().unwrap_or(0),
            if s.gone() {
                "deleted"
            } else if s.archived {
                "archived"
            } else {
                "live"
            },
            s.origin().map(|o| format!(", origin {o}")).unwrap_or_default(),
            if seeds.contains(id) { "" } else { ", cascade" }
        );
    }
    let existing: Vec<_> = cleanup
        .paths
        .iter()
        .filter(|p| p.path.symlink_metadata().is_ok())
        .collect();
    println!(
        "\n{} file(s) outside the journal would go, {} bytes:",
        existing.len(),
        existing.iter().map(|p| path_bytes(&p.path)).sum::<u64>()
    );
    for item in &existing {
        println!("  {} {}", item.what, item.path.display());
    }
    if !cleanup.unproven.is_empty() {
        println!("\nLeft alone, because the mapping can't be proven:");
        for line in &cleanup.unproven {
            println!("  {line}");
        }
    }
    println!(
        "\nSurvivors: {survivors} sessions, {records_after} records. Tombstones: {}.",
        if tombstones {
            format!("{} kept, about a hundred bytes each", local.tombstones.len() + purge.len())
        } else {
            "none added (--no-tombstones)".into()
        }
    );
    if !yes {
        drop(prepared.staging);
        clear_rewrite(&directory)?;
        println!("\nDry run: nothing changed. Add --yes to purge, after the stage snapshot.");
        return Ok(0);
    }
    let now = now_ms();
    let ledger: Vec<_> = if tombstones {
        purge.iter().map(|id| (id.clone(), now)).collect()
    } else {
        Vec::new()
    };
    let (mut report, cleanup) = finish(&mut local, prepared, &ledger)?;
    run_cleanup(
        &directory,
        &cleanup,
        &|paths| {
            paths
                .iter()
                .map(|_| Err("permission denied; run this command with sudo to reach the agent account's files".into()))
                .collect()
        },
        &mut report,
    );
    println!(
        "\nPurged {} session(s). Journal: {} -> {} records, {} -> {} bytes, generation {}. {} file(s) and {} bytes removed outside it, {} stderr line(s) dropped.",
        report.purged.len(),
        report.records_before,
        report.records_after,
        report.journal_bytes_before,
        report.journal_bytes_after,
        report.generation,
        report.files_deleted,
        report.file_bytes,
        report.stderr_lines
    );
    println!(
        "Sessions left: {}. Tombstones kept: {}.",
        report.sessions_after,
        local.tombstones.len()
    );
    for line in report.unproven.iter() {
        println!("Left alone: {line}");
    }
    if !report.failures.is_empty() {
        eprintln!("\nThese copies couldn't be removed, and the cleanup list stays for a retry:");
        for line in &report.failures {
            eprintln!("  {line}");
        }
        return Ok(1);
    }
    Ok(0)
}

/// Every session by ID, for building a cleanup list. No titles and no content: the IDs our scripts chose
/// name themselves, and Paul's threads aren't this command's business to print.
fn print_inventory(local: &Local) {
    let mut sessions: Vec<_> = local.sessions.values().collect();
    sessions.sort_by_key(|s| s.created_at.unwrap_or(0));
    println!(
        "{} sessions, {} records, generation {}, {} tombstones",
        sessions.len(),
        local.journal.last(),
        local.generation,
        local.tombstones.len()
    );
    for s in sessions {
        println!(
            "{}  created {}  {} records  {}{}{}{}",
            s.session_id,
            s.created_at.unwrap_or(0),
            local.sequences.get(&s.session_id).map_or(0, Vec::len),
            if s.gone() {
                "deleted"
            } else if s.archived {
                "archived"
            } else {
                "live"
            },
            s.parent_session
                .as_ref()
                .map(|p| format!("  child of {p}"))
                .unwrap_or_default(),
            s.continued_from()
                .map(|f| format!("  continues {f}"))
                .unwrap_or_default(),
            s.origin()
                .map(|o| {
                    format!(
                        "  origin {o}{}",
                        s.origin_label().map(|l| format!(" ({l})")).unwrap_or_default()
                    )
                })
                .unwrap_or_default()
        );
    }
}
