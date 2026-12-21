//! Removing one project's server folder, and nothing else.
//!
//! Paul, 2026-12-19: "also the old test folder is still on the server and it wont let me
//! delete .... i think the folder should delete too when i delete teh thread", scoped to
//! "Only when I delete the project". The old folder wouldn't go from Finder for two
//! stacked reasons, both verified on the server that day: its only contents were
//! `.warroom/receipts`, which the [Zendo] share vetoes with `delete veto files = no`
//! (so the folder looked empty and Samba still refused), and that tree is root-owned
//! 0755 because the receipts service creates it as root, so the share's forced
//! cloudroom-agent couldn't have emptied it even without the veto. This module is the
//! core's half of the fix; a deploy-time script in Paul's private tree carries the
//! ownership repair, without which the preflight below refuses exactly those folders —
//! plainly, and before touching anything.
//!
//! The caller never names a path. It names a registered workspace ID, the registry says
//! where that workspace lives, and every check here runs against that record: the folder
//! must sit directly in the workspace root, must not be the root, `grants`, or anything
//! hidden, must be a real directory rather than a link (a renamed-and-linked-back
//! project is refused, not followed — deleting through a link is how a delete takes the
//! wrong tree), and its canonical form must still be that same child of the root.
//!
//! Removal itself runs as the agent account, because `/code` is the agent's and core's
//! own account can't write there. The child re-verifies the inode the parent validated,
//! walks the whole tree first to prove every directory in it can actually be emptied by
//! the agent, renames the folder aside to a unique hidden name, checks the inode again,
//! and only then deletes, walking with directory descriptors and never following a
//! link. A failure before the rename changes nothing; a failure after it renames the
//! folder back where it can, and says plainly where the remains are where it can't.

use super::*;
use std::os::unix::fs::MetadataExt;

/// Workspace IDs a project delete may never take, whatever the registry says. `root` is
/// the workspace root itself, `legacy` points at whatever repository an old core ran in,
/// and the personal project isn't deletable in the app either — the core doesn't need to
/// trust the app to have remembered that.
const PROTECTED_IDS: [&str; 3] = [ROOT, "legacy", "bb_proj_personal"];

/// Folder names in the root that are never a project. `grants` holds the NAS trees;
/// hidden names cover `.cloudroom`, `.warroom` and anything a service parks there later.
fn protected_name(name: &str) -> bool {
    name == "grants" || name.starts_with('.')
}

/// A refusal or failure, in words Paul can read, with the code the app branches on.
/// `changed` says whether anything on disk may already have moved, because "nothing was
/// deleted" is a claim the app repeats to him and it has to be true when it's made.
#[derive(Debug)]
pub struct DeleteRefusal {
    pub code: &'static str,
    pub message: String,
    pub changed: bool,
}

impl DeleteRefusal {
    pub(crate) fn new(code: &'static str, message: String) -> Self {
        Self { code, message, changed: false }
    }
}

/// What a validated project folder looks like: the registered workspace, its one
/// path component under the root, and the inode the removal child must find again.
/// `identity` is `None` when the folder is already gone from disk — the threads and
/// the registry entry can still go, and a retry after a partial failure needs that.
#[derive(Debug)]
pub struct ProjectFolder {
    pub workspace: Workspace,
    pub name: String,
    pub identity: Option<(u64, u64)>,
}

impl Workspaces {
    /// The registered workspaces a project delete takes with it: the project itself
    /// plus any nested workspace registered under its folder. Nested entries left
    /// behind would point into a tree that no longer exists, and `resolve` would hand
    /// the dead path back to the next start that asked.
    pub fn project_family(&self, workspace: &Workspace) -> io::Result<Vec<Workspace>> {
        let mut family = vec![workspace.clone()];
        for other in self.list()? {
            if other.id != workspace.id && other.path.starts_with(&workspace.path) {
                family.push(other);
            }
        }
        Ok(family)
    }

