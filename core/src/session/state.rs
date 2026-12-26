//! Replays and appends journal records: the session state machine.
use super::*;

/// Bump when `apply` builds state differently, so older snapshots are replayed from the journal instead.
/// 2: thread metadata folded from legacy records, plus created/attention dates (Zendo cross-Mac sync). The first
/// start on it replays the whole journal once; records behind an old snapshot hold most of that history.
const SNAPSHOT_VERSION: u32 = 2;
/// A busy sandbox wrote up to ~100k records an hour; this bounds the replay after an unplanned stop.
const SNAPSHOT_EVERY: u64 = 20_000;

/// A session's phase. It is saved and sent as the same strings as before, so journals, snapshots and older apps
/// read it unchanged. `Other` keeps a string this Core doesn't know, such as a record without a state ("unknown").
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(from = "String", into = "String")]
pub enum SessionState {
    Pending,
    /// Written by Core v0.1.10-0.1.12; their journals still replay it.
    WaitingForFiles,
    Starting,
    Resuming,
    StartingTurn,
    Running,
    Interrupting,
    Closing,
    Idle,
    Sleeping,
    Suspended,
    Rewinding,
    Closed,
    Failed,
    ProcessLost,
    /// History read from the database, with no session on this machine (history.rs).
    SavedHistoryOnly,
    Other(String),
}

/// An empty state, as the old `String` default was; real sessions always set one.
impl Default for SessionState {
    fn default() -> Self {
        Self::Other(String::new())
    }
}

impl SessionState {
    pub fn name(&self) -> &str {
        match self {
            Self::Pending => "pending",
            Self::WaitingForFiles => "waiting_for_files",
            Self::Starting => "starting",
            Self::Resuming => "resuming",
            Self::StartingTurn => "starting_turn",
            Self::Running => "running",
            Self::Interrupting => "interrupting",
            Self::Closing => "closing",
            Self::Idle => "idle",
            Self::Sleeping => "sleeping",
            Self::Suspended => "suspended",
            Self::Rewinding => "rewinding",
            Self::Closed => "closed",
            Self::Failed => "failed",
            Self::ProcessLost => "process_lost",
            Self::SavedHistoryOnly => "saved_history_only",
            Self::Other(name) => name,
        }
    }
}

impl From<String> for SessionState {
    fn from(name: String) -> Self {
        match name.as_str() {
            "pending" => Self::Pending,
            "waiting_for_files" => Self::WaitingForFiles,
            "starting" => Self::Starting,
            "resuming" => Self::Resuming,
            "starting_turn" => Self::StartingTurn,
            "running" => Self::Running,
            "interrupting" => Self::Interrupting,
            "closing" => Self::Closing,
            "idle" => Self::Idle,
            "sleeping" => Self::Sleeping,
            "suspended" => Self::Suspended,
            "rewinding" => Self::Rewinding,
            "closed" => Self::Closed,
            "failed" => Self::Failed,
            "process_lost" => Self::ProcessLost,
            "saved_history_only" => Self::SavedHistoryOnly,
            _ => Self::Other(name),
        }
    }
}

impl From<SessionState> for String {
    fn from(state: SessionState) -> Self {
        match state {
            SessionState::Other(name) => name,
            known => known.name().to_owned(),
        }
    }
}

/// The replayed state at journal position `sequence`, so startup replays only newer records.
/// Listing and reading every record took over a minute in a sandbox with ~500k of them.
#[derive(Serialize, Deserialize)]
struct Snapshot<S = Vec<Saved>, Q = BTreeMap<String, Vec<u64>>> {
    version: u32,
    sequence: u64,
    sessions: S,
    sequences: Q,
}

#[derive(Serialize, Deserialize)]
struct Saved<S = Session> {
    session: S,
    derived: Derived,
}

/// Fields `apply` builds that the session API leaves out (`serde(skip)`). Any new one belongs here too.
#[derive(Serialize, Deserialize)]
struct Derived {
    failure: Option<String>,
    has_dispatched: bool,
    #[serde(default)]
    fresh_context: bool,
    #[serde(default)]
    first_prompt: Option<String>,
    last_activity: Option<u64>,
    last_prompt_state: Option<String>,
    last_prompt_error: Option<String>,
    model: Option<String>,
    storage_warned: bool,
    recovery_attempted: bool,
    close_request: Option<String>,
    harness_pid: Option<u32>,
    usage_limited: bool,
    #[serde(default)]
    usage_resets_ms: Option<u64>,
    #[serde(default)]
    resume_loop: Option<String>,
    #[serde(default)]
    resume_spent: Vec<String>,
    #[serde(default)]
    limit_episode: u64,
    #[serde(default)]
    limit_resumes: u32,
    #[serde(default)]
    resume_refused: bool,
    #[serde(default)]
    resume_plan_only: bool,
    #[serde(default)]
    guarded_turn: bool,
    #[serde(default)]
    replies: Vec<(String, String)>,
    #[serde(default)]
    tokens: tokens::Tokens,
    /// Missing in snapshots from before token counting: their base is unknown, so the next reading only sets it.
    #[serde(default)]
    tokens_restored: Option<bool>,
    /// Missing in snapshots from before Antigravity's segments were counted. A session restored without
    /// one folds its next segment whole, which is right: no segment survives the restart that took the
    /// snapshot's harness with it.
    #[serde(default)]
    usage_anchor: Option<(String, tokens::Tokens)>,
    #[serde(default)]
    auto_compact_window: Option<u64>,
}

/// Explicit auto-compact window change: `Some(Some(w))` sets `w` (>= 100k), `Some(None)` clears (`0`), `None` inherits.
pub(super) fn auto_compact_window_update(input: &Value) -> Option<Option<u64>> {
    input
        .get("auto_compact_window")
        .and_then(Value::as_u64)
        .map(|w| (w >= 100_000).then_some(w))
}

impl Derived {
    fn of(s: &Session) -> Self {
        Self {
            failure: s.failure.clone(),
            has_dispatched: s.has_dispatched,
            fresh_context: s.fresh_context,
            first_prompt: s.first_prompt.clone(),
            last_activity: s.last_activity,
            last_prompt_state: s.last_prompt_state.clone(),
            last_prompt_error: s.last_prompt_error.clone(),
            model: s.model.clone(),
            storage_warned: s.storage_warned,
            recovery_attempted: s.recovery_attempted,
            close_request: s.close_request.clone(),
            harness_pid: s.harness_pid,
            usage_limited: s.usage_limited,
            usage_resets_ms: s.usage_resets_ms,
            resume_loop: s.resume_loop.clone(),
            resume_spent: s.resume_spent.clone(),
            limit_episode: s.limit_episode,
            resume_plan_only: s.resume_plan_only,
            guarded_turn: s.guarded_turn,
            limit_resumes: s.limit_resumes,
            resume_refused: s.resume_refused,
            replies: s.replies.clone(),
            tokens: s.tokens,
            tokens_restored: Some(s.tokens_restored),
            usage_anchor: s.usage_anchor.clone(),
            auto_compact_window: s.auto_compact_window,
        }
    }

    fn restore(self, s: &mut Session) {
        s.failure = self.failure;
        s.has_dispatched = self.has_dispatched;
        s.fresh_context = self.fresh_context;
        s.first_prompt = self.first_prompt;
        s.last_activity = self.last_activity;
        s.last_prompt_state = self.last_prompt_state;
        s.last_prompt_error = self.last_prompt_error;
        s.model = self.model;
        s.storage_warned = self.storage_warned;
        s.recovery_attempted = self.recovery_attempted;
        s.close_request = self.close_request;
        s.harness_pid = self.harness_pid;
        s.usage_limited = self.usage_limited;
        s.usage_resets_ms = self.usage_resets_ms;
        s.resume_loop = self.resume_loop;
        s.resume_spent = self.resume_spent;
        s.limit_episode = self.limit_episode;
        s.limit_resumes = self.limit_resumes;
        s.resume_refused = self.resume_refused;
        s.resume_plan_only = self.resume_plan_only;
        s.guarded_turn = self.guarded_turn;
        s.replies = self.replies;
        s.tokens = self.tokens;
        s.tokens_restored = self.tokens_restored.unwrap_or(true);
        s.usage_anchor = self.usage_anchor;
        s.auto_compact_window = self.auto_compact_window;
    }
}

/// The thread-metadata fields the Core owns for cross-Mac sync. Anything else a GUI sends is refused at the API.
pub(crate) const META_FIELDS: &[&str] = &[
    "title", "pin", "archived", "gone", "project", "parent", "section", "visibility",
    "identity", "reasoning", "boundary", "modes",
];

/// Whether a title value carries a real name, as opposed to only the fallback a GUI derived from the
/// first prompt. A fallback is not a title, so it never defends the field against one and never wipes one.
fn named(value: &Value) -> bool {
    value["title"].as_str().is_some_and(|t| !t.is_empty())
}

/// Whether a patch wins its field: newer by (`changed_at`, `request_id`), so a repeat of the held patch loses and
/// appends nothing. `gone` is terminal in both directions — a delete made offline still deletes when it lands, and
/// nothing edits a thread that's gone. Titles have one rule ahead of the clock: a real name beats a fallback-only
/// entry whatever their times say, and a patch without a name never replaces one that has it. Without that, the
/// first Mac to sync a thread it only knew by its first prompt would claim the field with `title: null`, and the
/// Mac holding the real name could neither send it nor keep it through the pull.
pub(super) fn meta_applies(
    s: &Session,
    field: &str,
    value: &Value,
    changed_at: u64,
    request_id: &str,
) -> bool {
    if !META_FIELDS.contains(&field) {
        return false;
    }
    if field == "gone" {
        return !s.thread_meta.contains_key("gone");
    }
    if s.thread_meta.contains_key("gone") {
        return false;
    }
    match s.thread_meta.get(field) {
        None => true,
        Some(held) => {
            if field == "title" && named(value) != named(&held["value"]) {
                return named(value);
            }
            (changed_at, request_id)
                > (
                    held["changed_at"].as_u64().unwrap_or_default(),
                    held["request_id"].as_str().unwrap_or_default(),
                )
        }
    }
}

