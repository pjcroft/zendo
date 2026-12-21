//! Real delete, checked by doing it rather than by reading the code. The canary test is the one Paul's
//! "gone forever" actually asks for; the rest pin the rewrite, the crash points, the cascade, the
//! tombstone and the probe clock.

use super::*;
use std::sync::atomic::{AtomicU64, Ordering};

fn dir(name: &str) -> PathBuf {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let dir = std::env::temp_dir().join(format!(
        "cloudroom-purge-{name}-{}-{}",
        std::process::id(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    ));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    dir
}

/// A settled session: started, one finished prompt, asleep. `input` merges into the start receipt, which
/// is where parents, origins and titles live.
fn session(local: &mut Local, id: &str, workspace: &Path, input: Value, prompt: &str) {
    let mut start = json!({"harness":"claude-code"});
    for (k, v) in input.as_object().into_iter().flatten() {
        start[k] = v.clone();
    }
    local
        .append(
            id,
            "receipt",
            json!({"request_id":format!("start_{id}"),"command":"start","state":"completed",
                "input":start,"workspace":{"id":"ws","path":workspace}}),
            None,
        )
        .unwrap();
    for state in ["accepted", "completed"] {
        local
            .append(
                id,
                "receipt",
                json!({"request_id":format!("p_{id}"),"command":"prompt","state":state,
                    "input":{"text":prompt}}),
                None,
            )
            .unwrap();
    }
    local
        .append(id, "state", json!({"state":"sleeping"}), None)
        .unwrap();
}

fn meta(local: &mut Local, id: &str, field: &str, value: Value, at: u64) {
    local
        .append(
            id,
            "thread_meta",
            json!({"field":field,"value":value,"changed_at":at,"request_id":format!("m_{field}_{at}")}),
            None,
        )
        .unwrap();
}

fn purge_now(local: &mut Local, ids: &[&str]) -> Report {
    let purge: BTreeSet<String> = ids.iter().map(|s| s.to_string()).collect();
    let directory = local.journal.directory().to_path_buf();
    let prepared = prepare(&directory, purge, local.journal.last()).unwrap();
    let (mut report, cleanup) = finish(local, prepared, &[]).unwrap();
    run_cleanup(
        &directory,
        &cleanup,
        &|paths| paths.iter().map(|_| Err("no agent account in tests".into())).collect(),
        &mut report,
    );
    report
}

/// Every byte under a tree, so the canary check covers filenames as well as contents.
fn tree_bytes(root: &Path) -> Vec<u8> {
    let mut bytes = Vec::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(path) = stack.pop() {
        bytes.extend_from_slice(path.to_string_lossy().as_bytes());
        if path.is_dir() {
            stack.extend(
                fs::read_dir(&path)
                    .into_iter()
                    .flatten()
                    .flatten()
                    .map(|e| e.path()),
            );
        } else if let Ok(content) = fs::read(&path) {
            bytes.extend_from_slice(&content);
            // Gzip segments would hide the canary from a plain grep, so open them too.
            if path.extension().is_some_and(|e| e == "gz") {
                let mut opened = Vec::new();
                let _ = flate2::read::GzDecoder::new(&content[..]).read_to_end(&mut opened);
                bytes.extend_from_slice(&opened);
            }
        }
    }
    bytes
}

fn contains(haystack: &[u8], needle: &str) -> bool {
    haystack
        .windows(needle.len())
        .any(|w| w == needle.as_bytes())
}

const CANARY: &str = "CANARY-7f3a9d21-gone-forever";

/// R01, end to end: a thread with a unique string in its title, its prompts, its attachment (content
/// and filename), its native transcript and every side copy the core keeps. After the purge the string
/// appears nowhere in the state folder, the workspace or the agent's home, and the tombstone that
/// remains can't reconstruct it.
#[test]
fn a_purged_thread_leaves_no_canary_anywhere() {
    let root = dir("canary");
    let (state, workspace, home) = (root.join("state"), root.join("ws"), root.join("home"));
    fs::create_dir_all(&workspace).unwrap();
    let mut local = Local::open(&state).unwrap();
    session(&mut local, "cr_keep", &workspace, json!({}), "keep this thread");
    session(
        &mut local,
        "cr_doomed",
        &workspace,
        json!({}),
        &format!("the secret is {CANARY}"),
    );
    session(
        &mut local,
        "cr_child",
        &workspace,
        json!({"parent_session":"cr_doomed"}),
        &format!("child also knows {CANARY}"),
    );
    meta(
        &mut local,
        "cr_doomed",
        "title",
        json!({"title":format!("About {CANARY}"),"title_fallback":CANARY}),
        100,
    );
    // The attachment, where an upload really lands, referenced by an attach receipt and a prompt.
    let attachment = workspace
        .join(".cloudroom/attachments/up1")
        .join(format!("{CANARY}.txt"));
    fs::create_dir_all(attachment.parent().unwrap()).unwrap();
    fs::write(&attachment, format!("attachment body {CANARY}")).unwrap();
    local
        .append(
            "cr_doomed",
            "receipt",
            json!({"request_id":"up1","command":"attach","state":"completed",
                "input":{"id":"up1","name":format!("{CANARY}.txt"),"kind":"file","path":attachment}}),
            None,
        )
        .unwrap();
    // Claude's own transcript and the session's subagent folder beside it.
    let native = "11111111-2222-3333-4444-555555555555";
    let transcript = home.join(".claude/projects/-ws").join(format!("{native}.jsonl"));
    fs::create_dir_all(transcript.parent().unwrap()).unwrap();
    fs::write(&transcript, format!("{{\"type\":\"user\",\"text\":\"{CANARY}\"}}\n")).unwrap();
    let subagents = home.join(".claude/projects/-ws").join(native).join("subagents");
    fs::create_dir_all(&subagents).unwrap();
    fs::write(subagents.join("a.jsonl"), CANARY).unwrap();
    local
        .append(
            "cr_doomed",
            "native_identity",
            json!({"id":native,"path":transcript}),
            None,
        )
        .unwrap();
    // Every side copy in the state folder, plus the stderr diagnostics.
    for path in [
        state.join("notes/cr_doomed"),
        state.join("ended-tasks/cr_doomed"),
        state.join("histories/cr_doomed"),
        state.join("replies/cr_child.json"),
    ] {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, CANARY).unwrap();
    }
    let diagnostics = state.join("harness-diagnostics");
    fs::create_dir_all(&diagnostics).unwrap();
    fs::write(
        diagnostics.join("stderr.jsonl"),
        format!(
            "{}\n{}\n",
            json!({"session_id":"cr_doomed","stderr":CANARY}),
            json!({"session_id":"cr_keep","stderr":"ordinary"})
        ),
    )
    .unwrap();
    // A snapshot holding the canary too, so the rebuild has something to prove.
    local.save_snapshot();
    assert!(contains(&tree_bytes(&root), CANARY), "the fixture holds the canary");
    let generation = local.generation.clone();

    meta(&mut local, "cr_doomed", "gone", json!({"reason":"deleted"}), 200);
    let cascade = local.gone_cascade("cr_doomed").unwrap();
    assert_eq!(cascade, ["cr_child", "cr_doomed"], "the child goes with it");
    let report = purge_now(&mut local, &["cr_child", "cr_doomed"]);

    assert!(report.failures.is_empty(), "{:?}", report.failures);
    assert_ne!(report.generation, generation);
    assert_eq!(report.sessions_after, 1);
    assert!(
        !contains(&tree_bytes(&root), CANARY),
        "the canary survived the purge somewhere under {}",
        root.display()
    );
    // The survivor is whole, the tombstones say only that two IDs died, and both hold across a restart.
    drop(local);
    let local = Local::open(&state).unwrap();
    assert_eq!(local.sessions.keys().collect::<Vec<_>>(), ["cr_keep"]);
    assert_eq!(local.tombstones.len(), 2);
    let ledger = fs::read_to_string(state.join(TOMBSTONES)).unwrap();
    assert!(ledger.len() < 400, "a hundred bytes each, roughly: {ledger}");
    assert!(!ledger.contains(CANARY));
    let _ = fs::remove_dir_all(&root);
}