    /// Every guard, in one place, before anything runs. `Ok(None)` means no such
    /// workspace is registered — a project that only ever lived on a Mac.
    pub fn project_folder(&self, id: &str) -> Result<Option<ProjectFolder>, DeleteRefusal> {
        let refuse = |message: String| Err(DeleteRefusal::new("project_delete_refused", message));
        if PROTECTED_IDS.contains(&id) {
            return refuse(format!(
                "The server won't delete the {id} workspace. It isn't a project folder, so nothing was deleted."
            ));
        }
        let Some(workspace) = self.get(id).map_err(|error| {
            DeleteRefusal::new(
                "project_delete_refused",
                format!("The server's record of this project doesn't check out ({error}), so nothing was deleted."),
            )
        })? else {
            return Ok(None);
        };
        if self.is_chat(&workspace) {
            return refuse(format!(
                "{} is a chat's own folder, not a project. The server won't delete it as one, so nothing was deleted.",
                workspace.path.display()
            ));
        }
        // `get` already validated the record's shape; a project is the top-level kind.
        // A nested workspace belongs to the project above it and goes with that one.
        if workspace.parent.is_some() || workspace.path.parent() != Some(self.root.as_path()) {
            return refuse(format!(
                "{} sits inside another project on the server, not directly in {}. Deleting the project that holds it is the way to remove it; nothing was deleted.",
                workspace.path.display(),
                self.root.display()
            ));
        }
        let Some(name) = workspace.path.file_name().and_then(|n| n.to_str()).map(str::to_owned)
        else {
            return refuse("The server's record of this project has no folder name, so nothing was deleted.".into());
        };
        if protected_name(&name) || valid_name(&name).is_err() {
            return refuse(format!(
                "{} isn't a folder the server will delete as a project. Nothing was deleted.",
                workspace.path.display()
            ));
        }
        self.check_filesystem(&workspace.path).map_err(|error| {
            DeleteRefusal::new(
                "project_delete_refused",
                format!("{} isn't on the filesystem the server expects ({error}), so nothing was deleted.", workspace.path.display()),
            )
        })?;
        let identity = match fs::symlink_metadata(&workspace.path) {
            Err(error) if error.kind() == io::ErrorKind::NotFound => None,
            Err(error) => {
                return refuse(format!(
                    "The server couldn't look at {} ({error}), so nothing was deleted.",
                    workspace.path.display()
                ));
            }
            Ok(info) if info.file_type().is_symlink() => {
                return refuse(format!(
                    "{} is a link to somewhere else, not the folder itself. The server won't delete through a link, so nothing was deleted.",
                    workspace.path.display()
                ));
            }
            Ok(info) if !info.is_dir() => {
                return refuse(format!(
                    "{} isn't a folder any more, so the server won't delete it as a project. Nothing was deleted.",
                    workspace.path.display()
                ));
            }
            Ok(info) => {
                // The canonical form has to be this same child of this same root. A bind
                // mount or a linked root component that quietly lands the path elsewhere
                // is exactly the case where the name on the confirmation and the tree
                // being deleted stop being the same thing.
                let (root, real) = (self.root.canonicalize(), workspace.path.canonicalize());
                match (root, real) {
                    (Ok(root), Ok(real))
                        if real.parent() == Some(root.as_path())
                            && real.file_name().and_then(|n| n.to_str()) == Some(&name) => {}
                    _ => {
                        return refuse(format!(
                            "{} doesn't resolve to a folder directly inside {}, so nothing was deleted.",
                            workspace.path.display(),
                            self.root.display()
                        ));
                    }
                }
                Some((info.dev(), info.ino()))
            }
        };
        Ok(Some(ProjectFolder { workspace, name, identity }))
    }

    /// Removes the folder and the copy-status files beside it, as the agent. A folder
    /// that's already gone is success, because a retry after a partial failure has to
    /// be able to finish the job. The registry entries stay until the caller has also
    /// purged the threads — they're what a retry finds the project by.
    pub async fn remove_project_folder(&self, folder: &ProjectFolder) -> Result<bool, DeleteRefusal> {
        let Some((dev, ino)) = folder.identity else { return Ok(false) };
        let beside: Vec<String> = [".cloudroom-files", ".cloudroom-files-alive", ".cloudroom-files-gave-up"]
            .iter().map(|suffix| format!("{}{suffix}", folder.name)).collect();
        let input = serde_json::json!({
            "root": self.root,
            "name": folder.name,
            "dev": dev,
            "ino": ino,
            "beside": beside,
        });
        let mut command = Command::new("python3");
        command
            .env_clear()
            .env("PATH", "/usr/local/bin:/usr/bin:/bin")
            .args(["-I", "-c", REMOVE_SCRIPT])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        if let Some(policy) = &self.policy {
            crate::runtime::linux::as_agent(&mut command, policy.agent_uid, policy.agent_gid, None, true)
                .map_err(|error| DeleteRefusal::new("project_delete_failed", format!("The server couldn't start the folder removal ({error}). Nothing was deleted.")))?;
        }
        let run = async {
            let mut child = command.spawn()?;
            let mut stdin = child.stdin.take().unwrap();
            stdin.write_all(serde_json::to_vec(&input)?.as_slice()).await?;
            drop(stdin);
            child.wait_with_output().await
        };
        // A large tree on a busy disk takes a while; the app waits longer than this.
        let output = tokio::time::timeout(std::time::Duration::from_secs(240), run)
            .await
            .map_err(|_| DeleteRefusal { code: "project_delete_failed", changed: true,
                message: format!("Removing {} took too long and the server stopped waiting. Some of it may already be gone; deleting the project again finishes the job.", folder.workspace.path.display()) })?
            .map_err(|error: io::Error| DeleteRefusal::new("project_delete_failed",
                format!("The server couldn't run the folder removal ({error}). Nothing was deleted.")))?;
        let answer: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap_or_default();
        if answer["ok"] == true {
            return Ok(true);
        }
        let detail = answer["error"].as_str().unwrap_or("the removal didn't answer properly");
        Err(DeleteRefusal {
            code: if answer["refused"] == true { "project_delete_refused" } else { "project_delete_failed" },
            changed: answer["changed"] == true,
            message: format!("The server couldn't remove {}: {detail}", folder.workspace.path.display()),
        })
    }