/// Stores one metadata field and keeps the fields older GUIs read (title, pinned, archived, reasoning) in step.
/// `force` is for the Core's own records — an agent rename or archive happens now, whatever a Mac's clock said —
/// and it never moves the held time backwards, so a stale patch can't slip in behind it.
pub(super) fn apply_thread_meta(
    s: &mut Session,
    field: &str,
    value: Value,
    changed_at: u64,
    request_id: &str,
    force: bool,
) -> bool {
    if !force && !meta_applies(s, field, &value, changed_at, request_id) {
        return false;
    }
    if field != "gone" && s.thread_meta.contains_key("gone") && !force {
        return false;
    }
    let changed_at = if force {
        changed_at.max(
            s.thread_meta
                .get(field)
                .and_then(|e| e["changed_at"].as_u64())
                .unwrap_or_default(),
        )
    } else {
        changed_at
    };
    match field {
        "title" => s.title = value["title"].as_str().filter(|t| !t.is_empty()).map(str::to_owned),
        "pin" => s.pinned = value["pinned_at"].is_number(),
        "archived" => {
            s.archived = value["archived_at"].is_number();
            if !s.archived {
                s.thread_reports.retain(|r| r["kind"] != "archived");
            }
        }
        // Gone archives too, so a GUI that predates sync sees something sane.
        "gone" => s.archived = true,
        "reasoning" => {
            if let Some(level) = value["reasoning"].as_str() {
                s.reasoning = Some(level.to_owned());
            }
        }
        _ => {}
    }
    s.thread_meta.insert(
        field.to_owned(),
        json!({"value":value,"changed_at":changed_at,"request_id":request_id}),
    );
    true
}

/// Folds one of the Core's own records into thread metadata, timed by the record.
fn fold_meta(s: &mut Session, record: &Record, field: &str, value: Value) {
    let at = record.timestamp_ms.unwrap_or_default();
    apply_thread_meta(s, field, value, at, &format!("core_{}", record.sequence), true);
}

impl Local {
    /// Opens the journal and rebuilds the sessions: from a usable snapshot, then the records after it.
    /// A missing, unreadable, older or too-new snapshot means a full replay.
    pub(super) fn open(directory: &std::path::Path) -> io::Result<Self> {
        let mut snapshot = None;
        let journal = Journal::open_from(directory, || {
            snapshot = Journal::read_snapshot(directory)
                .and_then(|bytes| serde_json::from_slice::<Snapshot>(&bytes).ok())
                .filter(|s| s.version == SNAPSHOT_VERSION);
            snapshot.as_ref().map_or(0, |s| s.sequence)
        })?;
        let (changed, _) = watch::channel(journal.last());
        // After the lock and any interrupted rewrite (outbox.rs), so the ledger read here is the one that
        // swapped in with this journal.
        let (generation, tombstones) = super::purge::load_ledger(directory)?;
        let mut local = Local {
            generation,
            tombstones,
            journal_bytes: None,
            loud: journal.last(),
            journal,
            sessions: BTreeMap::new(),
            sequences: BTreeMap::new(),
            changed,
            database_available: true,
            report_waits: false,
            draining: false,
            snapshot_at: 0,
            browser: sleep::Browser::Paused,
            browser_owner: None,
        };
        if let Some(snapshot) = snapshot.filter(|s| s.sequence <= local.journal.last()) {
            for Saved {
                mut session,
                derived,
            } in snapshot.sessions
            {
                derived.restore(&mut session);
                local.sessions.insert(session.session_id.clone(), session);
            }
            local.sequences = snapshot.sequences;
            local.snapshot_at = snapshot.sequence;
        }
        for sequence in local.snapshot_at + 1..=local.journal.last() {
            let record: Record = serde_json::from_slice(&local.journal.read(sequence)?)?;
            if record.sequence != sequence {
                return Err(io::Error::other("journal sequence mismatch"));
            }
            local.apply(&record)?;
            // A first replay of a large journal can outlast the wake's wait, which then restarts Core.
            // Saved progress lets that next start continue from here.
            if sequence >= local.snapshot_at + SNAPSHOT_EVERY {
                local.snapshot(sequence);
            }
        }
        Ok(local)
    }

    /// Saves the replayed state. A failure only costs a longer replay at the next start.
    pub(super) fn save_snapshot(&mut self) {
        self.snapshot(self.journal.last());
    }

    /// `sequence` is the last record the state includes.
    fn snapshot(&mut self, sequence: u64) {
        if sequence == self.snapshot_at {
            return;
        }
        let snapshot = Snapshot {
            version: SNAPSHOT_VERSION,
            sequence,
            sessions: (self.sessions.values())
                .map(|session| Saved {
                    session,
                    derived: Derived::of(session),
                })
                .collect::<Vec<_>>(),
            sequences: &self.sequences,
        };
        // A failure waits for the next scheduled save rather than retrying on every record.
        self.snapshot_at = sequence;
        match serde_json::to_vec(&snapshot).map(|bytes| self.journal.write_snapshot(&bytes)) {
            Ok(Ok(())) => {}
            Ok(Err(error)) => eprintln!("Zendo could not save the replay snapshot: {error}"),
            Err(error) => eprintln!("Zendo could not encode the replay snapshot: {error}"),
        }
    }

    pub(super) fn agent_counts(&self) -> AgentCounts {
        let mut counts = AgentCounts::default();
        for session in self.sessions.values() {
            match session.dashboard_state() {
                "working" => counts.working += 1,
                "queued" => counts.queued += 1,
                "waiting" => counts.waiting += 1,
                "sleeping" => counts.sleeping += 1,
                "failed" => counts.failed += 1,
                _ => {}
            }
            // An archived thread's leftover jobs, or a low-disk pause, never keep the sandbox awake.
            if !session.archived && !session.storage_paused {
                if session.has_background_jobs() {
                    counts.background += 1;
                }
                if session.has_awaited_background_jobs() {
                    counts.awaited += 1;
                }
            }
            counts.last_activity = counts.last_activity.max(session.last_activity);
        }
        counts
    }

    pub(super) fn finish_receipt(&mut self, id: &str, request: &str, state: &str) -> Result<()> {
        self.finish_receipt_with(id, request, state, None)
    }

    pub(super) fn finish_receipt_with(
        &mut self,
        id: &str,
        request: &str,
        state: &str,
        error: Option<String>,
    ) -> Result<()> {
        let mut receipt = self
            .sessions
            .get(id)
            .and_then(|s| s.receipts.get(request))
            .cloned()
            .ok_or(Error::NotFound)?;
        if matches!(
            receipt.state.as_str(),
            "completed" | "interrupted" | "failed" | "unknown_after_restart" | "cancelled"
        ) || receipt.state == state
        {
            return Ok(());
        }
        receipt.state = state.into();
        if error.is_some() {
            receipt.error = error;
        }
        // A turn its parent hears of keeps when it ended, after any other of its turns, also within a millisecond: the
        // parent's reports keep the order the turns ended in, and a self-started one says when the child went quiet (#217).
        if matches!(receipt.command.as_str(), "prompt" | "auto") && state != "cancelled" {
            let last = (self.sessions[id].receipts.values())
                .filter_map(|r| r.input["ended"].as_u64())
                .max();
            receipt.input["ended"] = json!(now_ms().max(last.map_or(0, |at| at + 1)));
        }
        self.append(
            id,
            "receipt",
            serde_json::to_value(&receipt).map_err(io::Error::other)?,
            None,
        )?;
        super::children::supersede(self, id, &receipt)
    }

    pub(super) fn fail_pending(&mut self, id: &str) -> Result<()> {
        self.fail_pending_because(id, None)
    }

    /// Fail queued prompts, keeping the cause on each receipt (ADR 0123).
    pub(super) fn fail_pending_because(&mut self, id: &str, cause: Option<&str>) -> Result<()> {
        for request in self.sessions[id].queue.clone() {
            self.finish_receipt_with(id, &request, "failed", cause.map(str::to_owned))?;
        }
        // A compaction waiting for an agent that won't come back never holds the session.
        if let Some(request) = self.sessions[id].compact_request.clone() {
            self.finish_receipt_with(id, &request, "failed", cause.map(str::to_owned))?;
        }
        Ok(())
    }

