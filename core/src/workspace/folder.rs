//! The files a thread takes with it when it gets a folder (build 70).
//!
//! Two shapes, and the difference is the whole point. A chat that started in its own
//! directory owns what's in there, so the list is simply its files. A thread from
//! before build 70 ran in `/code` itself, next to every project, and nothing in the
//! core records which session wrote which path — attachments are the attributable
//! exception and they stay where the conversation points at them. For those threads
//! this lists the top-level entries that belong to no registered workspace and lets
//! the user say which ones were the thread's. It never claims authorship, and the
//! copy never moves, deletes or overwrites: an entry whose name is already taken in
//! the destination stops and gets reported, because the file already there might be
//! the one the user cares about.

use super::*;
use std::time::{SystemTime, UNIX_EPOCH};

/// Top-level names in the root that are never somebody's loose work. `grants` holds
/// the NAS trees and `example` is the configured default repository, which the disk
/// guard refuses to run without. Hidden names cover `.cloudroom`, `.warroom`,
/// `.chats`, `.env.local` and anything a service parks there later; the copy-status
/// files and the throwaway folders the removed App feature's Checker left are services too, they just
/// don't spell it with a dot.
fn service_name(name: &str) -> bool {
    name.starts_with('.')
        || name == "grants"
        || name == "example"
        || name.contains(".cloudroom-files")
        || (name.starts_with("at-check-")
            && name["at-check-".len()..].bytes().all(|b| b.is_ascii_hexdigit()))
}

#[derive(Clone, Debug)]
pub struct FolderFile {
    pub name: String,
    pub directory: bool,
    pub bytes: u64,
    pub modified_ms: u64,
    /// Touched between the thread's first and last activity. For an old thread this
    /// is a hint for the checkbox, never proof; a chat's own files are all true.
    pub during_thread: bool,
}

impl FolderFile {
    pub fn json(&self) -> serde_json::Value {
        serde_json::json!({"name":self.name,"directory":self.directory,"bytes":self.bytes,
            "modified_ms":self.modified_ms,"during_thread":self.during_thread})
    }
}

/// Recursive size and newest modification, without following a link anywhere. The
/// walk is capped: a stray `node_modules` in the root shouldn't make the dialog wait
/// on a census, and the size it shows is for choosing, not accounting.
fn measure(path: &Path, budget: &mut usize) -> (u64, u64) {
    let Ok(info) = fs::symlink_metadata(path) else {
        return (0, 0);
    };
    let modified = info
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_millis() as u64);
    if !info.is_dir() || info.file_type().is_symlink() {
        return (if info.is_file() { info.len() } else { 0 }, modified);
    }
    let (mut bytes, mut newest) = (0u64, modified);
    if let Ok(entries) = fs::read_dir(path) {
        for entry in entries.flatten() {
            if *budget == 0 {
                break;
            }
            *budget -= 1;
            let (size, touched) = measure(&entry.path(), budget);
            bytes = bytes.saturating_add(size);
            newest = newest.max(touched);
        }
    }
    (bytes, newest)
}