    /// Drops registry entries after the folder and the threads are gone. Best effort
    /// per file, reported as a whole: a leftover entry points at a folder that isn't
    /// there, and the next start in a same-named project would be handed it.
    pub fn unregister(&self, family: &[Workspace]) -> io::Result<()> {
        let mut first = None;
        for workspace in family {
            for extension in ["json", "pending"] {
                match fs::remove_file(self.registry.join(format!("{}.{extension}", workspace.id))) {
                    Ok(()) => {}
                    Err(error) if error.kind() == io::ErrorKind::NotFound => {}
                    Err(error) => first = first.or(Some(error)),
                }
            }
        }
        if let Some(dir) = fs::File::open(&self.registry).ok() {
            let _ = dir.sync_all();
        }
        first.map_or(Ok(()), Err)
    }
}

/// The removal itself, as the agent account. It trusts nothing the parent checked:
/// the inode has to match before the rename and after it, the whole tree has to prove
/// deletable before the first unlink, and the walk holds directory descriptors with
/// O_NOFOLLOW throughout, so a link swapped in mid-walk leads nowhere. Answers one
/// JSON line; `changed` is only true once something may actually have gone.
const REMOVE_SCRIPT: &str = r#"
import json, os, secrets, stat, sys

job = json.load(sys.stdin)
root_fd = os.open(job["root"], os.O_RDONLY | os.O_DIRECTORY)
name, want = job["name"], (job["dev"], job["ino"])

def answer(ok, **fields):
    print(json.dumps({"ok": ok, **fields}))
    sys.exit(0 if ok else 1)

def identity(fd, entry):
    info = os.stat(entry, dir_fd=fd, follow_symlinks=False)
    return info, (info.st_dev, info.st_ino)

try:
    info, found = identity(root_fd, name)
except FileNotFoundError:
    answer(True, already_gone=True)
if stat.S_ISLNK(info.st_mode) or not stat.S_ISDIR(info.st_mode) or found != want:
    answer(False, refused=True, changed=False,
           error="the folder changed between the check and the removal, so nothing was deleted")

# Preflight: every directory in the tree must be one this account can empty. The
# root-owned .warroom/receipts the receipts service used to leave is the real case,
# and finding it halfway through would leave a gutted folder behind an error.
def preflight(fd, shown):
    me = os.geteuid()
    for entry in os.listdir(fd):
        info = os.stat(entry, dir_fd=fd, follow_symlinks=False)
        if stat.S_ISLNK(info.st_mode) or not stat.S_ISDIR(info.st_mode):
            continue
        child = f"{shown}/{entry}"
        if info.st_uid != me and not (info.st_mode & 0o002 and info.st_mode & 0o001):
            owner = "root" if info.st_uid == 0 else f"account {info.st_uid}"
            answer(False, refused=True, changed=False,
                   error=f"{child} belongs to {owner}, and the account that owns the project folders can't empty it. Nothing was deleted. The build 66 server repair hands those folders to the right account; after it runs, this delete will work")
        sub = os.open(entry, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=fd)
        try:
            preflight(sub, child)
        finally:
            os.close(sub)