/// The rewrite keeps survivors exactly: contiguous sequences from 1, metadata, archive state, queues and
/// receipts all replay the same, embedded sequences still point at their own records, and the generation
/// changes every time.
#[test]
fn a_rewrite_renumbers_contiguously_and_replays_the_same() {
    let root = dir("rewrite");
    let (state, workspace) = (root.join("state"), root.join("ws"));
    let mut local = Local::open(&state).unwrap();
    // Interleave the sessions so the purge really has to renumber, not just truncate.
    for id in ["a", "dead", "b"] {
        session(&mut local, id, &workspace, json!({}), &format!("prompt for {id}"));
    }
    meta(&mut local, "a", "title", json!({"title":"Kept name"}), 100);
    meta(&mut local, "a", "pin", json!({"pinned_at":1234}), 101);
    local.append("dead", "archive", json!({"archived":true}), None).unwrap();
    local.append("b", "archive", json!({"archived":true}), None).unwrap();
    // A thread report and its acknowledgement: the ack names the title record's sequence, and a rewrite
    // that didn't remap it would bring the settled report back.
    let titled = local
        .append("a", "title", json!({"title":"Renamed by its agent","wake":"w1"}), None)
        .unwrap()
        .sequence;
    assert_eq!(local.sessions["a"].thread_reports.len(), 1);
    local
        .append("a", "thread_report", json!({"seq":titled}), None)
        .unwrap();
    assert!(local.sessions["a"].thread_reports.is_empty());
    session(&mut local, "c", &workspace, json!({"parent_session":"a"}), "a child");
    let before: BTreeMap<_, _> = ["a", "b", "c"]
        .iter()
        .map(|id| (id.to_string(), manifest_entry(&local, &local.sessions[*id])))
        .collect();
    let first = local.generation.clone();

    let report = purge_now(&mut local, &["dead"]);
    assert_eq!(report.records_after, local.journal.last());
    let names = journal_files(&state).unwrap();
    let records: Vec<_> = names.iter().filter(|n| n.ends_with(".record")).collect();
    assert_eq!(records.len() as u64, report.records_after);
    for (i, name) in records.iter().enumerate() {
        assert_eq!(*name, &outbox::record_name(i as u64 + 1), "contiguous from 1");
    }
    // The snapshot was rebuilt from the new journal, not copied: it can't name the dead session.
    let snapshot = fs::read_to_string(state.join("snapshot.json")).unwrap();
    assert!(!snapshot.contains("\"dead\""));
    assert_ne!(local.generation, first);
    drop(local);

    let mut local = Local::open(&state).unwrap();
    for (id, want) in &before {
        assert_eq!(&manifest_entry(&local, &local.sessions[id]), want, "{id}");
    }
    assert!(local.sessions["a"].thread_reports.is_empty(), "the ack still settles its report");
    assert!(local.sessions["b"].archived);
    assert_eq!(local.sessions["a"].title.as_deref(), Some("Renamed by its agent"));
    // Appending continues from the new end, and a second rewrite changes the generation again.
    let generation = local.generation.clone();
    local.append("a", "state", json!({"state":"sleeping"}), None).unwrap();
    assert_eq!(local.journal.last(), report.records_after + 1);
    purge_now(&mut local, &["b"]);
    assert_ne!(local.generation, generation);
    let _ = fs::remove_dir_all(&root);
}

