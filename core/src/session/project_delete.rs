//! Deleting a project on the server: its threads really go, and so does its folder.
//!
//! Until build 66 the app archived a deleted project's server threads and left the
//! folder where it was, which is how Paul ended up with an old test folder on the server
//! that Finder couldn't remove either (the stacked reasons live in
//! `workspace/delete.rs`). His scope was exact: "Only when I delete the project".
//! Deleting one thread still touches no folder, here or anywhere else.
//!
//! Order is the whole design, because the likely failure is the folder and the
//! expensive one is the threads:
//!
//! 1. Every guard runs, and a thread that's working stops the delete by name. Paul
//!    asked for a clear message there, not a delete that quietly kills a turn.
//! 2. The folder goes first, with its own preflight. The root-owned receipts tree
//!    fails that preflight before a single file moves, so the ordinary failure leaves
//!    the project, its threads and its files exactly as they were.
//! 3. The threads go through build 55's real delete — the journaled `gone`, the
//!    cascade to children and continuations, a tombstone per ID, and the purge loop
//!    takes the bytes within minutes. The receipts service already reads those
//!    tombstones and strips each receipt to its spend numbers, so his totals stay
//!    true and no title survives; it also only writes into a workspace that still
//!    exists, so it can't recreate the folder this just removed.
//! 4. The registry entries go last. They're what a retry finds the project by, and
//!    every step above is safe to run again: a missing folder is success, a gone
//!    thread stays gone.
//!
//! The app only drops its local project after this answers success, so a failure
//! anywhere leaves the project in the sidebar with the error in front of Paul, never
//! a vanished project whose files are still sitting on the server.

use super::*;
use crate::workspace::delete::DeleteRefusal;
use std::collections::BTreeSet;

/// Whether work is happening or about to. An idle agent with a live process isn't
/// working — the delete stops and sleeps it the way a thread delete does — but Paul's
/// work blocks, in every shape it can be waiting in.
///
/// `busy()` is the core's own answer and it covers what a state list here missed: a
/// pending session, one waiting for its files, a turn in flight whatever the state
/// says, and a queued prompt on an otherwise idle thread, which is work Paul asked for
/// that a delete would have silently eaten. Interrupting and rewinding stay named on
/// top, because `busy()` doesn't count either once the request clears, and deleting a
/// folder out from under a rewind is exactly as bad as deleting it mid-turn. A plain
/// suspended session still doesn't block — nothing is running and nothing is queued —
/// while a suspended one holding a queue does, through `busy()`.
fn working(session: &Session) -> bool {
    session.busy() || matches!(session.state, SessionState::Interrupting | SessionState::Rewinding)
}

impl Manager {
    /// What deleting this project would take, for the app's confirmation: the real
    /// folder name (a same-named project may live at `test-bb_proj_…`, and the
    /// confirmation has to name the folder that actually goes), whether it's on disk,
    /// and how many server threads the core holds for it. `Ok(None)` is a project the
    /// server has never heard of.
    pub fn project_delete_preview(&self, id: &str) -> std::result::Result<Option<Value>, DeleteRefusal> {
        let Some(folder) = self.workspaces.project_folder(id)? else { return Ok(None) };
        let family = self.workspaces.project_family(&folder.workspace).unwrap_or_else(|_| vec![folder.workspace.clone()]);
        let threads = self.project_sessions(&family, &[]).len();
        Ok(Some(json!({
            "workspace_id": folder.workspace.id,
            "folder": folder.workspace.path,
            "folder_name": folder.name,
            "folder_on_disk": folder.identity.is_some(),
            "server_threads": threads,
        })))
    }

    /// Every session this project holds: the ones registered in its folder (the core
    /// is the authority, so a thread the other Mac started counts even if this Mac
    /// hasn't adopted it), plus the ones the deleting Mac names from its own bindings,
    /// which covers a thread that ran at the root or before workspaces existed. The
    /// Mac can already delete any thread it can name, so taking its list widens
    /// nothing; it only stops a stray binding from outliving its project.
    fn project_sessions(&self, family: &[crate::workspace::Workspace], named: &[String]) -> BTreeSet<String> {
        let ids: BTreeSet<&str> = family.iter().map(|w| w.id.as_str()).collect();
        let local = self.local.lock().unwrap();
        let mut seeds: BTreeSet<String> = local
            .sessions
            .values()
            .filter(|s| s.workspace.as_ref().is_some_and(|w| ids.contains(w.id.as_str())))
            .map(|s| s.session_id.clone())
            .collect();
        seeds.extend(named.iter().filter(|id| local.sessions.contains_key(*id)).cloned());
        seeds
    }