    pub(super) fn apply(&mut self, record: &Record) -> io::Result<()> {
        if record.kind == "teleport" {
            let before = self.sequences.get(&record.session_id).map_or(0, Vec::len);
            for data in std::iter::once(&record.data["receipt"]).chain(
                record.data["prompts"]
                    .as_array()
                    .ok_or_else(|| io::Error::other("invalid imported prompts"))?,
            ) {
                self.apply(&Record {
                    kind: "receipt".into(),
                    data: data.clone(),
                    native: None,
                    ..record.clone()
                })?;
            }
            let session = self.sessions.get_mut(&record.session_id).unwrap();
            session.native_id = Some(
                record.data["native_id"]
                    .as_str()
                    .ok_or_else(|| io::Error::other("missing imported identity"))?
                    .into(),
            );
            session.native_path = Some(
                record.data["native_path"]
                    .as_str()
                    .ok_or_else(|| io::Error::other("missing imported history"))?
                    .into(),
            );
            // A chat that arrived whole starts at its end (ADR 20261104-012035). Older records copy it from the start.
            if let Some(cursor) = record.data.get("native_cursor") {
                session.native_cursor = cursor.clone();
                session.native_offset = cursor["offset"].as_u64().unwrap_or(0);
            }
            session.state = SessionState::Suspended;
            session.tokens_restored = true;
            let sequences = self.sequences.entry(record.session_id.clone()).or_default();
            sequences.truncate(before);
            sequences.push(record.sequence);
            return Ok(());
        }
        let session = self
            .sessions
            .entry(record.session_id.clone())
            .or_insert_with(|| Session {
                session_id: record.session_id.clone(),
                state: SessionState::Starting,
                ..Session::default()
            });
        session.last_sequence = record.sequence;
        if session.created_at.is_none() {
            session.created_at = record.timestamp_ms;
        }
        if matches!(record.kind.as_str(), "text_delta" | "thinking_delta")
            && record.data["delta"].as_str().is_some_and(|s| !s.is_empty())
        {
            session.teleport_output = true;
        }
        // Lifecycle bookkeeping, such as restart recovery, is not user or agent activity. Neither are a harness's
        // environment notices, such as Codex's `skills/changed` after skills sync: they would keep idle work awake.
        let notice = record.kind == "native_event"
            && record.data["method"].as_str().is_some_and(|method| {
                ["skills/", "account/", "mcpServer/", "config/"]
                    .iter()
                    .any(|prefix| method.starts_with(prefix))
            });
        if !notice
            && !matches!(
                record.kind.as_str(),
                "state"
                    | "harness"
                    | "workspace"
                    | "launch_reasoning"
                    | "native_identity"
                    | "native_history_unavailable"
                    | "parent_report"
                    | "child_state"
                    | "child_start_state"
                    | "own_child"
                    | "thread_report"
                    | "continuing"
                    | "continued"
                    | "thread_meta"
            )
        {
            session.last_activity = record.timestamp_ms.or(session.last_activity);
        }
        match record.kind.as_str() {
            "receipt" => {
                let receipt = serde_json::from_value::<Receipt>(record.data.clone())?;
                // Only its first record sets the parent, so a later copy cannot undo a detach.
                if receipt.command == "start" && !session.receipts.contains_key(&receipt.request_id)
                {
                    session.parent_session =
                        receipt.input["parent_session"].as_str().map(str::to_owned);
                }
                if receipt.command == "start" {
                    if session.parent_session.is_some()
                        && receipt.state == "accepted"
                        && !session.receipts.contains_key(&receipt.request_id)
                    {
                        let task = Receipt {
                            request_id: receipt.request_id.replacen("child_", "task_", 1),
                            command: "prompt".into(),
                            input: if receipt.input["service_tier"].is_string() {
                                json!({"text":receipt.input["prompt"],"reasoning":receipt.input["reasoning"],"service_tier":receipt.input["service_tier"]})
                            } else {
                                json!({"text":receipt.input["prompt"],"reasoning":receipt.input["reasoning"]})
                            },
                            state: "accepted".into(),
                            model: None,
                            provider: None,
                            workspace: None,
                            error: None,
                        };
                        prompt::apply(&mut session.prompts, &task);
                        session.queue.push(task.request_id.clone());
                        session.receipts.insert(task.request_id.clone(), task);
                        session.state = SessionState::Pending;
                    }
                    session.workspace = receipt.workspace.clone().or(session.workspace.clone());
                    if receipt.state == "accepted"
                        && !session.receipts.contains_key(&receipt.request_id)
                    {
                        session.state = SessionState::Pending;
                    }
                    // Completing this receipt must not erase a default captured after it was accepted.
                    if let Some(level) = receipt.input["reasoning"].as_str() {
                        session.reasoning = Some(level.to_owned());
                    }
                    if receipt.model.is_some() {
                        session.model = receipt.model.clone();
                    }
                    if receipt.provider.is_some() {
                        session.provider = receipt.provider.clone();
                    }
                    session.harness = serde_json::from_value(
                        receipt
                            .input
                            .get("harness")
                            .cloned()
                            .unwrap_or(json!("codex")),
                    )?;
                }
                if receipt.state == "accepted"
                    && !session.receipts.contains_key(&receipt.request_id)
                {
                    if receipt.command == "stop" {
                        let agent = super::thread::agent_stop(&receipt.request_id);
                        session.agent_paused =
                            agent && (session.agent_paused || !session.queue_paused);
                        session.queue_paused = true;
                    }
                    // Only a resume without `keep_paused` lifts the pause; older journals never have it.
                    if receipt.command == "resume" && receipt.input["keep_paused"] != true {
                        session.queue_paused = false;
                    }
                }
                if receipt.command == "close" {
                    session.close_request = Some(receipt.request_id.clone());
                }
                if receipt.command == "start" && session.title.is_none() {
                    session.title = receipt.input["title"].as_str().map(str::to_owned);
                    if let Some(title) = session.title.clone().filter(|t| !t.is_empty()) {
                        // Only an agent-spawned child starts with a name (children.rs); the GUI's own starts
                        // never carried one. That spawn name goes in at a floor of 0 and never over an entry
                        // already held, rather than forced at the record's time: a name any Mac has since
                        // given the thread — a rename the old build couldn't send, included — must beat it,
                        // while a Mac that merely adopted this same name has nothing to claim it with.
                        if !session.thread_meta.contains_key("title") {
                            apply_thread_meta(
                                session,
                                "title",
                                json!({"title":title,"title_fallback":null}),
                                0,
                                &format!("core_{}", record.sequence),
                                true,
                            );
                        }
                    }
                }
                // Which computer last used the thread, and a user's prompt cancelling an archive the agent made (#237).
                if matches!(
                    receipt.command.as_str(),
                    "prompt" | "steer" | "edit" | "rewind"
                ) && receipt.state == "accepted"
                    && !session.receipts.contains_key(&receipt.request_id)
                {
                    if receipt.request_id.starts_with("app_") {
                        session.last_app_prompt = Some(
                            json!({"request_id":receipt.request_id,"sequence":record.sequence}),
                        );
                    }
                    if super::user_request(&receipt.request_id) {
                        session
                            .thread_reports
                            .retain(|report| report["kind"] != "archived");
                    }
                }
                if receipt.command == "prompt" {
                    // Acceptance is also queue insertion: one fsynced record, including
                    // legacy receipts whose separate enqueue write never finished.
                    if receipt.state == "accepted"
                        && !session.receipts.contains_key(&receipt.request_id)
                    {
                        // A compaction's follow-up (`first`) runs right after it, before older messages.
                        if receipt.input["first"] == true {
                            session.queue.insert(0, receipt.request_id.clone());
                        } else {
                            session.queue.push(receipt.request_id.clone());
                        }
                        session.recovery_attempted = false; // A new user request permits one recovery.
                        session.usage_limited = false;
                        session.usage_resets_ms = None;
                        if let Some(window) = auto_compact_window_update(&receipt.input) {
                            session.auto_compact_window = window;
                        }
                        session.resume_plan_only = false;
                        // Only the resume loop's own prompt counts toward the cap, not a notice, switch, or user's.
                        if session.resume_loop.as_deref().is_some_and(|id| {
                            super::accounts::loop_request(id, &receipt.request_id)
                        }) {
                            session.limit_resumes += 1;
                        }
                        // Any accepted prompt ends this limit: its loop retires now, so a limit that hits again
                        // at once gets a loop with its own schedule, never this one.
                        session.resume_spent.extend(session.resume_loop.take());
                    }
                    // A prompt's effort is the session's from now on, so the other Mac reads the pick back
                    // instead of the level the session started with.
                    if receipt.state == "accepted"
                        && let Some(level) = receipt.input["reasoning"].as_str()
                    {
                        session.reasoning = Some(level.to_owned());
                    }
                    if !matches!(receipt.state.as_str(), "accepted" | "running" | "delivered") {
                        // A turn ending or failing is what wants attention, timed by the Core — never by
                        // when a Mac happened to replay it.
                        if receipt.state != "cancelled"
                            && let Some(at) = record.timestamp_ms
                        {
                            session.attention_at = Some(session.attention_at.map_or(at, |old| old.max(at)));
                        }
                        session.queue.retain(|id| id != &receipt.request_id);
                        if receipt.state != "cancelled" {
                            session.last_prompt_state = Some(receipt.state.clone());
                            session.last_prompt_error = receipt.error.clone();
                        }
                    }
                    if matches!(receipt.state.as_str(), "completed" | "interrupted") {
                        session.recovery_attempted = false; // Healthy progress permits a later recovery.
                    }
                    if receipt.state == "completed" {
                        session.limit_resumes = 0;
                    }
                }
                if receipt.command == "cancel"
                    && matches!(receipt.state.as_str(), "accepted" | "completed")
                    && let Some(target) = receipt.input["target_request_id"].as_str()
                {
                    session.queue.retain(|id| id != target);
                }
                // The user's model pick (`model`): the session's model and effort from now on, restarts included.
                if receipt.command == "model"
                    && receipt.state == "accepted"
                    && !session.receipts.contains_key(&receipt.request_id)
                {
                    session.model = receipt.input["model"].as_str().map(str::to_owned);
                    if let Some(level) = receipt.input["reasoning"].as_str() {
                        session.reasoning = Some(level.to_owned());
                    }
                }
                if receipt.command == "reorder"
                    && receipt.state == "accepted"
                    && !session.receipts.contains_key(&receipt.request_id)
                    && let Some(order) = receipt.input["order"].as_array()
                {
                    // Listed requests go first in the new order. Anything queued since, or
                    // missing from a stale list, keeps its place after them. Before any turn ran, the first prompt
                    // stays first unless listed: apps hide it from the queue they reorder (#2628).
                    let pinned = (session.queue.first()).filter(|first| {
                        !session.has_dispatched
                            && session.first_prompt.as_ref() == Some(*first)
                            && !order.contains(&json!(first))
                    });
                    let mut queue: Vec<String> = (pinned.into_iter().map(String::as_str))
                        .chain(order.iter().filter_map(Value::as_str))
                        .filter(|id| session.queue.iter().any(|queued| queued == id))
                        .map(str::to_owned)
                        .collect();
                    let rest: Vec<String> = session
                        .queue
                        .iter()
                        .filter(|id| !queue.contains(id))
                        .cloned()
                        .collect();
                    queue.extend(rest);
                    session.queue = queue;
                }
                if receipt.command == "compact" {
                    let terminal = matches!(
                        receipt.state.as_str(),
                        "completed"
                            | "failed"
                            | "interrupted"
                            | "unknown"
                            | "unknown_after_restart"
                    );
                    session.compacting = !terminal
                        && matches!(
                            receipt.state.as_str(),
                            "accepted" | "delivered" | "running" | "unknown"
                        );
                    session.compact_request = (!terminal).then(|| receipt.request_id.clone());
                }
                if receipt.command == "rewind" && receipt.state == "accepted" {
                    session.rewind_request = Some(receipt.request_id.clone());
                    session.state = SessionState::Rewinding;
                }
                prompt::apply(&mut session.prompts, &receipt);
                session.receipts.insert(receipt.request_id.clone(), receipt);
            }
            "native_identity" => {
                let id = record.data["id"]
                    .as_str()
                    .ok_or_else(|| io::Error::other("missing native identity"))?;
                // Before its first turn there is no chat to lose: a fresh start replaces it (Manager::relaunch).
                let changed = session.native_id.as_deref().is_some_and(|old| old != id);
                if changed && record.data["replaced"] != true && session.has_dispatched {
                    return Err(io::Error::other("native identity changed"));
                }
                if changed {
                    session.native_cursor = Value::Null;
                    session.native_offset = 0;
                }
                session.native_id = Some(id.into());
                session.fresh_context = false;
                if let Some(capabilities) = record.data.get("capabilities") {
                    session.capabilities = capabilities.clone();
                }
                if let Some(model) = record.data["model"].as_str() {
                    session.model = Some(model.into());
                }
                if let Some(provider) = record.data["provider"].as_str() {
                    session.provider = Some(provider.into());
                }
                if let Some(path) = record.data["path"].as_str() {
                    session.native_path = Some(path.into());
                }
            }
            "native_record" => {
                session.native_cursor = runtime::checkpoint(
                    session.harness,
                    &session.native_cursor,
                    &record.data,
                    record.native.as_deref(),
                )?;
                session.native_offset = session.native_cursor["offset"].as_u64().unwrap_or(0);
            }
            "state" => {
                session.state = SessionState::from(
                    record.data["state"]
                        .as_str()
                        .unwrap_or("unknown")
                        .to_owned(),
                );
                // A prompt's turn takes its `plan_only` guard; a turn the harness started itself keeps the one before.
                if session.state == SessionState::StartingTurn
                    && let Some(receipt) = record.data["request_id"]
                        .as_str()
                        .and_then(|request| session.receipts.get(request))
                    && receipt.command != "auto"
                {
                    session.guarded_turn = receipt.input["plan_only"] == true;
                }
                if matches!(session.state, SessionState::Failed | SessionState::ProcessLost)
                    && let Some(at) = record.timestamp_ms
                {
                    session.attention_at = Some(session.attention_at.map_or(at, |old| old.max(at)));
                }
                session.failure = matches!(
                    session.state,
                    SessionState::Failed | SessionState::ProcessLost
                )
                .then(|| {
                    let reason = record.data["reason"].as_str().unwrap_or("unknown cause");
                    match record.data["stderr"].as_str() {
                        Some(stderr) => format!("{reason}\n{stderr}"),
                        None => reason.into(),
                    }
                });
                if matches!(
                    session.state,
                    SessionState::Resuming | SessionState::Suspended
                ) && record.data["recovery"] == true
                {
                    session.recovery_attempted = true;
                }
                if let Some(error) = record.data["startup_error"].as_str() {
                    session.startup_error = Some(error.into());
                    session.startup_reason = record.data["reason"].as_str().map(str::to_owned);
                } else if record.data["reason"] == "native resume or process cleanup failed" {
                    session.startup_error = Some("resume_failed".into());
                    session.startup_reason = Some("native resume or process cleanup failed".into());
                } else if session.state == SessionState::Idle {
                    session.startup_error = None;
                    session.startup_reason = None;
                }
                // The silence notice's clock: when this turn began, kept while its agent sends nothing (ADR 20261128-121637).
                let request = record.data["request_id"].as_str();
                session.starting_since = match session.state {
                    SessionState::StartingTurn if session.current_request.as_deref() == request => {
                        session.starting_since.or(record.timestamp_ms)
                    }
                    SessionState::StartingTurn => record.timestamp_ms,
                    _ => None,
                };
                session.current_request = record.data["request_id"].as_str().map(str::to_owned);
                session.current_turn = record.data["turn_id"].as_str().map(str::to_owned);
                // Dispatching a queued prompt removes it from the pending queue.
                if session.state == SessionState::StartingTurn
                    && let Some(request) = record.data["request_id"].as_str()
                {
                    session.has_dispatched = true;
                    session.queue.retain(|id| id != request);
                    // A newer turn runs: an earlier turn's limit no longer stops the thread, even if that limit was
                    // recorded after this prompt was accepted (queued behind it). Its loop retires now.
                    session.usage_limited = false;
                    session.usage_resets_ms = None;
                    session.resume_plan_only = false;
                    session.resume_spent.extend(session.resume_loop.take());
                }
            }
            "enqueue" => {} // Legacy queue membership is already reconstructed from its receipt.
            "harness" => {
                session.harness_pid = record.data["pid"].as_u64().map(|pid| pid as u32);
            }
            "reasoning" => {
                if let Some(level) = record.data["reasoning"].as_str() {
                    session.reasoning = Some(level.into());
                    fold_meta(session, record, "reasoning", json!({"reasoning":level}));
                }
                session.owe("reasoning", &record.data, record.sequence);
            }
            "launch_reasoning" => {
                if session.reasoning.is_none() || record.data["clamped"].as_bool() == Some(true) {
                    session.reasoning = record.data["reasoning"].as_str().map(str::to_owned);
                }
            }
            "workspace" => session.workspace = Some(serde_json::from_value(record.data.clone())?),
            "checkpoint" => session.checkpoint = Some(record.data.clone()),
            "rewind" => {
                if let Some(id) = record.data["id"].as_str() {
                    session.native_id = Some(id.into());
                    session.fresh_context = false;
                }
                if let Some(path) = record.data["path"].as_str() {
                    session.native_path = Some(path.into());
                }
                session.native_cursor = record.data["cursor"].clone();
                session.native_offset = session.native_cursor["offset"].as_u64().unwrap_or(0);
                session.checkpoint = None;
                session.tokens_restored = true;
                session.rewind_request = None;
                session.state = SessionState::Idle;
                if let Some(request) = record.data["request_id"].as_str()
                    && let Some(receipt) = session.receipts.get_mut(request)
                {
                    receipt.state = "completed".into();
                }
                if let Some(replacement) = record.data.get("replacement").filter(|v| !v.is_null()) {
                    let receipt: Receipt = serde_json::from_value(replacement.clone())?;
                    if !session.receipts.contains_key(&receipt.request_id) {
                        if let Some(window) = auto_compact_window_update(&receipt.input) {
                            session.auto_compact_window = window;
                        }
                        prompt::apply(&mut session.prompts, &receipt);
                        session.queue.push(receipt.request_id.clone());
                        session.receipts.insert(receipt.request_id.clone(), receipt);
                    }
                }
            }
            "rewind_failed" => {
                session.rewind_request = None;
                session.state = SessionState::Idle;
            }
            "context_cleared" => {
                session.fresh_context = true;
                session.native_id = None;
                session.native_path = None;
                session.native_cursor = Value::Null;
                session.native_offset = 0;
                session.checkpoint = None;
                session.has_dispatched = false;
                session.queue_paused = false;
                session.agent_paused = false;
                session.failure = None;
                session.startup_error = None;
                session.startup_reason = None;
                session.recovery_attempted = false;
                session.tokens_restored = true;
            }
            "archive" => {
                session.archived = true;
                fold_meta(session, record, "archived", json!({"archived_at":record.timestamp_ms}));
                // The thread's own archive by its agent reaches the website, once no other visible thread is left in
                // the sandbox (relay.rs). A user's archive went there from the app.
                session.owe("archived", &record.data, record.sequence);
                if record.data["self"] == true {
                    session.archive_turn = session.current_request.clone();
                }
                // Its children still starting never start (relay.rs).
                for start in session.child_starts.values_mut() {
                    if !start.done && start.error.is_none() {
                        start.error = Some("its thread was archived".to_owned());
                        start.body = Value::Null;
                    }
                }
            }
            "detach" => session.parent_session = None,
            "title" => {
                session.title = record.data["title"].as_str().map(str::to_owned);
                // The fallback a GUI derived from the first prompt survives an agent rename.
                let fallback = session.thread_meta.get("title").map(|e| e["value"]["title_fallback"].clone()).unwrap_or(Value::Null);
                fold_meta(session, record, "title", json!({"title":session.title,"title_fallback":fallback}));
                session.titles += 1;
                session.owe("title", &record.data, record.sequence);
            }
            "pin" => {
                session.pinned = true;
                // The agent's own pin time when it sent one; no sort key, so each GUI places it by time.
                let at = record.data["at"].as_u64().or(record.timestamp_ms);
                fold_meta(session, record, "pin", json!({"pinned_at":at,"pin_sort_key":null}));
                session.pins += 1;
                session.owe("pinned", &record.data, record.sequence);
            }
            "thread_report" => session
                .thread_reports
                .retain(|report| report["seq"] != record.data["seq"]),
            // A user's restore (#237): its own kind, which apps before it ignore. An archive still owed is dropped.
            "unarchive" => {
                session.archived = false;
                fold_meta(session, record, "archived", json!({"archived_at":null}));
                session
                    .thread_reports
                    .retain(|report| report["kind"] != "archived");
            }
            "continuing" => session.continuing = record.data["session"].as_str().map(str::to_owned),
            "thread_meta" => {
                if let (Some(field), Some(changed_at), Some(request_id)) = (
                    record.data["field"].as_str(),
                    record.data["changed_at"].as_u64(),
                    record.data["request_id"].as_str(),
                ) {
                    let (field, request_id) = (field.to_owned(), request_id.to_owned());
                    // A Mac's clock can be wrong by a year, and an unclamped future edit would win its field
                    // against every honest edit until real time caught up. The record's own time is when the
                    // Core received the patch, so the patch counts from no later than that. An edit genuinely
                    // made earlier and pushed late keeps its earlier time and still loses to a newer one, and
                    // replaying the journal reaches the same answer because both times are in the record.
                    let changed_at = record.timestamp_ms.map_or(changed_at, |received| changed_at.min(received));
                    apply_thread_meta(session, &field, record.data["value"].clone(), changed_at, &request_id, false);
                }
            }
            "continued" => {
                session.continued = Some(record.data.clone());
                // The thread this session continues keeps its metadata and dates, for fields the new
                // session hasn't set itself. `gone` never carries: a continued thread is alive by definition.
                if let Some(meta) = record.data["thread_meta"].as_object() {
                    for (field, entry) in meta {
                        if field != "gone" && !session.thread_meta.contains_key(field) {
                            apply_thread_meta(
                                session,
                                field,
                                entry["value"].clone(),
                                entry["changed_at"].as_u64().unwrap_or_default(),
                                entry["request_id"].as_str().unwrap_or_default(),
                                true,
                            );
                        }
                    }
                }
                if let Some(at) = record.data["created_at"].as_u64() {
                    session.created_at = Some(at);
                }
                if let Some(at) = record.data["attention_at"].as_u64() {
                    session.attention_at = Some(session.attention_at.map_or(at, |old| old.max(at)));
                }
                session.tokens_restored = true;
                if session.last_app_prompt.is_none() && !record.data["last_app_prompt"].is_null() {
                    session.last_app_prompt = Some(record.data["last_app_prompt"].clone());
                }
            }
            "child_state" => {
                if let (Some(child), Some(state)) =
                    (record.data["child"].as_str(), record.data["state"].as_str())
                {
                    session
                        .child_states
                        .insert(child.to_owned(), state.to_owned());
                    match record.timestamp_ms.filter(|_| state == "archived") {
                        Some(at) => session.child_archived_at.insert(child.to_owned(), at),
                        None => session.child_archived_at.remove(child),
                    };
                    // An archive its child's Core took names the reports it may still send, maybe none; a queued
                    // one can't, so it keeps no list (relay.rs `holds_archive`).
                    match record.data["late"].as_array() {
                        Some(late) => {
                            let late = late.iter().filter_map(|id| Some(id.as_str()?.to_owned()));
                            session
                                .late_reports
                                .insert(child.to_owned(), late.collect())
                        }
                        None => session.late_reports.remove(child),
                    };
                    // Its start's refusal, or anything the parent heard of the child since (#2908).
                    for (request, start) in session.child_starts.iter_mut() {
                        if start.child.as_deref() == Some(child) {
                            start.shown = record.data["refused"].as_str() == Some(request.as_str());
                        }
                    }
                }
            }
            "child_start" => {
                if let Some(request) = record.data["request_id"].as_str() {
                    let at_ms = record.timestamp_ms.unwrap_or_default();
                    // A start refused only for now goes to the website again, as the same start; a child it named
                    // shows as starting again (#2908). Any other start stays as it is.
                    let again = (session.child_starts.get(request).filter(|s| s.again))
                        .map(|s| (s.child.clone(), s.shown, s.reopened + 1));
                    // Settled starts are forgotten after an hour: the website still finds the same child by request ID.
                    session.child_starts.retain(|_, start| {
                        (!start.done && start.error.is_none())
                            || at_ms.saturating_sub(start.at_ms) < 3_600_000
                    });
                    if again.is_some() || !session.child_starts.contains_key(request) {
                        let (child, refused, reopened) = again.unwrap_or_default();
                        // Only its refusal: a report the child sent since stays.
                        let shown = (child.as_ref().filter(|_| refused))
                            .and_then(|c| session.child_states.get_mut(c));
                        if let Some(shown) = shown.filter(|s| *s == "error") {
                            *shown = "starting".into();
                        }
                        let start = super::ChildStart {
                            body: record.data["body"].clone(),
                            child,
                            at_ms,
                            reopened,
                            ..Default::default()
                        };
                        session.child_starts.insert(request.to_owned(), start);
                    }
                }
            }
            "child_start_state" => {
                if let Some(start) = record.data["request_id"]
                    .as_str()
                    .and_then(|request| session.child_starts.get_mut(request))
                {
                    if let Some(child) = record.data["child"].as_str() {
                        start.child = Some(child.to_owned());
                        session.started.insert(child.to_owned());
                    }
                    start.done |= record.data["done"] == true;
                    start.slow |= record.data["slow"] == true;
                    if let Some(error) = record.data["error"].as_str() {
                        start.error = Some(error.to_owned());
                        start.again = record.data["again"] == true;
                    }
                    if let Some(warning) = record.data["burn_warning"].as_str() {
                        start.burn_warning = Some(warning.to_owned());
                    }
                    // Its prompt isn't needed once it settled, and sessions are read whole.
                    if start.done || start.error.is_some() {
                        start.body = Value::Null;
                    }
                }
            }
            "child_reply" => {
                if let (Some(request), Some(text)) = (
                    record.data["request_id"].as_str(),
                    record.data["text"].as_str(),
                ) {
                    session.replies.push((request.to_owned(), text.to_owned()));
                    let old = session.replies.len().saturating_sub(8);
                    session.replies.drain(..old);
                }
            }
            "parent_report" => {
                if let Some(request) = record.data["request_id"].as_str() {
                    session.reported.insert(request.to_owned());
                }
                if let Some(reply) = record.data.get("reply") {
                    session.told_reply = reply.as_str().map(str::to_owned);
                }
            }
            "usage_limited" => {
                session.usage_limited = true;
                session.resume_plan_only = record.data["plan_only"] == true;
                session.usage_resets_ms = record.data["resets_at_ms"].as_u64();
                session.resume_refused = false;
                session.limit_episode += 1;
            }
            // A website loop that resumes the thread at the reset: made (`id`), removed (`deleted`), or not possible
            // (`failed`), for the limit `episode`. One that answers for an earlier limit, or none, retires at once.
            "resume_loop" => {
                let current = record.data["episode"]
                    .as_u64()
                    .is_none_or(|e| e == session.limit_episode)
                    && session.usage_limited;
                if let Some(gone) = record.data["deleted"].as_str() {
                    session.resume_spent.retain(|id| id != gone);
                    if session.resume_loop.as_deref() == Some(gone) {
                        session.resume_loop = None;
                    }
                } else if let Some(id) = record.data["id"].as_str() {
                    if current && session.resume_loop.is_none() {
                        session.resume_loop = Some(id.to_owned());
                    } else if session.resume_loop.as_deref() != Some(id) {
                        session.resume_spent.push(id.to_owned());
                    }
                }
                if record.data["failed"].is_string() && current {
                    session.resume_refused = true;
                }
            }
            "usage" => {
                if let Some(totals) = tokens::Tokens::of(&record.data, session.harness) {
                    session.tokens = totals;
                    session.tokens_restored = false;
                }
                // The segment this reading counted, so replaying the journal leaves the same anchor
                // the live append folded against. Its totals are already in the record (see `append`),
                // which is why replay doesn't have to fold anything again.
                if let Some(segment) = tokens::Tokens::segment(&record.data) {
                    session.usage_anchor = Some(segment);
                }
            }
            "storage_warning" => session.storage_warned = true,
            "storage_pause" => session.storage_paused = record.data["paused"] == true,
            "storage_recovered" => {
                session.storage_warned = false;
                session.storage_paused = false;
            }
            _ => {}
        }
        // A session's first prompt, kept once, even after a Stop ends it (#2628). One with a conversation (a seeded,
        // imported or resumed session) has no first prompt to pin.
        if !session.has_dispatched
            && !session.fresh_context
            && session.native_id.is_none()
            && session.first_prompt.is_none()
        {
            session.first_prompt = session.queue.first().cloned();
        }
        self.sequences
            .entry(record.session_id.clone())
            .or_default()
            .push(record.sequence);
        Ok(())
    }