/// A verification mismatch aborts with the live journal untouched. Forced here by damaging the staging
/// journal between the bulk pass and the check, which is the shape a real bug would take.
#[test]
fn a_failed_verification_leaves_the_journal_untouched() {
    let root = dir("verify");
    let (state, workspace) = (root.join("state"), root.join("ws"));
    let mut local = Local::open(&state).unwrap();
    session(&mut local, "a", &workspace, json!({}), "keep");
    session(&mut local, "dead", &workspace, json!({}), "drop");
    let (last, generation) = (local.journal.last(), local.generation.clone());
    let mut prepared = prepare(&state, BTreeSet::from(["dead".into()]), last).unwrap();
    prepared.staging.sessions.get_mut("a").unwrap().archived = true;
    let error = finish(&mut local, prepared, &[]).unwrap_err();
    assert!(error.to_string().contains("verification failed"), "{error}");
    assert_eq!(local.journal.last(), last);
    assert_eq!(local.generation, generation);
    assert_eq!(local.sessions.len(), 2);
    assert!(!state.join(NEW).exists(), "the staging litter goes");
    let _ = fs::remove_dir_all(&root);
}

/// Every crash point in the swap. Startup must find either the old journal or the verified new one, and
/// these build each intermediate state by hand rather than trusting the phase names.
#[test]
fn a_crash_at_any_point_leaves_one_whole_journal() {
    for phase in ["leftover", "swapping", "old_out"] {
        let root = dir(phase);
        let (state, workspace) = (root.join("state"), root.join("ws"));
        let mut local = Local::open(&state).unwrap();
        session(&mut local, "a", &workspace, json!({}), "keep");
        session(&mut local, "dead", &workspace, json!({}), "drop");
        let upto = local.journal.last();
        let prepared = prepare(&state, BTreeSet::from(["dead".into()]), upto).unwrap();
        // Finish the staging the way `finish` does, then stop at the crash point instead of swapping.
        let generation = new_generation();
        let mut prepared = prepared;
        prepared.staging.save_snapshot();
        drop(prepared.staging);
        let _ = fs::remove_file(state.join(NEW).join("lock"));
        write_ledger(&state.join(NEW), &BTreeMap::from([(
            "dead".to_string(),
            Tombstone { session_id: "dead".into(), deleted_at_ms: 1, generation: generation.clone() },
        )]))
        .unwrap();
        atomic_write(&state.join(NEW).join(GENERATION), generation.as_bytes()).unwrap();
        drop(local);
        match phase {
            // Crashed before the marker: the staging never passed, so it's litter and the old journal wins.
            "leftover" => {}
            // Crashed with the old journal half moved out.
            "swapping" => {
                set_marker(&state, "swapping", &generation).unwrap();
                fs::create_dir_all(state.join(OLD)).unwrap();
                for name in journal_files(&state).unwrap().iter().take(3) {
                    fs::rename(state.join(name), state.join(OLD).join(name)).unwrap();
                }
            }
            // Crashed with the old journal out and the new one half in.
            _ => {
                set_marker(&state, "swapping", &generation).unwrap();
                move_journal(&state, &state.join(OLD)).unwrap();
                set_marker(&state, "old_out", &generation).unwrap();
                for name in journal_files(&state.join(NEW)).unwrap().iter().take(2) {
                    fs::rename(state.join(NEW).join(name), state.join(name)).unwrap();
                }
            }
        }
        let local = Local::open(&state).unwrap();
        if phase == "leftover" {
            assert_eq!(local.sessions.len(), 2, "the old journal, whole");
            assert_eq!(local.journal.last(), upto);
        } else {
            assert_eq!(local.sessions.keys().collect::<Vec<_>>(), ["a"], "{phase}");
            assert_eq!(local.generation, generation, "{phase}");
            assert!(local.tombstones.contains_key("dead"), "{phase}");
        }
        assert!(!state.join(NEW).exists() && !state.join(OLD).exists() && !state.join(MARKER).exists());
        let _ = fs::remove_dir_all(&root);
    }
}