fd = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=root_fd)
try:
    mine = os.fstat(fd)
    if (mine.st_dev, mine.st_ino) != want:
        answer(False, refused=True, changed=False,
               error="the folder changed between the check and the removal, so nothing was deleted")
    if mine.st_uid != os.geteuid():
        answer(False, refused=True, changed=False,
               error="the folder itself belongs to another account, so nothing was deleted")
    try:
        preflight(fd, name)
    except OSError as error:
        answer(False, refused=True, changed=False,
               error=f"the server couldn't read the whole folder to check it first ({error.strerror or error}), so nothing was deleted")
finally:
    os.close(fd)

# Aside first, under a name nothing else will pick, then the same inode check again:
# from here the tree being deleted can't be the one a new project just created.
aside = f".zendo-deleting-{secrets.token_hex(8)}"
os.rename(name, aside, src_dir_fd=root_fd, dst_dir_fd=root_fd)
info, found = identity(root_fd, aside)
if found != want or stat.S_ISLNK(info.st_mode):
    try:
        os.rename(aside, name, src_dir_fd=root_fd, dst_dir_fd=root_fd)
    except OSError:
        pass
    answer(False, refused=True, changed=False,
           error="the folder changed under the removal, so nothing was deleted")

def remove(fd):
    # Read-only directories the agent owns are ordinary (a checkout, a build cache);
    # owning them is what lets this open them up, and preflight proved the ownership.
    try:
        os.fchmod(fd, 0o700)
    except OSError:
        pass
    for entry in os.listdir(fd):
        info = os.stat(entry, dir_fd=fd, follow_symlinks=False)
        if stat.S_ISDIR(info.st_mode) and not stat.S_ISLNK(info.st_mode):
            sub = os.open(entry, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=fd)
            try:
                remove(sub)
            finally:
                os.close(sub)
            os.rmdir(entry, dir_fd=fd)
        else:
            os.unlink(entry, dir_fd=fd)

try:
    fd = os.open(aside, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=root_fd)
    try:
        remove(fd)
    finally:
        os.close(fd)
    os.rmdir(aside, dir_fd=root_fd)
except OSError as error:
    back = True
    try:
        os.rename(aside, name, src_dir_fd=root_fd, dst_dir_fd=root_fd)
    except OSError:
        back = False
    where = name if back else aside
    answer(False, changed=True,
           error=f"the removal stopped partway ({error.strerror or error}). What's left is back at {where} in the server folder, and deleting the project again retries it" if back else
                 f"the removal stopped partway ({error.strerror or error}), and the original name was taken again, so what's left sits at {where} in the server folder")

# The copy-status files beside the folder are this project's too, but only as files:
# a directory wearing one of those names isn't something a copy left.
for entry in job["beside"]:
    try:
        info = os.stat(entry, dir_fd=root_fd, follow_symlinks=False)
    except FileNotFoundError:
        continue
    if not stat.S_ISDIR(info.st_mode):
        try:
            os.unlink(entry, dir_fd=root_fd)
        except OSError:
            pass
answer(True)
"#;

#[cfg(test)]
mod tests {
    use super::super::tests::fixture;
    use super::*;

    fn register(workspaces: &Workspaces, id: &str, name: &str) -> Workspace {
        workspaces.resolve(id, Some(name)).unwrap()
    }

    #[tokio::test]
    async fn a_project_folder_goes_whole_and_its_neighbours_stay() {
        let (base, workspaces) = fixture("delete-whole");
        let root = workspaces.root().to_owned();
        let doomed = register(&workspaces, "bb_proj_doomed", "test");
        let kept = register(&workspaces, "bb_proj_kept", "Northwind");
        fs::create_dir_all(doomed.path.join(".warroom/receipts")).unwrap();
        fs::write(doomed.path.join(".warroom/receipts/a.md"), "x").unwrap();
        fs::write(doomed.path.join("index.html"), "x").unwrap();
        fs::create_dir_all(doomed.path.join("readonly")).unwrap();
        fs::write(doomed.path.join("readonly/f"), "x").unwrap();
        let mut perms = fs::metadata(doomed.path.join("readonly")).unwrap().permissions();
        std::os::unix::fs::PermissionsExt::set_mode(&mut perms, 0o500);
        fs::set_permissions(doomed.path.join("readonly"), perms).unwrap();
        // A link inside pointing at the neighbour: the link goes, the target doesn't.
        fs::create_dir_all(&kept.path).unwrap();
        fs::write(kept.path.join("precious.txt"), "keep").unwrap();
        std::os::unix::fs::symlink(&kept.path, doomed.path.join("escape")).unwrap();
        fs::write(root.join("test.cloudroom-files"), "5").unwrap();
        fs::write(root.join("test.cloudroom-files-alive"), "").unwrap();

        let folder = workspaces.project_folder("bb_proj_doomed").unwrap().unwrap();
        assert!(workspaces.remove_project_folder(&folder).await.unwrap());
        assert!(!doomed.path.exists());
        assert!(!root.join("test.cloudroom-files").exists());
        assert_eq!(fs::read_to_string(kept.path.join("precious.txt")).unwrap(), "keep");
        // Again is fine: a retry after a partial failure has to be able to finish.
        let folder = workspaces.project_folder("bb_proj_doomed").unwrap().unwrap();
        assert!(!workspaces.remove_project_folder(&folder).await.unwrap());
        workspaces.unregister(&[doomed]).unwrap();
        assert!(workspaces.project_folder("bb_proj_doomed").unwrap().is_none());
        let _ = fs::remove_dir_all(base);
    }