impl Workspaces {
    /// What the Add a folder dialog may offer for this workspace, or `None` when the
    /// workspace is already a project folder and there is nothing to offer.
    /// `created_ms`/`last_ms` bound the thread's life for the pre-ticked hint; a
    /// thread still running has no meaningful last activity yet, so "now" is the
    /// honest end of the window.
    pub fn folder_files(
        &self,
        workspace: &Workspace,
        created_ms: Option<u64>,
        last_ms: Option<u64>,
    ) -> io::Result<Option<Vec<FolderFile>>> {
        let shape = self.shape(workspace);
        if shape == "project" {
            return Ok(None);
        }
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |d| d.as_millis() as u64);
        // A minute of slack either side: the session record and the filesystem don't
        // agree to the millisecond, and a file written in the first turn shouldn't
        // fall outside the thread that wrote it.
        let from = created_ms.unwrap_or(0).saturating_sub(60_000);
        let until = last_ms.unwrap_or(now) + 60_000;
        let registered: Vec<PathBuf> = if shape == "root" {
            self.list()?.into_iter().map(|w| w.path).collect()
        } else {
            Vec::new()
        };
        let mut files = Vec::new();
        let entries = match fs::read_dir(&workspace.path) {
            Ok(entries) => entries,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Some(files)),
            Err(error) => return Err(error),
        };
        for entry in entries.flatten() {
            let Some(name) = entry.file_name().to_str().map(str::to_owned) else {
                continue;
            };
            let path = entry.path();
            if shape == "root" {
                if service_name(&name) || registered.contains(&path) {
                    continue;
                }
            } else if name == ".cloudroom" {
                // Attachments and conversation history stay where the thread's own
                // records point. Reads are broad, so the agent can still open them.
                continue;
            }
            let Ok(info) = fs::symlink_metadata(&path) else {
                continue;
            };
            if info.file_type().is_symlink() || !(info.is_dir() || info.is_file()) {
                continue;
            }
            let mut budget = 20_000usize;
            let (bytes, modified_ms) = measure(&path, &mut budget);
            files.push(FolderFile {
                name,
                directory: info.is_dir(),
                bytes,
                modified_ms,
                during_thread: shape == "chat" || (modified_ms >= from && modified_ms <= until),
            });
        }
        // Newest first: the file somebody just made is the one they're looking for.
        files.sort_by(|a, b| b.modified_ms.cmp(&a.modified_ms).then(a.name.cmp(&b.name)));
        Ok(Some(files))
    }

    /// Copies the named top-level entries from a chat or the root into a project
    /// folder, as the agent. Every name is re-checked against a fresh listing, so a
    /// caller can't name `grants`, a registered project or a path with a slash in it
    /// and have the core fetch it. The result names what landed, what was already
    /// there, and what failed — the notice in the thread repeats it, so it has to be
    /// the truth rather than a summary of intentions.
    pub async fn copy_folder_files(
        &self,
        from: &Workspace,
        to: &Workspace,
        names: &[String],
    ) -> io::Result<serde_json::Value> {
        if self.shape(from) == "project" || self.shape(to) != "project" {
            return Err(io::Error::other(
                "files only copy from a chat or the old shared root into a project folder",
            ));
        }
        let offered = self.folder_files(from, None, None)?.unwrap_or_default();
        let mut wanted: Vec<String> = Vec::new();
        let mut missing: Vec<String> = Vec::new();
        for name in names {
            if offered.iter().any(|file| &file.name == name) {
                if !wanted.contains(name) {
                    wanted.push(name.clone());
                }
            } else {
                missing.push(name.clone());
            }
        }
        self.ensure_directory(to).await?;
        let input = serde_json::json!({"from":from.path,"to":to.path,"names":wanted});
        let mut command = Command::new("python3");
        command
            .env_clear()
            .env("PATH", "/usr/local/bin:/usr/bin:/bin")
            .args(["-I", "-c", COPY_SCRIPT])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        if let Some(policy) = &self.policy {
            crate::runtime::linux::as_agent(
                &mut command,
                policy.agent_uid,
                policy.agent_gid,
                None,
                true,
            )?;
        }
        let mut child = command.spawn()?;
        let mut stdin = child.stdin.take().unwrap();
        stdin.write_all(&serde_json::to_vec(&input)?).await?;
        drop(stdin);
        let output = tokio::time::timeout(std::time::Duration::from_secs(600), child.wait_with_output())
            .await
            .map_err(|_| io::Error::other("the file copy took longer than ten minutes and was stopped"))??;
        if !output.status.success() {
            return Err(io::Error::other(format!(
                "the file copy failed: {}",
                String::from_utf8_lossy(&output.stderr).trim()
            )));
        }
        let mut result: serde_json::Value = serde_json::from_slice(&output.stdout)?;
        result["missing"] = serde_json::json!(missing);
        result["from"] = serde_json::json!(from.path);
        result["to"] = serde_json::json!(to.path);
        Ok(result)
    }
}

/// The copy itself, as the agent. `O_EXCL` on every file it creates and a plain
/// `mkdir` for every directory, so nothing already in the destination can be
/// replaced even if it appeared after the check. Links aren't followed or recreated
/// — a link in loose work could point at a grant, and copying what it points at
/// isn't what anybody ticked — they're counted and reported instead. An entry that
/// fails partway takes its partial copy with it, because half a folder that looks
/// whole is worse than a named failure.
const COPY_SCRIPT: &str = r#"
import json, os, shutil, stat, sys
job = json.load(sys.stdin)
src_root, dst_root = job["from"], job["to"]
copied, skipped, failed = [], [], []