    pub async fn delete_project(self: &Arc<Self>, id: &str, named: &[String]) -> std::result::Result<Option<Value>, DeleteRefusal> {
        let Some(folder) = self.workspaces.project_folder(id)? else { return Ok(None) };
        let family = self.workspaces.project_family(&folder.workspace).map_err(|error| {
            DeleteRefusal::new("project_delete_failed", format!("The server couldn't read its project records ({error}). Nothing was deleted."))
        })?;
        let seeds = self.project_sessions(&family, named);

        // The cascade is what's checked, not just the seeds: a child working in
        // another folder is still this project's work, and deleting under it is the
        // thing Paul gets a message about instead.
        let taken = {
            let local = self.local.lock().unwrap();
            let taken = local.cascade(&seeds);
            let busy: Vec<String> = taken
                .iter()
                .filter_map(|id| local.sessions.get(id))
                .filter(|s| !s.gone() && working(s))
                .map(|s| s.title.clone().filter(|t| !t.trim().is_empty()).unwrap_or_else(|| "an untitled thread".into()))
                .collect();
            if !busy.is_empty() {
                let named = busy.iter().take(3).cloned().collect::<Vec<_>>().join(", ");
                let more = if busy.len() > 3 { format!(", and {} more", busy.len() - 3) } else { String::new() };
                return Err(DeleteRefusal::new(
                    "project_delete_running",
                    format!(
                        "{} still working in this project ({named}{more}). Stop {} first, then delete the project. Nothing was deleted.",
                        if busy.len() == 1 { "A thread is" } else { "Threads are" },
                        if busy.len() == 1 { "it" } else { "them" },
                    ),
                ));
            }
            taken
        };

        // The folder first: it's the step that can refuse, and refusing with the
        // threads still intact is a message Paul can act on rather than a half-delete.
        let removed_folder = self.workspaces.remove_project_folder(&folder).await?;

        // A Checker the removed App feature ran never sat in the project: each one got a
        // fresh registered `at-check-*` workspace, and a crash could leave the copy
        // itself behind the registry entry and the archived session. Nobody names those
        // sessions from a sidecar record any more (build 76); the cascade above reaches
        // them through the parent in thread metadata, and their workspaces go here,
        // through the same guards as the project folder.
        let checker_workspaces: BTreeSet<String> = {
            let local = self.local.lock().unwrap();
            taken.iter().filter_map(|id| local.sessions.get(id))
                .filter_map(|s| s.workspace.as_ref().map(|w| w.id.clone()))
                .filter(|id| id.starts_with("at-check-"))
                .collect()
        };
        for checker in &checker_workspaces {
            let Some(copy) = self.workspaces.project_folder(checker).map_err(|refusal| DeleteRefusal {
                code: "project_delete_failed", changed: true,
                message: format!("{} is gone, but a Checker's copy couldn't be cleared: {} The project is still in your sidebar; deleting it again finishes the job.", folder.workspace.path.display(), refusal.message),
            })? else { continue };
            self.workspaces.remove_project_folder(&copy).await.map_err(|refusal| DeleteRefusal {
                code: "project_delete_failed", changed: true,
                message: format!("{} is gone, but a Checker's copy couldn't be cleared: {} The project is still in your sidebar; deleting it again finishes the job.", folder.workspace.path.display(), refusal.message),
            })?;
            let _ = self.workspaces.unregister(std::slice::from_ref(&copy.workspace));
        }

        // Build 55's real delete, seed by seed, exactly as a thread delete lands.
        let now = now_ms();
        let mut gone: BTreeSet<String> = BTreeSet::new();
        {
            let mut local = self.local.lock().unwrap();
            for seed in &seeds {
                if local.sessions.get(seed).is_some_and(|s| !s.gone()) {
                    local.append(seed, "thread_meta",
                        json!({"field":"gone","value":{"reason":"deleted"},"changed_at":now,
                               "request_id":format!("core_project_delete_{now}")}), None)
                        .map_err(|error| DeleteRefusal { code: "project_delete_failed", changed: true,
                            message: format!("The folder {} is gone, but the server couldn't record the thread deletion ({error}). The project is still in your sidebar; deleting it again finishes the job.", folder.workspace.path.display()) })?;
                }
                match local.gone_cascade(seed) {
                    Ok(cascade) => gone.extend(cascade),
                    Err(error) => {
                        return Err(DeleteRefusal { code: "project_delete_failed", changed: true,
                            message: format!("The folder {} is gone, but the server couldn't finish deleting the threads ({error}). The project is still in your sidebar; deleting it again finishes the job.", folder.workspace.path.display()) });
                    }
                }
            }
        }
        // Idle agents in the cascade still hold processes with a deleted cwd. Stop and
        // sleep them the way the thread-meta delete does; a session that never started
        // just refuses, which is fine.
        for target in &taken {
            let base = format!("core_project_delete_{now}");
            let _ = self.command(target, format!("{base}_stop"), "stop", json!({}));
            let _ = self.command(target, format!("{base}_sleep"), "sleep", json!({"end_jobs": true}));
        }
        self.workspaces.unregister(&family).map_err(|error| DeleteRefusal {
            code: "project_delete_failed", changed: true,
            message: format!("The threads and {} are gone, but the server couldn't drop its record of the project ({error}). Deleting the project again clears it.", folder.workspace.path.display()),
        })?;
        Ok(Some(json!({
            "workspace_id": folder.workspace.id,
            "folder": folder.workspace.path,
            "folder_removed": removed_folder,
            "threads_deleted": gone.len(),
            "gone_sessions": gone.into_iter().collect::<Vec<_>>(),
        })))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn seed(manager: &Manager, id: &str, workspace: &crate::workspace::Workspace, state: &str, title: &str) {
        let mut local = manager.local.lock().unwrap();
        local.append(id, "receipt", json!({"request_id": format!("start_{id}"), "command": "start",
            "state": "completed", "input": {"harness": "claude-code", "title": title},
            "workspace": {"id": workspace.id, "path": workspace.path}}), None).unwrap();
        local.append(id, "state", json!({"state": state}), None).unwrap();
    }

    #[tokio::test]
    async fn a_project_delete_takes_the_folder_and_purges_the_threads() {
        let (manager, dir) = test_manager("project-delete", Default::default());
        let doomed = manager.workspaces.resolve("bb_proj_doomed", Some("test")).unwrap();
        let kept = manager.workspaces.resolve("bb_proj_kept", Some("Northwind")).unwrap();
        fs::create_dir_all(doomed.path.join(".warroom/receipts")).unwrap();
        fs::write(doomed.path.join("index.html"), "x").unwrap();
        fs::create_dir_all(&kept.path).unwrap();
        fs::write(kept.path.join("precious.txt"), "keep").unwrap();
        seed(&manager, "cr_doomed", &doomed, "sleeping", "Old test");
        // A Checker the removed App feature left behind: its own registered workspace,
        // a copy a crash left, and nobody naming it in the delete below. The parent in
        // its thread metadata is the only thread back to this project, which is exactly
        // the path build 76 relies on now that no sidecar record lists it.
        let checker = manager.workspaces.resolve("at-check-abc123", Some("at-check-abc123")).unwrap();
        fs::create_dir_all(&checker.path).unwrap();
        fs::write(checker.path.join("snapshot.txt"), "copy").unwrap();
        seed(&manager, "cr_checker", &checker, "sleeping", "Checker");
        manager.local.lock().unwrap().append("cr_checker", "thread_meta",
            json!({"field":"parent","value":{"parent_thread_id":"thr_lead","parent_session_id":"cr_doomed"},
                   "changed_at":100,"request_id":"core_parent_100"}), None).unwrap();
        seed(&manager, "cr_kept", &kept, "sleeping", "Northwind RFQ");

        let preview = manager.project_delete_preview("bb_proj_doomed").unwrap().unwrap();
        assert_eq!(preview["folder_name"], "test");
        assert_eq!(preview["server_threads"], 1);

        let done = manager.delete_project("bb_proj_doomed", &[]).await.unwrap().unwrap();
        assert_eq!(done["folder_removed"], true);
        assert_eq!(done["threads_deleted"], 2);
        assert!(!checker.path.exists(), "the Checker's copy goes with the project");
        assert!(manager.workspaces.get("at-check-abc123").unwrap().is_none());
        assert!(!doomed.path.exists());
        assert_eq!(fs::read_to_string(kept.path.join("precious.txt")).unwrap(), "keep");
        {
            let local = manager.local.lock().unwrap();
            assert!(local.sessions["cr_doomed"].gone(), "real delete, not an archive");
            assert!(local.tombstones.contains_key("cr_doomed"), "the other Mac hears it from the tombstone");
            assert!(!local.sessions["cr_kept"].gone());
        }
        assert!(manager.workspaces.get("bb_proj_doomed").unwrap().is_none());
        // A retry finds no workspace and says so, rather than failing.
        assert!(manager.delete_project("bb_proj_doomed", &[]).await.unwrap().is_none());
        let _ = fs::remove_dir_all(dir);
    }

    #[tokio::test]
    async fn a_working_thread_stops_the_delete_by_name_with_everything_intact() {
        let (manager, dir) = test_manager("project-delete-running", Default::default());
        let project = manager.workspaces.resolve("bb_proj_busy", Some("busy")).unwrap();
        fs::create_dir_all(&project.path).unwrap();
        fs::write(project.path.join("work.txt"), "still here").unwrap();
        seed(&manager, "cr_busy", &project, "running", "Half-finished report");
        let refusal = manager.delete_project("bb_proj_busy", &[]).await.unwrap_err();
        assert_eq!(refusal.code, "project_delete_running");
        assert!(!refusal.changed);
        assert!(refusal.message.contains("Nothing was deleted"), "{}", refusal.message);
        assert_eq!(fs::read_to_string(project.path.join("work.txt")).unwrap(), "still here");
        assert!(!manager.local.lock().unwrap().sessions["cr_busy"].gone());
        let _ = fs::remove_dir_all(dir);
    }

    #[tokio::test]
    async fn deleting_one_thread_leaves_its_folder_alone() {
        // Paul's scope was exact: only the project delete takes the folder. The thread
        // path is the journaled gone plus the cascade, and nothing in it names a path.
        let (manager, dir) = test_manager("project-delete-thread", Default::default());
        let project = manager.workspaces.resolve("bb_proj_kept", Some("Northwind")).unwrap();
        fs::create_dir_all(&project.path).unwrap();
        fs::write(project.path.join("precious.txt"), "keep").unwrap();
        seed(&manager, "cr_one", &project, "sleeping", "One thread");
        manager.set_thread_meta("cr_one", &[json!({"field": "gone", "value": {"reason": "deleted"},
            "changed_at": now_ms(), "request_id": "test_gone_1"})]).unwrap();
        assert!(manager.local.lock().unwrap().sessions["cr_one"].gone());
        assert_eq!(fs::read_to_string(project.path.join("precious.txt")).unwrap(), "keep");
        assert!(manager.workspaces.get("bb_proj_kept").unwrap().is_some());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn queued_and_pending_work_counts_as_working() {
        let session = |state: SessionState| Session { state, ..Session::default() };
        // The shapes a state list missed: not started yet, waiting on files, and an
        // idle thread with a prompt queued behind nothing in particular.
        assert!(working(&session(SessionState::Pending)));
        assert!(working(&session(SessionState::WaitingForFiles)));
        let mut queued = session(SessionState::Idle);
        queued.queue = vec!["p1".into()];
        assert!(working(&queued), "a queued prompt is Paul's work");
        let mut in_flight = session(SessionState::Closing);
        in_flight.current_request = Some("p1".into());
        assert!(working(&in_flight));
        // busy() alone would let these two through once the request cleared.
        assert!(working(&session(SessionState::Interrupting)));
        assert!(working(&session(SessionState::Rewinding)));
        // And the ones that must not block, or no project could ever be deleted.
        for state in [SessionState::Idle, SessionState::Sleeping, SessionState::Suspended,
                      SessionState::Closed, SessionState::Failed, SessionState::ProcessLost] {
            assert!(!working(&session(state.clone())), "{state:?} blocked a delete");
        }
        let mut paused = session(SessionState::Idle);
        (paused.queue, paused.queue_paused) = (vec!["p1".into()], true);
        assert!(!working(&paused), "a queue Paul paused isn't about to run");
    }

    #[tokio::test]
    async fn a_queued_prompt_stops_the_delete_with_everything_intact() {
        let (manager, dir) = test_manager("project-delete-queued", Default::default());
        let project = manager.workspaces.resolve("bb_proj_queued", Some("queued")).unwrap();
        fs::create_dir_all(&project.path).unwrap();
        fs::write(project.path.join("work.txt"), "still here").unwrap();
        seed(&manager, "cr_queued", &project, "idle", "Report Paul queued");
        manager.local.lock().unwrap().sessions.get_mut("cr_queued").unwrap().queue = vec!["p1".into()];
        let refusal = manager.delete_project("bb_proj_queued", &[]).await.unwrap_err();
        assert_eq!(refusal.code, "project_delete_running");
        assert!(refusal.message.contains("Report Paul queued"), "{}", refusal.message);
        assert_eq!(fs::read_to_string(project.path.join("work.txt")).unwrap(), "still here");
        assert!(!manager.local.lock().unwrap().sessions["cr_queued"].gone());
        let _ = fs::remove_dir_all(dir);
    }
}