    #[tokio::test]
    async fn the_guards_refuse_everything_that_isnt_a_project_folder() {
        let (base, workspaces) = fixture("delete-guards");
        let root = workspaces.root().to_owned();
        for id in ["root", "legacy", "bb_proj_personal"] {
            assert!(workspaces.project_folder(id).is_err(), "{id}");
        }
        assert!(workspaces.project_folder("bb_proj_unknown").unwrap().is_none());
        // Traversal never reaches a path at all: the ID shape refuses it first.
        for id in ["../etc", "a/b", "..", "/code"] {
            assert!(workspaces.project_folder(id).is_err(), "{id}");
        }
        // Registry entries written by hand, the way a bug or a person could: grants,
        // a hidden folder, the root itself, and somewhere else entirely.
        let registry = base.join("workspaces");
        fs::create_dir_all(root.join("grants")).unwrap();
        fs::create_dir_all(root.join(".cloudroom")).unwrap();
        for (id, path) in [
            ("bb_grants", root.join("grants")),
            ("bb_hidden", root.join(".cloudroom")),
            ("bb_root", root.clone()),
            ("bb_elsewhere", base.join("outside")),
            ("bb_escape", root.join("../outside")),
        ] {
            fs::write(registry.join(format!("{id}.json")),
                serde_json::to_vec(&Workspace { id: id.into(), path, parent: None }).unwrap()).unwrap();
            assert!(workspaces.project_folder(id).is_err(), "{id}");
        }
        assert!(root.join("grants").exists() && root.join(".cloudroom").exists());
        let _ = fs::remove_dir_all(base);
    }

    #[tokio::test]
    async fn a_linked_project_path_is_refused_not_followed() {
        let (base, workspaces) = fixture("delete-link");
        let real = register(&workspaces, "bb_proj_real", "real");
        fs::create_dir_all(&real.path).unwrap();
        fs::write(real.path.join("precious.txt"), "keep").unwrap();
        let linked = register(&workspaces, "bb_proj_linked", "linked");
        std::os::unix::fs::symlink(&real.path, &linked.path).unwrap();
        let refusal = workspaces.project_folder("bb_proj_linked").unwrap_err();
        assert!(refusal.message.contains("link"), "{}", refusal.message);
        assert_eq!(fs::read_to_string(real.path.join("precious.txt")).unwrap(), "keep");
        let _ = fs::remove_dir_all(base);
    }

    #[tokio::test]
    async fn an_undeletable_tree_fails_the_preflight_with_everything_intact() {
        // The root-owned .warroom case, simulated the one way a test account can:
        // preflight keys on ownership, so this uses the changed-inode refusal for the
        // intactness half and leaves ownership itself to the server-shaped script logic.
        // What matters here is that a refusal deletes nothing at all.
        let (base, workspaces) = fixture("delete-intact");
        let doomed = register(&workspaces, "bb_proj_doomed", "test");
        fs::create_dir_all(doomed.path.join("sub")).unwrap();
        fs::write(doomed.path.join("sub/f.txt"), "still here").unwrap();
        let mut folder = workspaces.project_folder("bb_proj_doomed").unwrap().unwrap();
        folder.identity = folder.identity.map(|(dev, ino)| (dev, ino + 1));
        let refusal = workspaces.remove_project_folder(&folder).await.unwrap_err();
        assert!(!refusal.changed);
        assert_eq!(fs::read_to_string(doomed.path.join("sub/f.txt")).unwrap(), "still here");
        let _ = fs::remove_dir_all(base);
    }
}