    pub(super) fn append(
        &mut self,
        session: &str,
        kind: &str,
        mut data: Value,
        native: Option<String>,
    ) -> io::Result<Record> {
        // A purged session stays purged. Late tasks — a relay report, a harness's final event — used to
        // be able to assume their session existed, and `apply` would happily recreate an empty one from
        // a single stray record. Deleted but not yet compacted sessions are still in the map, so their
        // stopping records land as they should.
        if self.tombstones.contains_key(session) && !self.sessions.contains_key(session) {
            return Err(io::Error::other("session was deleted and purged"));
        }
        if kind == "native_record" {
            let current = self
                .sessions
                .get(session)
                .ok_or_else(|| io::Error::other("native record has no session"))?;
            runtime::checkpoint(
                current.harness,
                &current.native_cursor,
                &data,
                native.as_deref(),
            )?;
        }
        // Antigravity counts one prompt, steer or compaction at a time, so its reading becomes session
        // totals here, against the totals and anchor the journal has already established. Doing it at
        // append rather than in `apply` means the record carries the totals: replay reads them back
        // instead of re-deriving them, and a reader that only sees records — the GUI's token
        // breakdown, for one — sees the same numbers the result endpoint reports. A reading that
        // already has totals is left alone, and so is one for a session this Core doesn't have.
        if kind == "usage"
            && data.get("tokens").is_none()
            && let Some((turn, counts)) = tokens::Tokens::segment(&data)
            && let Some(current) = self.sessions.get(session)
        {
            current
                .tokens
                .folded(current.usage_anchor.as_ref(), &turn, counts)
                .stamp(&mut data, counts);
        }
        let record = Record {
            sequence: self.journal.last() + 1,
            session_id: session.into(),
            kind: kind.into(),
            timestamp_ms: Some(now_ms()),
            data,
            native,
        };
        self.journal.append(&serde_json::to_vec(&record)?)?;
        if kind != "parent_report" {
            self.loud = record.sequence;
        }
        self.apply(&record)?;
        if record.sequence >= self.snapshot_at + SNAPSHOT_EVERY {
            self.save_snapshot();
        }
        self.changed.send_replace(record.sequence);
        Ok(record)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn state(local: &Local) -> Value {
        let sessions: Vec<_> = (local.sessions.values())
            .map(|s| json!([s, Derived::of(s)]))
            .collect();
        json!([sessions, local.sequences])
    }

    #[test]
    fn child_starts_survive_a_restart_and_archiving_cancels_the_unsettled_ones() {
        let dir =
            std::env::temp_dir().join(format!("cloudroom-child-starts-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let mut local = Local::open(&dir).unwrap();
        for (kind, data) in [
            (
                "child_start",
                json!({"request_id":"r1","body":{"prompt":"one"}}),
            ),
            (
                "child_start",
                json!({"request_id":"r2","body":{"prompt":"two"}}),
            ),
            (
                "child_start_state",
                json!({"request_id":"r1","child":"thr_one","done":true}),
            ),
            // #2908: a start refused only for now, after it named its child, and one refused for good.
            ("child_start", json!({"request_id":"r3","body":{}})),
            (
                "child_start_state",
                json!({"request_id":"r3","child":"thr_3"}),
            ),
            (
                "child_state",
                json!({"child":"thr_3","state":"error","refused":"r3"}),
            ),
            (
                "child_start_state",
                json!({"request_id":"r3","error":"capped","again":true}),
            ),
            ("child_start", json!({"request_id":"r4","body":{}})),
            ("child_start_state", json!({"request_id":"r4","error":"no"})),
            // One like r3 whose child then reported a failed turn: it really ran.
            ("child_start", json!({"request_id":"r5","body":{}})),
            (
                "child_start_state",
                json!({"request_id":"r5","child":"thr_5"}),
            ),
            (
                "child_state",
                json!({"child":"thr_5","state":"error","refused":"r5"}),
            ),
            (
                "child_start_state",
                json!({"request_id":"r5","error":"capped","again":true}),
            ),
            ("child_state", json!({"child":"thr_5","state":"error"})),
        ] {
            local.append("a", kind, data, None).unwrap();
        }
        drop(local);
        let mut local = Local::open(&dir).unwrap();
        let a = &local.sessions["a"];
        // A settled start keeps who it started, not its request; an unsettled one keeps its request to repeat.
        assert!(a.child_starts["r1"].body.is_null() && a.started.contains("thr_one"));
        assert_eq!(a.child_starts["r2"].body["prompt"], "two");
        // A same-ID spawn starts the one refused for now over, as the same child; the other stays refused.
        for request in ["r3", "r4", "r5"] {
            let again = json!({"request_id":request,"body":{"prompt":"again"}});
            local.append("a", "child_start", again, None).unwrap();
        }
        let a = &local.sessions["a"];
        let (r3, r4) = (&a.child_starts["r3"], &a.child_starts["r4"]);
        assert!(r3.error.is_none() && r3.body["prompt"] == "again");
        assert_eq!((r3.child.as_deref(), r3.reopened), (Some("thr_3"), 1));
        assert_eq!(a.child_states["thr_3"], "starting");
        // r5 starts over too, but its child's own report stays.
        assert!(a.child_starts["r5"].error.is_none() && a.child_states["thr_5"] == "error");
        assert!(r4.error.is_some() && r4.body.is_null());
        local
            .append("a", "archive", json!({"archived":true}), None)
            .unwrap();
        let r2 = &local.sessions["a"].child_starts["r2"];
        assert_eq!(r2.error.as_deref(), Some("its thread was archived"));
        assert!(r2.body.is_null() && local.sessions["a"].child_starts["r1"].error.is_none());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_arriving_chat_keeps_its_end_and_older_arrivals_start_at_zero() {
        let dir = std::env::temp_dir().join(format!("cloudroom-arrival-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let mut local = Local::open(&dir).unwrap();
        let arrival = |cursor: Option<serde_json::Value>| {
            let mut data = json!({"receipt":{"request_id":"t1","command":"start","state":"completed","input":{"harness":"claude-code"}},"prompts":[],"native_id":"n","native_path":"/n.jsonl"});
            if let Some(cursor) = cursor {
                data["native_cursor"] = cursor;
            }
            data
        };
        local
            .append(
                "cr_new",
                "teleport",
                arrival(Some(json!({"offset":4096}))),
                None,
            )
            .unwrap();
        local
            .append("cr_old", "teleport", arrival(None), None)
            .unwrap();
        drop(local);
        let local = Local::open(&dir).unwrap();
        assert_eq!(
            local.sessions["cr_new"].native_cursor,
            json!({"offset":4096})
        );
        assert_eq!(local.sessions["cr_new"].native_offset, 4096);
        assert!(local.sessions["cr_old"].native_cursor.is_null());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn snapshot_and_newer_records_rebuild_the_full_replay() {
        let dir = std::env::temp_dir().join(format!("cloudroom-snapshot-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let mut local = Local::open(&dir).unwrap();
        let receipt = |id: &str, command: &str, state: &str, input: Value| json!({"request_id":id,"command":command,"state":state,"input":input,"model":"m1"});
        let records = [
            (
                "a",
                "receipt",
                receipt(
                    "s1",
                    "start",
                    "accepted",
                    json!({"harness":"claude-code","reasoning":"high"}),
                ),
            ),
            (
                "a",
                "receipt",
                receipt("p1", "prompt", "accepted", json!({"text":"hi"})),
            ),
            ("a", "harness", json!({"pid":42})),
            (
                "a",
                "state",
                json!({"state":"starting_turn","request_id":"p1"}),
            ),
            ("a", "child_reply", json!({"request_id":"p0","text":"done"})),
            (
                "b",
                "receipt",
                receipt("c1", "close", "accepted", json!({})),
            ),
            ("a", "text_delta", json!({"delta":"hello"})),
            (
                "a",
                "receipt",
                receipt("p1", "prompt", "completed", json!({"text":"hi"})),
            ),
            ("a", "storage_warning", json!({"text":"low"})),
            (
                "b",
                "state",
                json!({"state":"failed","reason":"boom","stderr":"trace"}),
            ),
            ("b", "usage_limited", json!({"resets_at_ms":1})),
            ("b", "resume_loop", json!({"id":"loop"})),
            ("b", "resume_loop", json!({"deleted":"loop"})),
            ("b", "state", json!({"state":"resuming","recovery":true})),
        ];
        for (i, (id, kind, data)) in records.into_iter().enumerate() {
            local.append(id, kind, data, None).unwrap();
            if i == 6 {
                local.save_snapshot();
            }
        }
        let expected = state(&local);
        let reply = vec![("p0".to_owned(), "done".to_owned())];
        assert_eq!(local.sessions["a"].replies, reply);
        drop(local);
        let restored = Local::open(&dir).unwrap();
        assert_eq!(restored.snapshot_at, 7);
        assert_eq!(state(&restored), expected);
        // A sleeping child's reply outlives a restart (#339).
        assert_eq!(restored.sessions["a"].replies, reply);
        drop(restored);
        fs::remove_file(dir.join("snapshot.json")).unwrap();
        assert_eq!(state(&Local::open(&dir).unwrap()), expected);
        fs::remove_dir_all(&dir).unwrap();
    }

    /// Every session state Core has saved (`waiting_for_files` by v0.1.10-0.1.12), plus one it never wrote.
    const STATES: [&str; 17] = [
        "pending",
        "waiting_for_files",
        "starting",
        "resuming",
        "starting_turn",
        "running",
        "interrupting",
        "closing",
        "idle",
        "sleeping",
        "suspended",
        "rewinding",
        "closed",
        "failed",
        "process_lost",
        "saved_history_only",
        "mystery",
    ];

    /// Journals, snapshots and the API keep the exact state strings, so older Cores and apps read them unchanged.
    #[test]
    fn every_state_string_survives_replay_and_snapshot() {
        let dir = std::env::temp_dir().join(format!("cloudroom-states-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let mut local = Local::open(&dir).unwrap();
        for name in STATES {
            local
                .append(name, "state", json!({"state":name}), None)
                .unwrap();
        }
        local.append("blank", "state", json!({}), None).unwrap();
        local.save_snapshot();
        for name in STATES {
            assert_eq!(json!(local.sessions[name].state), json!(name));
        }
        assert_eq!(json!(local.sessions["blank"].state), json!("unknown"));
        let saved: Value =
            serde_json::from_slice(&fs::read(dir.join("snapshot.json")).unwrap()).unwrap();
        for entry in saved["sessions"].as_array().unwrap() {
            let id = entry["session"]["session_id"].as_str().unwrap();
            let name = if id == "blank" { "unknown" } else { id };
            assert_eq!(entry["session"]["state"], json!(name));
        }
        let (expected, saved_at) = (state(&local), local.journal.last());
        drop(local);
        let restored = Local::open(&dir).unwrap();
        assert_eq!(restored.snapshot_at, saved_at);
        assert_eq!(state(&restored), expected);
        drop(restored);
        fs::remove_file(dir.join("snapshot.json")).unwrap();
        assert_eq!(state(&Local::open(&dir).unwrap()), expected);
        fs::remove_dir_all(&dir).unwrap();
    }

    /// Today's answers for every state and the side fields they combine with. A type change must keep each one.
    #[test]
    fn a_model_pick_survives_a_restart_and_resumes_on_its_model_and_effort() {
        let dir = std::env::temp_dir().join(format!("cloudroom-model-pick-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let mut local = Local::open(&dir).unwrap();
        let start = json!({"request_id":"s1","command":"start","state":"accepted","model":"claude-opus-5-5","input":{"harness":"claude-code","reasoning":"max"}});
        local.append("s", "receipt", start, None).unwrap();
        let native = json!({"id":"native","path":"/native.jsonl","model":"claude-opus-5-5"});
        local.append("s", "native_identity", native, None).unwrap();
        for state in ["accepted", "completed"] {
            let pick = json!({"request_id":"m1","command":"model","state":state,"input":{"model":"claude-haiku-5-5","reasoning":"high"}});
            local.append("s", "receipt", pick, None).unwrap();
        }
        drop(local);
        let resume = Local::open(&dir).unwrap().sessions["s"].resume().unwrap();
        fs::remove_dir_all(&dir).unwrap();
        assert_eq!(resume.model.as_deref(), Some("claude-haiku-5-5"));
        assert_eq!(resume.reasoning.as_deref(), Some("high"));
    }

    #[test]
    fn state_answers_stay_the_same() {
        let dir = std::env::temp_dir().join(format!("cloudroom-answers-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let mut local = Local::open(&dir).unwrap();
        let cases = [
            "plain", "queued", "paused", "close", "request", "failed", "storage", "fresh",
        ];
        let mut lines = Vec::new();
        for name in STATES {
            let mut answers = Vec::new();
            for case in cases {
                let id = format!("{name}-{case}");
                if case == "fresh" {
                    let start =
                        json!({"request_id":"s1","command":"start","state":"accepted","input":{}});
                    local.append(&id, "receipt", start, None).unwrap();
                }
                local
                    .append(&id, "state", json!({"state":name}), None)
                    .unwrap();
                let s = local.sessions.get_mut(&id).unwrap();
                if case != "fresh" {
                    s.native_id = Some("native".into());
                    s.native_path = Some("/native".into());
                }
                match case {
                    "queued" => s.queue = vec!["p1".into()],
                    "paused" => (s.queue, s.queue_paused) = (vec!["p1".into()], true),
                    "close" => s.close_request = Some("c1".into()),
                    "request" => s.current_request = Some("p1".into()),
                    "failed" => s.last_prompt_state = Some("failed".into()),
                    "storage" => s.storage_paused = true,
                    _ => {}
                }
                let flag = |on: bool| if on { "1" } else { "0" };
                answers.push(format!(
                    "{case}={}{}{}{}:{}",
                    flag(s.busy()),
                    flag(s.can_resume()),
                    flag(s.waiting_start().is_some()),
                    flag(s.restores_awake(0)),
                    s.dashboard_state()
                ));
            }
            lines.push(format!("{name} {}", answers.join(" ")));
        }
        fs::remove_dir_all(&dir).unwrap();
        let actual = lines.join("\n");
        let expected = [
            "pending plain=1101:unknown queued=1101:unknown paused=1101:unknown close=1001:unknown request=1101:unknown failed=1101:unknown storage=1101:waiting fresh=1011:unknown",
            "waiting_for_files plain=1101:unknown queued=1101:unknown paused=1101:unknown close=1001:unknown request=1101:unknown failed=1101:unknown storage=1101:waiting fresh=1011:unknown",
            "starting plain=1101:queued queued=1101:queued paused=1101:queued close=1001:queued request=1101:queued failed=1101:queued storage=1101:waiting fresh=1001:queued",
            "resuming plain=1001:queued queued=1001:queued paused=1001:queued close=1001:queued request=1001:queued failed=1001:queued storage=1001:waiting fresh=1001:queued",
            "starting_turn plain=1101:working queued=1101:working paused=1101:working close=1001:working request=1101:working failed=1101:working storage=1101:waiting fresh=1001:working",
            "running plain=1101:working queued=1101:working paused=1101:working close=1001:working request=1101:working failed=1101:working storage=1101:waiting fresh=1001:working",
            "interrupting plain=0101:working queued=1101:working paused=0101:working close=0001:working request=1101:working failed=0101:working storage=0101:waiting fresh=0001:working",
            "closing plain=0101:working queued=1101:working paused=0101:working close=0001:working request=1101:working failed=0101:working storage=0101:waiting fresh=0001:working",
            "idle plain=0101:waiting queued=1101:waiting paused=0101:waiting close=0001:waiting request=1101:waiting failed=0101:failed storage=0101:waiting fresh=0001:waiting",
            "sleeping plain=0100:sleeping queued=1101:sleeping paused=0100:sleeping close=0000:sleeping request=1100:sleeping failed=0100:sleeping storage=0100:waiting fresh=0000:sleeping",
            "suspended plain=0101:unknown queued=1101:unknown paused=0101:unknown close=0001:unknown request=1101:unknown failed=0101:unknown storage=0101:waiting fresh=0001:unknown",
            "rewinding plain=0001:unknown queued=1001:unknown paused=0001:unknown close=0001:unknown request=1001:unknown failed=0001:unknown storage=0001:waiting fresh=0001:unknown",
            "closed plain=0001:stopped queued=1001:stopped paused=0001:stopped close=0001:stopped request=1001:stopped failed=0001:stopped storage=0001:waiting fresh=0001:stopped",
            "failed plain=0001:failed queued=1001:failed paused=0001:failed close=0001:failed request=1001:failed failed=0001:failed storage=0001:waiting fresh=0001:failed",
            "process_lost plain=0001:failed queued=1001:failed paused=0001:failed close=0001:failed request=1001:failed failed=0001:failed storage=0001:waiting fresh=0001:failed",
            "saved_history_only plain=0101:unknown queued=1101:unknown paused=0101:unknown close=0001:unknown request=1101:unknown failed=0101:unknown storage=0101:waiting fresh=0001:unknown",
            "mystery plain=0101:unknown queued=1101:unknown paused=0101:unknown close=0001:unknown request=1101:unknown failed=0101:unknown storage=0101:waiting fresh=0001:unknown",
        ]
        .join("\n");
        assert_eq!(actual, expected, "\n{actual}\n");
    }

    fn meta_dir(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("cloudroom-meta-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    fn patch(field: &str, value: Value, at: u64, id: &str) -> Value {
        json!({"field":field,"value":value,"changed_at":at,"request_id":id})
    }

    #[test]
    fn thread_metadata_is_last_writer_wins_and_gone_is_terminal() {
        let dir = meta_dir("lww");
        let mut local = Local::open(&dir).unwrap();
        local.append("a", "thread_meta", patch("title", json!({"title":"Tuesday","title_fallback":"words"}), 200, "meta_b"), None).unwrap();
        // An edit made Monday and pushed Wednesday loses, and a repeat of the held patch changes nothing.
        local.append("a", "thread_meta", patch("title", json!({"title":"Monday"}), 100, "meta_a"), None).unwrap();
        local.append("a", "thread_meta", patch("title", json!({"title":"Tuesday","title_fallback":"words"}), 200, "meta_b"), None).unwrap();
        assert_eq!(local.sessions["a"].title.as_deref(), Some("Tuesday"));
        assert!(!meta_applies(&local.sessions["a"], "title", &json!({"title":"Tuesday"}), 200, "meta_b"));
        assert!(meta_applies(&local.sessions["a"], "title", &json!({"title":"Tuesday"}), 200, "meta_c")); // the tiebreak
        // An agent rename happens now, whatever a Mac's clock said, and keeps the fallback a GUI derived.
        local.append("a", "title", json!({"title":"Agent name"}), None).unwrap();
        assert_eq!(local.sessions["a"].title.as_deref(), Some("Agent name"));
        assert_eq!(local.sessions["a"].thread_meta["title"]["value"]["title_fallback"], "words");
        // A delete made offline still deletes when it lands, and nothing edits the thread after it.
        local.append("a", "thread_meta", patch("gone", json!({"reason":"deleted"}), 50, "meta_gone"), None).unwrap();
        assert!(local.sessions["a"].archived, "gone archives too, for GUIs that predate sync");
        assert!(!meta_applies(&local.sessions["a"], "title", &json!({"title":"Late"}), u64::MAX, "meta_z"));
        assert!(!meta_applies(&local.sessions["a"], "gone", &json!({"reason":"deleted"}), u64::MAX, "meta_z"));
        drop(local);
        let local = Local::open(&dir).unwrap();
        assert_eq!(local.sessions["a"].title.as_deref(), Some("Agent name"));
        assert_eq!(local.sessions["a"].thread_meta["gone"]["value"]["reason"], "deleted");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn legacy_records_fold_into_metadata_and_a_switch_inherits_it() {
        let dir = meta_dir("fold");
        let mut local = Local::open(&dir).unwrap();
        local.append("a", "pin", json!({"at":1234}), None).unwrap();
        local.append("a", "title", json!({"title":"Kept name"}), None).unwrap();
        local.append("a", "archive", json!({"archived":true}), None).unwrap();
        local.append("a", "unarchive", json!({"user":true}), None).unwrap();
        let a = &local.sessions["a"];
        assert_eq!(a.thread_meta["pin"]["value"]["pinned_at"], 1234);
        assert_eq!(a.thread_meta["title"]["value"]["title"], "Kept name");
        assert!(a.thread_meta["archived"]["value"]["archived_at"].is_null());
        assert!(a.pinned && !a.archived);
        // The session a switch starts keeps the thread's metadata and dates instead of landing blank.
        let meta = json!(local.sessions["a"].thread_meta);
        let created = local.sessions["a"].created_at;
        local.append("b", "continued", json!({"from":"a","thread_meta":meta,"created_at":created,"attention_at":999}), None).unwrap();
        let b = &local.sessions["b"];
        assert_eq!(b.title.as_deref(), Some("Kept name"));
        assert!(b.pinned);
        assert_eq!(b.created_at, created);
        assert_eq!(b.attention_at, Some(999));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_boundary_comes_from_the_pill_then_the_start_and_old_threads_stay_full() {
        let dir = meta_dir("boundary");
        let mut local = Local::open(&dir).unwrap();
        let start = |input: Value| json!({"request_id":"s","command":"start","state":"completed","input":input});
        // A thread from before boundaries: no start record of one, so full until the user touches it.
        local.append("old", "receipt", start(json!({"harness":"codex"})), None).unwrap();
        assert_eq!(local.sessions["old"].boundary(), crate::boundary::Boundary::full());
        // A new thread's start carries the project default, and a child carries its parent's.
        local.append("new", "receipt", start(json!({"harness":"codex","boundary":{"mode":"project","folders":[]}})), None).unwrap();
        assert_eq!(local.sessions["new"].boundary(), crate::boundary::Boundary::project());
        // The pill wins over the start, on either thread, and survives a reopen.
        local.append("new", "thread_meta", patch("boundary", json!({"mode":"custom","folders":["/code/grants/qnap/work/Prima"]}), 100, "meta_b"), None).unwrap();
        local.append("old", "thread_meta", patch("boundary", json!({"mode":"project","folders":[]}), 100, "meta_b"), None).unwrap();
        drop(local);
        let local = Local::open(&dir).unwrap();
        assert_eq!(local.sessions["new"].boundary().folders, vec![std::path::PathBuf::from("/code/grants/qnap/work/Prima")]);
        assert_eq!(local.sessions["old"].boundary(), crate::boundary::Boundary::project());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn dates_come_from_the_records_and_a_child_id_from_its_session_alone() {
        let dir = meta_dir("dates");
        let mut local = Local::open(&dir).unwrap();
        let record = |sequence: u64, kind: &str, at: u64, data: Value| Record {
            sequence, session_id: "cr_child_abc".into(), kind: kind.into(),
            timestamp_ms: Some(at), data, native: None,
        };
        local.apply(&record(1, "receipt", 1000, json!({"request_id":"s","command":"start","state":"accepted","input":{"harness":"codex","parent_session":"p"}}))).unwrap();
        local.apply(&record(2, "receipt", 2000, json!({"request_id":"p1","command":"prompt","state":"accepted","input":{"text":"hi","reasoning":"high"}}))).unwrap();
        assert_eq!(local.sessions["cr_child_abc"].reasoning.as_deref(), Some("high"), "a prompt's effort is the session's");
        local.apply(&record(3, "receipt", 5000, json!({"request_id":"p1","command":"prompt","state":"completed","input":{"text":"hi"}}))).unwrap();
        local.apply(&record(4, "usage", 9000, json!({}))).unwrap();
        let s = &local.sessions["cr_child_abc"];
        assert_eq!(s.created_at, Some(1000));
        assert_eq!(s.attention_at, Some(5000), "the turn ending, not later bookkeeping");
        // The same ID on every Mac, whatever address reached the Core, and a named thread keeps its own.
        assert_eq!(s.canonical_thread_id(), s.canonical_thread_id());
        assert!(s.canonical_thread_id().starts_with("thr_"));
        local.append("cr_child_abc", "thread_meta", patch("identity", json!({"thread_id":"thr_mine"}), 10, "meta_i"), None).unwrap();
        assert_eq!(local.sessions["cr_child_abc"].canonical_thread_id(), "thr_mine");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_fallback_is_not_a_title_and_a_spawn_name_yields_to_any_mac() {
        let dir = meta_dir("title");
        let mut local = Local::open(&dir).unwrap();
        let record = |sequence: u64, session: &str, kind: &str, at: u64, data: Value| Record {
            sequence, session_id: session.into(), kind: kind.into(),
            timestamp_ms: Some(at), data, native: None,
        };
        // The Studio syncs first, knowing the thread only by its first prompt. That fallback must not
        // claim the field: the MacBook's real name wins even though its edit carries an earlier time,
        // and a later fallback-only patch can't wipe the name back out.
        local.apply(&record(1, "a", "thread_meta", 2_000, patch("title", json!({"title":null,"title_fallback":"first words"}), 2_000, "meta_studio"))).unwrap();
        local.apply(&record(2, "a", "thread_meta", 3_000, patch("title", json!({"title":"The real name","title_fallback":"first words"}), 1_000, "meta_macbook"))).unwrap();
        assert_eq!(local.sessions["a"].title.as_deref(), Some("The real name"));
        local.apply(&record(3, "a", "thread_meta", 4_000, patch("title", json!({"title":null,"title_fallback":"other words"}), 4_000, "meta_late"))).unwrap();
        assert_eq!(local.sessions["a"].title.as_deref(), Some("The real name"));
        // Between two real names the clock still decides, measured from the name that landed.
        local.apply(&record(4, "a", "thread_meta", 5_000, patch("title", json!({"title":"Staler"}), 900, "meta_stale"))).unwrap();
        assert_eq!(local.sessions["a"].title.as_deref(), Some("The real name"));

        // An agent-spawned child starts with a name; the GUI's own starts never carried one. The spawn
        // name sits at a floor of 0, so a rename made under a build that couldn't send it still beats it.
        local.apply(&record(5, "kid", "receipt", 500_000, json!({"request_id":"s","command":"start","state":"accepted","input":{"harness":"codex","title":"Spawn name","parent_session":"a"}}))).unwrap();
        assert_eq!(local.sessions["kid"].title.as_deref(), Some("Spawn name"));
        assert_eq!(local.sessions["kid"].thread_meta["title"]["changed_at"], 0);
        local.apply(&record(6, "kid", "thread_meta", 600_000, patch("title", json!({"title":"Paul's name for it"}), 10, "meta_rename"))).unwrap();
        assert_eq!(local.sessions["kid"].title.as_deref(), Some("Paul's name for it"));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_clock_that_runs_fast_cannot_lock_a_field() {
        let dir = meta_dir("skew");
        let mut local = Local::open(&dir).unwrap();
        let record = |sequence: u64, at: u64, data: Value| Record {
            sequence, session_id: "a".into(), kind: "thread_meta".into(),
            timestamp_ms: Some(at), data, native: None,
        };
        // A Mac a year fast renames the thread. The patch counts from when the Core received it, so the
        // next honest rename — seconds later in real time — still wins instead of losing for a year.
        let year = 365 * 24 * 60 * 60 * 1_000u64;
        local.apply(&record(1, 1_000_000, patch("title", json!({"title":"From the future"}), 1_000_000 + year, "meta_fast"))).unwrap();
        assert_eq!(local.sessions["a"].thread_meta["title"]["changed_at"], 1_000_000);
        local.apply(&record(2, 1_005_000, patch("title", json!({"title":"Honest rename"}), 1_005_000, "meta_honest"))).unwrap();
        assert_eq!(local.sessions["a"].title.as_deref(), Some("Honest rename"));
        // An edit made earlier and pushed late keeps its earlier time, clamp or not.
        local.apply(&record(3, 2_000_000, patch("title", json!({"title":"Monday, pushed Wednesday"}), 900_000, "meta_offline"))).unwrap();
        assert_eq!(local.sessions["a"].title.as_deref(), Some("Honest rename"));
        fs::remove_dir_all(&dir).unwrap();
    }
}