/// Children, grandchildren and the whole continuation chain go with a delete, whichever end Paul clicks.
/// A fork keeps its own thread, and deleting a child alone leaves the parent alone.
#[test]
fn a_delete_takes_children_and_continuations_but_not_forks() {
    let root = dir("cascade");
    let (state, workspace) = (root.join("state"), root.join("ws"));
    let mut local = Local::open(&state).unwrap();
    session(&mut local, "old", &workspace, json!({}), "before the switch");
    session(&mut local, "live", &workspace, json!({}), "after the switch");
    local
        .append("live", "continued", json!({"from":"old","thread_meta":{}}), None)
        .unwrap();
    session(&mut local, "kid", &workspace, json!({"parent_session":"live"}), "child");
    session(&mut local, "grand", &workspace, json!({"parent_session":"kid"}), "grandchild");
    session(&mut local, "oldkid", &workspace, json!({"parent_session":"old"}), "child of the old one");
    session(&mut local, "fork", &workspace, json!({"fork":{"session":"live"}}), "side chat");
    session(&mut local, "other", &workspace, json!({}), "unrelated");

    // Deleting a child alone takes its own children and nothing above it.
    assert_eq!(
        local.cascade(&BTreeSet::from(["kid".into()])),
        BTreeSet::from(["grand".into(), "kid".into()])
    );
    meta(&mut local, "live", "gone", json!({"reason":"deleted"}), 500);
    let cascade = local.gone_cascade("live").unwrap();
    assert_eq!(cascade, ["grand", "kid", "live", "old", "oldkid"]);
    assert!(cascade.iter().all(|id| local.sessions[id].gone()));
    assert!(!local.sessions["fork"].gone() && !local.sessions["other"].gone());
    // The same family from the other end, and a second call changes nothing.
    assert_eq!(local.gone_cascade("old").unwrap(), cascade);
    purge_now(&mut local, &cascade.iter().map(String::as_str).collect::<Vec<_>>());
    assert_eq!(local.sessions.keys().collect::<Vec<_>>(), ["fork", "other"]);
    let _ = fs::remove_dir_all(&root);
}