def copy_file(src, dst):
    info = os.lstat(src)
    fd = os.open(src, os.O_RDONLY | os.O_NOFOLLOW)
    try:
        out = os.open(dst, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        try:
            shutil.copyfileobj(os.fdopen(os.dup(fd), "rb"), os.fdopen(os.dup(out), "wb"))
        finally:
            os.close(out)
    finally:
        os.close(fd)
    os.chmod(dst, stat.S_IMODE(info.st_mode) & 0o777)
    os.utime(dst, ns=(info.st_atime_ns, info.st_mtime_ns))

def copy_tree(src, dst):
    links = 0
    info = os.lstat(src)
    os.mkdir(dst, 0o700)
    for name in sorted(os.listdir(src)):
        child, target = os.path.join(src, name), os.path.join(dst, name)
        mode = os.lstat(child).st_mode
        if stat.S_ISLNK(mode) or not (stat.S_ISREG(mode) or stat.S_ISDIR(mode)):
            links += 1
        elif stat.S_ISDIR(mode):
            links += copy_tree(child, target)
        else:
            copy_file(child, target)
    os.chmod(dst, stat.S_IMODE(info.st_mode) & 0o777)
    os.utime(dst, ns=(info.st_atime_ns, info.st_mtime_ns))
    return links

for name in job["names"]:
    if name in ("", ".", "..") or "/" in name or "\x00" in name:
        failed.append({"name": name, "error": "not a plain file name"})
        continue
    src, dst = os.path.join(src_root, name), os.path.join(dst_root, name)
    if os.path.lexists(dst):
        skipped.append(name)
        continue
    try:
        if os.path.isdir(src) and not os.path.islink(src):
            links = copy_tree(src, dst)
        else:
            copy_file(src, dst)
            links = 0
        copied.append({"name": name, "skipped_links": links})
    except FileExistsError:
        skipped.append(name)
    except OSError as error:
        # Only the tree this run created goes; dst didn't exist when we checked.
        if os.path.isdir(dst) and not os.path.islink(dst):
            shutil.rmtree(dst, ignore_errors=True)
        elif os.path.lexists(dst):
            try: os.unlink(dst)
            except OSError: pass
        failed.append({"name": name, "error": str(error)})
print(json.dumps({"copied": copied, "already_there": skipped, "failed": failed}))
"#;

#[cfg(test)]
mod tests {
    use super::super::tests::fixture;
    use super::*;

    fn touch(path: &Path, ms: u64) {
        let time = UNIX_EPOCH + std::time::Duration::from_millis(ms);
        let file = fs::File::options().write(true).open(path).unwrap();
        file.set_times(fs::FileTimes::new().set_modified(time)).unwrap();
    }

    #[test]
    fn an_old_thread_is_offered_only_unregistered_top_level_work() {
        let (base, workspaces) = fixture("folder-loose");
        let root = workspaces.root().to_path_buf();
        let project = workspaces.resolve("bb_proj_a", Some("Northwind")).unwrap();
        fs::create_dir_all(&project.path).unwrap();
        let chat = workspaces.chat("cr_other").unwrap();
        fs::create_dir_all(&chat.path).unwrap();
        for name in ["grants", "example", ".cloudroom", ".warroom", "at-check-103a7f"] {
            fs::create_dir_all(root.join(name)).unwrap();
        }
        for name in [".env.local", "Northwind.cloudroom-files", "gone.cloudroom-files-alive"] {
            fs::write(root.join(name), "x").unwrap();
        }
        fs::write(root.join("DASHBOARD-BOT-BRIEF.md"), "brief").unwrap();
        fs::create_dir_all(root.join("TEST")).unwrap();
        fs::write(root.join("TEST/rendering.png"), "png").unwrap();
        // The brief predates the thread; TEST was touched during it.
        touch(&root.join("DASHBOARD-BOT-BRIEF.md"), 1_000_000_000_000);
        let legacy = Workspace { id: "legacy".into(), path: root.clone(), parent: None };
        let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis() as u64;
        let files = workspaces
            .folder_files(&legacy, Some(now - 3_600_000), Some(now))
            .unwrap()
            .unwrap();
        let names: Vec<_> = files.iter().map(|f| f.name.as_str()).collect();
        assert_eq!(names, ["TEST", "DASHBOARD-BOT-BRIEF.md"], "nothing registered, hidden or service-shaped");
        assert!(files[0].during_thread && files[0].directory);
        assert!(!files[1].during_thread, "an older file isn't pre-ticked");
        assert!(workspaces.folder_files(&project, None, None).unwrap().is_none());
        let _ = fs::remove_dir_all(base);
    }

    #[tokio::test]
    async fn a_chats_own_files_copy_without_overwriting_or_moving() {
        let (base, workspaces) = fixture("folder-copy");
        let chat = workspaces.chat("cr_abc").unwrap();
        workspaces.ensure_directory(&chat).await.unwrap();
        fs::write(chat.path.join("notes.md"), "chat notes").unwrap();
        fs::create_dir_all(chat.path.join("src")).unwrap();
        fs::write(chat.path.join("src/main.txt"), "code").unwrap();
        std::os::unix::fs::symlink("/etc", chat.path.join("src/escape")).unwrap();
        fs::create_dir_all(chat.path.join(".cloudroom/attachments")).unwrap();
        let files = workspaces.folder_files(&chat, None, None).unwrap().unwrap();
        assert_eq!(files.len(), 2, "attachments stay put: {files:?}");
        assert!(files.iter().all(|f| f.during_thread));

        let project = workspaces.resolve("bb_proj_b", Some("Shop")).unwrap();
        workspaces.ensure_directory(&project).await.unwrap();
        fs::write(project.path.join("notes.md"), "the Mac's notes").unwrap();
        let result = workspaces
            .copy_folder_files(&chat, &project, &["notes.md".into(), "src".into(), "grants".into()])
            .await
            .unwrap();
        assert_eq!(result["already_there"], serde_json::json!(["notes.md"]));
        assert_eq!(result["missing"], serde_json::json!(["grants"]));
        assert_eq!(result["copied"][0]["name"], "src");
        assert_eq!(result["copied"][0]["skipped_links"], 1);
        assert_eq!(fs::read_to_string(project.path.join("notes.md")).unwrap(), "the Mac's notes");
        assert_eq!(fs::read_to_string(project.path.join("src/main.txt")).unwrap(), "code");
        assert!(!project.path.join("src/escape").exists());
        // Copied, never moved.
        assert_eq!(fs::read_to_string(chat.path.join("src/main.txt")).unwrap(), "code");
        let _ = fs::remove_dir_all(base);
    }
}