/// Build 66: an app gate is a plain session placed under its Lead by
/// metadata alone, because a real child would inherit the Lead's
/// workspace and prompt. Deleting the Lead still has to take it.
#[test]
fn a_delete_takes_children_thread_metadata_placed() {
    let root = dir("meta-cascade");
    let (state, workspace) = (root.join("state"), root.join("ws"));
    let mut local = Local::open(&state).unwrap();
    session(&mut local, "lead", &workspace, json!({}), "the Lead");
    session(&mut local, "builder", &workspace, json!({"origin":"app-thread"}), "the packet");
    session(&mut local, "nested", &workspace, json!({"parent_session":"builder"}), "a helper");
    session(&mut local, "other", &workspace, json!({}), "unrelated");
    meta(&mut local, "builder", "parent", json!({"parent_thread_id":"thread-lead","parent_session_id":"lead"}), 100);
    meta(&mut local, "lead", "gone", json!({"reason":"deleted"}), 500);
    assert_eq!(local.gone_cascade("lead").unwrap(), ["builder", "lead", "nested"]);
    assert!(!local.sessions["other"].gone());
    let _ = fs::remove_dir_all(&root);
}

/// A dead ID stays dead: late records can't recreate it, the ledger survives rewrites and restarts, and
/// a delete recorded by an older core (journaled `gone`, no ledger) is reconciled rather than lost.
#[test]
fn a_tombstone_blocks_resurrection_and_survives_everything() {
    let root = dir("tombstone");
    let (state, workspace) = (root.join("state"), root.join("ws"));
    let mut local = Local::open(&state).unwrap();
    session(&mut local, "a", &workspace, json!({}), "keep");
    session(&mut local, "dead", &workspace, json!({}), "drop");
    session(&mut local, "later", &workspace, json!({}), "also drop, later");
    meta(&mut local, "dead", "gone", json!({"reason":"deleted"}), 700);
    local.gone_cascade("dead").unwrap();
    purge_now(&mut local, &["dead"]);

    // A relay report or a harness's final event arriving late.
    assert!(local.append("dead", "parent_report", json!({"request_id":"x"}), None).is_err());
    assert!(!local.sessions.contains_key("dead"));
    // Another rewrite and a restart both carry the ledger across.
    meta(&mut local, "later", "gone", json!({"reason":"deleted"}), 800);
    local.gone_cascade("later").unwrap();
    purge_now(&mut local, &["later"]);
    drop(local);
    let local = Local::open(&state).unwrap();
    assert_eq!(local.tombstones.keys().collect::<Vec<_>>(), ["dead", "later"]);
    assert_eq!(local.tombstones["dead"].deleted_at_ms, 700, "when Paul deleted it, not when it compacted");
    drop(local);

    // Build 53's shape: a journaled delete with no ledger at all.
    let root = dir("tombstone-53");
    let (state, workspace) = (root.join("state"), root.join("ws"));
    let mut local = Local::open(&state).unwrap();
    session(&mut local, "dead", &workspace, json!({}), "deleted under the old core");
    session(&mut local, "kid", &workspace, json!({"parent_session":"dead"}), "its orphan");
    meta(&mut local, "dead", "gone", json!({"reason":"deleted"}), 900);
    assert!(local.tombstones.is_empty());
    let (deleted, _) = local.purge_pending(now_ms());
    assert_eq!(deleted, BTreeSet::from(["dead".into(), "kid".into()]), "pending, cascade and all");
    local.gone_cascade("dead").unwrap();
    assert_eq!(local.tombstones.len(), 2);
    let _ = fs::remove_dir_all(&root);
}

/// Shared things stay. An attachment two threads reference, a native conversation a survivor also
/// names, and a harness that keeps everything in one database — the first two because a live thread
/// needs them, the third because guessing at a schema isn't a purge.
#[test]
fn shared_copies_survive_and_shared_databases_are_named_not_guessed() {
    let root = dir("shared");
    let (state, workspace, home) = (root.join("state"), root.join("ws"), root.join("home"));
    let mut local = Local::open(&state).unwrap();
    session(&mut local, "a", &workspace, json!({}), "keep");
    session(&mut local, "dead", &workspace, json!({}), "drop");
    let shared = workspace.join(".cloudroom/attachments/up/shared.txt");
    let alone = workspace.join(".cloudroom/attachments/up2/alone.txt");
    for path in [&shared, &alone] {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, "body").unwrap();
    }
    for (id, path) in [("a", &shared), ("dead", &shared), ("dead", &alone)] {
        local
            .append(
                id,
                "receipt",
                json!({"request_id":format!("r_{id}_{}", path.file_name().unwrap().to_string_lossy()),
                    "command":"prompt","state":"completed",
                    "input":{"text":"see this","attachments":[{"path":path,"kind":"file"}]}}),
                None,
            )
            .unwrap();
    }
    // The same native conversation, named by both.
    let native = "11111111-2222-3333-4444-555555555555";
    let transcript = home.join(".claude/projects/-ws").join(format!("{native}.jsonl"));
    fs::create_dir_all(transcript.parent().unwrap()).unwrap();
    fs::write(&transcript, "shared conversation").unwrap();
    for id in ["a", "dead"] {
        local.append(id, "native_identity", json!({"id":native,"path":transcript}), None).unwrap();
    }
    // And a Hermes session, whose store is one database for everything.
    session(&mut local, "hermes", &workspace, json!({"harness":"hermes"}), "in a shared db");
    let db = home.join(".hermes/state.db");
    fs::create_dir_all(db.parent().unwrap()).unwrap();
    fs::write(&db, "everyone's sessions").unwrap();
    local
        .append("hermes", "native_identity", json!({"id":"ses_1","path":db}), None)
        .unwrap();

    let report = purge_now(&mut local, &["dead", "hermes"]);
    assert!(shared.exists(), "a survivor references it");
    assert!(!alone.exists() && !alone.parent().unwrap().exists());
    assert!(transcript.exists(), "a survivor's conversation");
    assert!(db.exists());
    assert!(
        report.unproven.iter().any(|l| l.contains("hermes") && l.contains("shared database")),
        "{:?}",
        report.unproven
    );
    assert!(report.unproven.iter().any(|l| l.contains("surviving session")));
    let _ = fs::remove_dir_all(&root);
}

/// The probe clock, with time the test controls: a marked session and its child stay for a week of quiet,
/// then both are due, and a probe a script reuses keeps moving its own clock.
#[test]
fn test_sessions_expire_after_a_week_of_quiet() {
    let root = dir("probes");
    let (state, workspace) = (root.join("state"), root.join("ws"));
    let mut local = Local::open(&state).unwrap();
    session(&mut local, "a", &workspace, json!({}), "Paul's");
    session(
        &mut local,
        "probe",
        &workspace,
        json!({"origin":"test","origin_label":"browser check"}),
        "ours",
    );
    session(&mut local, "probe_kid", &workspace, json!({"parent_session":"probe"}), "ours too");
    let created = local.sessions["probe"].created_at.unwrap();
    assert!(local.is_test("probe") && local.is_test("probe_kid") && !local.is_test("a"));
    assert_eq!(local.sessions["probe"].origin_label(), Some("browser check"));

    let day = 24 * 60 * 60 * 1000;
    assert!(local.purge_pending(created + 6 * day).1.is_empty(), "evidence kept for the week");
    let (_, probes) = local.purge_pending(created + 8 * day);
    assert_eq!(probes, BTreeSet::from(["probe".into(), "probe_kid".into()]));
    // Deleted threads are due at once, whatever the probe clock says.
    meta(&mut local, "a", "gone", json!({"reason":"deleted"}), created);
    let (deleted, probes) = local.purge_pending(created + day);
    assert_eq!(deleted, BTreeSet::from(["a".into()]));
    assert!(probes.is_empty());
    let _ = fs::remove_dir_all(&root);
}

fn manager(root: &Path) -> Arc<Manager> {
    Manager::open(crate::config::Config {
        listen: "127.0.0.1:0".parse().unwrap(),
        token: String::new(),
        state_dir: root.join("state"),
        repository: root.to_path_buf(),
        api_url: None,
        store: "test".into(),
        instance: None,
        account_home: root.join("home"),
        default_harness: runtime::Kind::Codex,
        harnesses: Default::default(),
        storage: None,
        rpc_timeout: Duration::from_secs(30),
        diagnostic_upload: Duration::from_secs(1),
        previous_exit_wait: Duration::ZERO,
        boundary: None,
    })
    .unwrap()
}

/// The GUI contract, through the Manager: probes invisible in the list and the dashboard, generation and
/// tombstones and storage present, a `gone` patch cascading and tombstoning at once, a dead ID refused
/// new work but still answering a queued metadata edit, and compact-now finishing the job.
#[tokio::test]
async fn the_session_list_carries_generation_tombstones_and_storage() {
    let root = dir("manager");
    let workspace = root.join("ws");
    fs::create_dir_all(&workspace).unwrap();
    let m = manager(&root);
    {
        let mut local = m.local.lock().unwrap();
        session(&mut local, "a", &workspace, json!({}), "Paul's thread");
        session(&mut local, "kid", &workspace, json!({"parent_session":"a"}), "its child");
        session(&mut local, "b", &workspace, json!({}), "kept");
        session(
            &mut local,
            "probe",
            &workspace,
            json!({"origin":"test","origin_label":"ours"}),
            "a probe",
        );
        local.append("b", "archive", json!({"archived":true}), None).unwrap();
    }
    let list = m.list_sessions();
    let ids: Vec<_> = list["sessions"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|s| s["session_id"].as_str())
        .collect();
    assert_eq!(ids.len(), 3, "the probe isn't in Paul's list: {ids:?}");
    assert_eq!(list["total"], 3);
    assert_eq!(list["thread_sync"], true);
    assert!(list["generation"].as_str().is_some_and(|g| !g.is_empty()));
    assert_eq!(list["tombstones"], json!([]));
    assert_eq!(list["storage"]["live"], 2);
    assert_eq!(list["storage"]["archived"], 1);
    assert_eq!(list["storage"]["test"], 1);
    assert!(list["storage"]["journal_bytes"].as_u64().unwrap() > 0);
    assert!(
        !serde_json::to_string(&m.dashboard()).unwrap().contains("probe"),
        "nor on the dashboard"
    );
    let generation = list["generation"].clone();

    // One `gone` patch on the parent, as the GUI sends it.
    let answer = m
        .set_thread_meta(
            "a",
            &[json!({"field":"gone","value":{"reason":"deleted"},"changed_at":4242,"request_id":"g1"})],
        )
        .unwrap();
    assert_eq!(answer["gone_sessions"], json!(["a", "kid"]));
    let list = m.list_sessions();
    // Gone from `sessions` at once, debounce or not: the GUI doesn't treat a listed session as dead.
    assert_eq!(list["total"], 1);
    assert_eq!(list["sessions"][0]["session_id"], "b");
    assert!(!serde_json::to_string(&m.dashboard()).unwrap().contains("\"kid\""));
    assert_eq!(list["storage"]["pending_purge"], 2);
    assert_eq!(list["storage"]["tombstones"], 2);
    assert_eq!(
        list["tombstones"],
        json!([{"session_id":"a","deleted_at_ms":4242},{"session_id":"kid","deleted_at_ms":4242}])
    );
    // New work is refused while the bytes still exist, and so is re-creating the ID.
    assert!(m.command("a", "p9".into(), "prompt", json!({"text":"again"})).is_err());
    assert!(m.command("kid", "p9".into(), "prompt", json!({"text":"again"})).is_err());
    // A queued rename for a dead thread is answered, not refused into an outbox forever.
    let answer = m
        .set_thread_meta(
            "a",
            &[json!({"field":"title","value":{"title":"late"},"changed_at":9999,"request_id":"t9"})],
        )
        .unwrap();
    assert_eq!(answer["results"][0]["applied"], false);

    let report = m.compact_history_now().await.unwrap();
    assert_eq!(report.purged, ["a", "kid"]);
    assert!(report.deferred.is_empty());
    let list = m.list_sessions();
    assert_ne!(list["generation"], generation);
    assert_eq!(list["total"], 1);
    assert_eq!(list["storage"]["pending_purge"], 0);
    assert_eq!(list["storage"]["tombstones"], 2);
    // After the purge the ID is still refused, and a late patch still gets an answer.
    assert!(m.command("a", "p10".into(), "prompt", json!({"text":"again"})).is_err());
    let answer = m
        .set_thread_meta(
            "a",
            &[json!({"field":"gone","value":{"reason":"deleted"},"changed_at":9999,"request_id":"g2"})],
        )
        .unwrap();
    assert_eq!(answer["results"][0]["applied"], false);
    let _ = fs::remove_dir_all(&root);
}

/// A delete whose agent hasn't settled waits rather than taking a running thread out from under its
/// tasks, and it doesn't block the deletes that are ready.
#[test]
fn a_busy_family_waits_without_blocking_the_others() {
    let root = dir("busy");
    let (state, workspace) = (root.join("state"), root.join("ws"));
    let mut local = Local::open(&state).unwrap();
    session(&mut local, "busy", &workspace, json!({}), "mid-turn");
    session(&mut local, "kid", &workspace, json!({"parent_session":"busy"}), "its child");
    session(&mut local, "ready", &workspace, json!({}), "settled");
    local.append("busy", "state", json!({"state":"running_turn"}), None).unwrap();
    for id in ["busy", "ready"] {
        meta(&mut local, id, "gone", json!({"reason":"deleted"}), 100);
        local.gone_cascade(id).unwrap();
    }
    let ready = local.ready_to_purge(&BTreeSet::from(["busy".into(), "kid".into(), "ready".into()]));
    assert_eq!(ready, BTreeSet::from(["ready".into()]), "the family goes whole or not at all");
    local.append("busy", "state", json!({"state":"sleeping"}), None).unwrap();
    let ready = local.ready_to_purge(&BTreeSet::from(["busy".into(), "kid".into()]));
    assert_eq!(ready.len(), 2);
    let _ = fs::remove_dir_all(&root);
}

/// The offline command: a dry run that changes nothing, an unknown ID that stops the whole thing, a
/// running core that refuses it, and a real run that cascades and tombstones.
#[test]
fn the_offline_command_dry_runs_refuses_and_purges() {
    let root = dir("cli");
    let (state, workspace) = (root.join("state"), root.join("ws"));
    let mut local = Local::open(&state).unwrap();
    session(&mut local, "a", &workspace, json!({}), "keep");
    session(&mut local, "probe", &workspace, json!({}), "an old script's session");
    session(&mut local, "orphan", &workspace, json!({"parent_session":"probe"}), "its child");
    let ids = root.join("ids.txt");
    fs::write(&ids, "# stage A\nprobe\n").unwrap();
    let run = |extra: &[&str]| {
        let mut args: Vec<String> = vec![
            "--state-dir".into(),
            state.to_string_lossy().into(),
            "--ids-file".into(),
            ids.to_string_lossy().into(),
        ];
        args.extend(extra.iter().map(|s| s.to_string()));
        cli(&args)
    };
    // The core holds the lock, so the command refuses rather than racing it.
    assert!(run(&[]).unwrap_err().to_string().contains("core is running"));
    drop(local);

    let before = tree_bytes(&state).len();
    assert_eq!(run(&["--dry-run"]).unwrap(), 0);
    assert_eq!(Local::open(&state).unwrap().sessions.len(), 3, "a dry run changes nothing");
    assert_eq!(tree_bytes(&state).len(), before);
    // A typo stops everything: no partial purge, no guessing.
    let bad = root.join("bad.txt");
    fs::write(&bad, "probe\nnope\n").unwrap();
    let error = cli(&[
        "--state-dir".into(),
        state.to_string_lossy().into(),
        "--ids-file".into(),
        bad.to_string_lossy().into(),
        "--yes".into(),
    ])
    ;
    assert_eq!(error.unwrap(), 1, "an unknown ID fails the whole command");
    assert_eq!(Local::open(&state).unwrap().sessions.len(), 3);

    assert_eq!(run(&["--yes"]).unwrap(), 0);
    let local = Local::open(&state).unwrap();
    assert_eq!(local.sessions.keys().collect::<Vec<_>>(), ["a"]);
    assert_eq!(local.tombstones.len(), 2, "the child came with it, both tombstoned");
    drop(local);
    // Running it again is a no-op rather than an error, so a deploy script can be re-run.
    assert_eq!(run(&["--yes"]).unwrap(), 0);
    let _ = fs::remove_dir_all(&root);
}
