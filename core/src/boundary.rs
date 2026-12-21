//! A per-thread edit boundary: which folders a server thread's agent may write to, enforced by
//! the kernel with Landlock rather than by asking each harness nicely.
//!
//! The reason this lives in the Core and not in the harnesses is that there is no single tool
//! path to guard. Claude, Codex and Pi give us a shell hook, the ACP harnesses mostly don't, and
//! none of those hooks see a file-write tool, a Python script, or a compiler. The one place
//! every server harness passes through is the `pre_exec` that drops it to the agent account, so
//! the ruleset goes on there and covers the whole process tree whatever tool does the writing.
//!
//! Writes only. Reads stay broad on purpose: an Northwind thread reading someone else's share to answer a
//! question is useful, and it's writing there that was never intended. What Landlock doesn't
//! cover, plainly: chmod and timestamps (the kernel has no access bit for them), the network
//! (an agent can still ssh somewhere else, which is what the command guard watches), processes
//! the Core starts outside a session such as the shared OpenClaw gateway and the computer-use
//! browser, and the user's own terminal, which is theirs.
//!
//! Probed on the server before any of this was written (kernel 7.0, Landlock ABI 8, as the agent uid):
//! writes, unlinks, truncates, renames and symlinks outside the ruleset came back EACCES on the
//! local disk, on the NAS CIFS grants including partner-work, and on fileserver's SSHFS grant, while a
//! granted folder on each of those mounts wrote normally and its sibling stayed denied.

use serde_json::{Value, json};
use std::path::{Component, Path, PathBuf};

/// What a thread may write to. `Project` is the default for a new thread, `Custom` adds folders
/// the user picked, and `Full` is what every thread had before boundaries existed — existing
/// threads keep it until the user touches the pill, because quietly narrowing a thread that's
/// mid-job on a share would look like the share breaking.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Boundary {
    pub mode: Mode,
    pub folders: Vec<PathBuf>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mode {
    Project,
    Custom,
    Full,
}

impl Mode {
    pub fn name(self) -> &'static str {
        match self {
            Mode::Project => "project",
            Mode::Custom => "custom",
            Mode::Full => "full",
        }
    }
}

impl Boundary {
    pub fn project() -> Self {
        Self { mode: Mode::Project, folders: Vec::new() }
    }
    pub fn full() -> Self {
        Self { mode: Mode::Full, folders: Vec::new() }
    }
    pub fn bounded(&self) -> bool {
        self.mode != Mode::Full
    }
    pub fn to_json(&self) -> Value {
        json!({"mode": self.mode.name(),
            "folders": self.folders.iter().map(|f| f.to_string_lossy()).collect::<Vec<_>>()})
    }
    /// Reads a stored boundary. Anything unreadable is None, and the caller decides what an
    /// absent boundary means for that session rather than this guessing.
    pub fn from_json(value: &Value) -> Option<Self> {
        let mode = match value["mode"].as_str()? {
            "project" => Mode::Project,
            "custom" => Mode::Custom,
            "full" => Mode::Full,
            _ => return None,
        };
        let folders = value["folders"]
            .as_array()
            .map(|list| {
                list.iter()
                    .filter_map(|f| f.as_str().map(PathBuf::from))
                    .filter(|f| f.is_absolute())
                    .collect()
            })
            .unwrap_or_default();
        Some(Self { mode, folders })
    }
    /// Whether a boundary arriving over the authenticated metadata path is one the Core will
    /// store. Folders are absolute and at least two components deep, so `/` and `/code` can't
    /// smuggle full access in under a custom label — Full exists, and it says what it is. The
    /// grants root and a whole device under it are refused for the same reason: one grant is
    /// the unit the pill offers, and `/code/grants` as a "custom folder" would hand a thread
    /// someone else's share along with everything else while the pill said Project +1.
    pub fn valid(value: &Value) -> bool {
        let Some(boundary) = Self::from_json(value) else { return false };
        let listed = value["folders"].as_array().map_or(0, Vec::len);
        boundary.folders.len() == listed
            && listed <= 32
            && boundary.folders.iter().all(|folder| Self::folder_ok(folder))
    }

    fn folder_ok(folder: &Path) -> bool {
        let parts: Vec<_> = folder.components().collect();
        parts.len() >= 3
            && parts.iter().all(|part| matches!(part, Component::RootDir | Component::Normal(_)))
            && !folder.to_string_lossy().chars().any(char::is_control)
            && !(folder.starts_with("/code/grants") && parts.len() <= 4)
    }

    /// The boundary as the Core will store it, with every folder resolved to the real directory
    /// behind the name the user picked. Textual validation alone let a symlink pass as one
    /// folder while `prepare` granted whatever it pointed at — `/etc`, someone else's share, the grants
    /// root — and the pill went on showing the symlink. Canonicalising here, validating the
    /// result again and storing that is what makes the pill and the ruleset name the same
    /// folder. A folder that isn't there is refused with its name rather than stored on trust:
    /// a name that doesn't resolve now can't be checked at all, and adding it again once the
    /// NAS is back costs one click.
    pub fn canonical(value: &Value) -> Result<Self, String> {
        if !Self::valid(value) {
            return Err("A boundary needs a mode of project, custom or full, and absolute folders at least two levels deep".to_owned());
        }
        let mut boundary = Self::from_json(value).expect("validated boundary");
        if boundary.mode != Mode::Custom {
            // Project means the project and Full says what it is; folders riding along under
            // either label would grant more than the label claims.
            boundary.folders.clear();
            return Ok(boundary);
        }
        let mut folders: Vec<PathBuf> = Vec::new();
        for folder in &boundary.folders {
            let real = folder.canonicalize().map_err(|_| {
                format!(
                    "{} isn't there to add — if it's on a NAS grant, the grant may not be mounted. Nothing was changed.",
                    folder.display()
                )
            })?;
            if !real.is_dir() {
                return Err(format!("{} isn't a folder. Nothing was changed.", folder.display()));
            }
            if !Self::folder_ok(&real) {
                return Err(format!(
                    "{} leads to {}, which is too broad to add as one folder. Pick a folder inside it, or choose Full access and say what it is. Nothing was changed.",
                    folder.display(),
                    real.display()
                ));
            }
            if !folders.contains(&real) {
                folders.push(real);
            }
        }
        boundary.folders = folders;
        Ok(boundary)
    }
}

/// Whether anything actually enforces a boundary for one harness on this Core, and if not, why
/// in words the pill and the agent can both be told. One decision, made by the session layer
/// that knows the harness and the storage policy, because the report and the prompt note used
/// to decide separately — the pill said "nothing enforces this" while the agent was told the
/// kernel did.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Enforcement {
    Kernel,
    None(String),
}

impl Enforcement {
    pub fn enforced(&self) -> bool {
        matches!(self, Self::Kernel)
    }
    pub fn reason(&self) -> Option<String> {
        match self {
            Self::Kernel => None,
            Self::None(why) => Some(why.clone()),
        }
    }
}

/// One launch's boundary, with the session's own scratch folder. The scratch sits under the
/// agent's home, which is writable anyway, because the Core can't create folders as the agent
/// (it holds CAP_DAC_READ_SEARCH, not CAP_CHOWN) — the child makes it after dropping identity.
#[derive(Clone, Debug)]
pub struct Plan {
    pub boundary: Boundary,
    pub scratch: PathBuf,
}

impl Plan {
    pub fn new(boundary: Boundary, account_home: &Path, session: &str) -> Self {
        let safe: String = session
            .chars()
            .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '-' })
            .collect();
        Self {
            boundary,
            scratch: account_home.join(".cloudroom-scratch").join(safe),
        }
    }

    /// The folders this launch may write under, before any of them is checked for existence.
    /// The cache and the home are in because toolchains put their state there and a thread that
    /// can't run npm isn't bounded, it's broken. `/proc` is in for the OOM score the shell hook
    /// sets; ordinary permissions still decide whose entries the agent can touch. The harness's
    /// own home is named separately because Codex's and Pi's come from the environment and can
    /// sit outside the account home, where the harness couldn't write its own session.
    pub fn write_folders(&self, workspace: &Path, home: &Path, cache: &Path, harness_home: Option<&Path>, uid: u32) -> Vec<PathBuf> {
        let mut folders = vec![
            workspace.to_path_buf(),
            home.to_path_buf(),
            cache.to_path_buf(),
            PathBuf::from("/dev/pts"),
            PathBuf::from("/dev/shm"),
            PathBuf::from("/proc"),
            PathBuf::from(format!("/run/user/{uid}")),
        ];
        if let Some(harness_home) = harness_home {
            folders.push(harness_home.to_path_buf());
        }
        folders.extend(self.boundary.folders.iter().cloned());
        folders
    }

    /// Granted folders that aren't there right now, usually a NAS that hasn't mounted. The
    /// launch skips them rather than bricking the thread, so both the pill and the agent get
    /// told which ones — a boundary that silently covers less than it says is the same kind of
    /// lie as one that covers more.
    pub fn missing_folders(&self) -> Vec<PathBuf> {
        self.boundary
            .folders
            .iter()
            .filter(|folder| folder.canonicalize().is_err())
            .cloned()
            .collect()
    }

    /// What the command guard needs to know to judge a delete by where it lands.
    pub fn guard_context(&self, workspace: &Path, home: &Path) -> Value {
        json!({
            "cwd": workspace,
            "workspace": workspace,
            "home": home,
            "scratch": self.scratch,
            "boundary": self.boundary.to_json(),
            "grants": ["/code/grants"],
            // Grant folders holding someone else's data, comma-separated
            // (e.g. "partner-work,partner"). Unset means none, and the
            // guard then treats every grant the same.
            "protectedShares": std::env::var("ZENDO_PROTECTED_SHARES")
                .map(|value| value.split(',').map(|name| name.trim().to_owned()).filter(|name| !name.is_empty()).collect::<Vec<_>>())
                .unwrap_or_default(),
        })
    }

    /// Told to the agent at the start, because an agent that learns about the boundary from an
    /// EACCES halfway through a job spends the rest of the turn trying other spellings of the
    /// same path. The note follows the same enforcement decision the pill shows: where nothing
    /// enforces the boundary — a shared gateway, sudo, a kernel without Landlock — it says so
    /// and asks the agent to keep the limit itself, instead of claiming a kernel ruleset and a
    /// `$TMPDIR` that this launch never set.
    pub fn prompt_note(&self, workspace: &Path, enforcement: &Enforcement) -> Option<String> {
        if !self.boundary.bounded() {
            return None;
        }
        let missing = self.missing_folders();
        let present: Vec<&PathBuf> = self
            .boundary
            .folders
            .iter()
            .filter(|folder| !missing.contains(folder))
            .collect();
        let mut allowed = vec![format!("the project folder ({})", workspace.display())];
        allowed.extend(present.iter().map(|f| f.display().to_string()));
        allowed.push(match enforcement {
            Enforcement::Kernel => {
                format!("your scratch folder ({}, also $TMPDIR)", self.scratch.display())
            }
            Enforcement::None(_) => {
                format!("your scratch folder ({})", self.scratch.display())
            }
        });
        allowed.push("your home and caches".to_owned());
        let skipped = if missing.is_empty() {
            String::new()
        } else {
            format!(
                " {} isn't there right now (usually a NAS grant that hasn't mounted), so it isn't part of this launch even if it comes back mid-thread — tell the user rather than retrying it.",
                missing
                    .iter()
                    .map(|f| f.display().to_string())
                    .collect::<Vec<_>>()
                    .join(", ")
            )
        };
        let ask = "If the work genuinely needs another folder, stop and ask the user to add it with the boundary pill in the composer; don't look for a way around it.";
        Some(match enforcement {
            Enforcement::Kernel => format!(
                "[Zendo] This thread has an edit boundary, enforced by the kernel. You can read anywhere, but you can only write to {}. \
                 NAS grants under /code/grants are read-only to you unless one is named above, and a hardcoded /tmp path will be refused — use $TMPDIR.{skipped} {ask}",
                allowed.join(", ")
            ),
            Enforcement::None(why) => format!(
                "[Zendo] This thread has an edit boundary set, but nothing enforces it for your harness here: {why} \
                 Keep the limit yourself. You can read anywhere, but only write to {}. \
                 Treat NAS grants under /code/grants as read-only unless one is named above, create the scratch folder if it isn't there, and don't count on $TMPDIR pointing at it in this setup.{skipped} {ask}",
                allowed.join(", ")
            ),
        })
    }
}

/// The Landlock ABI this kernel speaks, or why it speaks none. Asked once: the answer doesn't
/// change while the Core runs, and the boundary endpoint wants it for every thread it describes.
pub fn landlock_abi() -> Result<i32, String> {
    static ABI: std::sync::OnceLock<Result<i32, String>> = std::sync::OnceLock::new();
    ABI.get_or_init(probe_abi).clone()
}

#[cfg(target_os = "linux")]
fn probe_abi() -> Result<i32, String> {
    unsafe extern "C" {
        fn syscall(number: i64, ...) -> i64;
    }
    // landlock_create_ruleset(NULL, 0, LANDLOCK_CREATE_RULESET_VERSION)
    let abi = unsafe { syscall(444, std::ptr::null::<u8>(), 0usize, 1u32) };
    if abi > 0 {
        Ok(abi as i32)
    } else {
        Err(format!(
            "this kernel has no Landlock ({})",
            std::io::Error::last_os_error()
        ))
    }
}

#[cfg(not(target_os = "linux"))]
fn probe_abi() -> Result<i32, String> {
    Err("Landlock is Linux-only".to_owned())
}

/// A ruleset ready to apply in `pre_exec`, built in the parent because opening paths and
/// allocating aren't things to do between fork and exec.
#[cfg(target_os = "linux")]
pub struct Prepared {
    ruleset: std::os::fd::OwnedFd,
    /// The scratch folder and its parent, made by the child once it's the agent.
    pub mkdirs: Vec<std::ffi::CString>,
    /// Folders the user granted that weren't there to grant — an unmounted NAS, usually. The
    /// launch goes ahead without them rather than bricking the thread until the NAS returns.
    pub skipped: Vec<PathBuf>,
}

#[cfg(target_os = "linux")]
impl Prepared {
    /// Applies the ruleset to this process. Called in `pre_exec`, after the identity drop and
    /// after no_new_privs, which Landlock requires of an unprivileged caller.
    pub fn restrict(&self) -> std::io::Result<()> {
        use std::os::fd::AsRawFd;
        unsafe extern "C" {
            fn syscall(number: i64, ...) -> i64;
            fn mkdir(path: *const std::ffi::c_char, mode: u32) -> i32;
        }
        for path in &self.mkdirs {
            unsafe { mkdir(path.as_ptr(), 0o700) };
        }
        // landlock_restrict_self(ruleset_fd, 0)
        if unsafe { syscall(446, self.ruleset.as_raw_fd(), 0u32) } != 0 {
            return Err(std::io::Error::last_os_error());
        }
        Ok(())
    }
}

/// Device files a harness needs to write to, named one by one. The whole of /dev would include
/// disks, which is rather the opposite of the point. /dev/ptmx is the one that isn't obvious:
/// without it no pseudo-terminal opens, and the probe caught exactly that.
const DEVICES: &[&str] = &[
    "/dev/null", "/dev/zero", "/dev/full", "/dev/random", "/dev/urandom", "/dev/tty", "/dev/ptmx",
];

#[cfg(target_os = "linux")]
pub fn prepare(plan: &Plan, workspace: &Path, home: &Path, cache: &Path, harness_home: Option<&Path>, uid: u32) -> std::io::Result<Prepared> {
    use std::os::fd::{AsRawFd, FromRawFd};
    unsafe extern "C" {
        fn syscall(number: i64, ...) -> i64;
    }
    // Every write-shaped access the ABI knows. Reads and execution aren't handled at all, which
    // is what leaves them broad.
    const WRITE_FILE: u64 = 1 << 1;
    const REMOVE_DIR: u64 = 1 << 4;
    const REMOVE_FILE: u64 = 1 << 5;
    const MAKE_CHAR: u64 = 1 << 6;
    const MAKE_DIR: u64 = 1 << 7;
    const MAKE_REG: u64 = 1 << 8;
    const MAKE_SOCK: u64 = 1 << 9;
    const MAKE_FIFO: u64 = 1 << 10;
    const MAKE_BLOCK: u64 = 1 << 11;
    const MAKE_SYM: u64 = 1 << 12;
    const REFER: u64 = 1 << 13; // ABI 2: rename/link across folders
    const TRUNCATE: u64 = 1 << 14; // ABI 3
    const IOCTL_DEV: u64 = 1 << 15; // ABI 5

    let abi = landlock_abi().map_err(std::io::Error::other)?;
    let mut handled = WRITE_FILE | REMOVE_DIR | REMOVE_FILE | MAKE_CHAR | MAKE_DIR | MAKE_REG
        | MAKE_SOCK | MAKE_FIFO | MAKE_BLOCK | MAKE_SYM;
    if abi >= 2 {
        handled |= REFER;
    }
    if abi >= 3 {
        handled |= TRUNCATE;
    }
    if abi >= 5 {
        handled |= IOCTL_DEV;
    }
    // struct landlock_ruleset_attr { __u64 handled_access_fs; ... } — the kernel takes the size
    // it's given, so the first field alone is a valid ruleset on every ABI.
    let ruleset = unsafe { syscall(444, &handled as *const u64, 8usize, 0u32) };
    if ruleset < 0 {
        return Err(std::io::Error::last_os_error());
    }
    let ruleset = unsafe { std::os::fd::OwnedFd::from_raw_fd(ruleset as i32) };

    #[repr(C)]
    struct PathBeneath {
        allowed_access: u64,
        parent_fd: i32,
    }
    let add = |path: &Path, access: u64| -> std::io::Result<()> {
        // stat first: an autofs grant (fileserver's SSHFS) mounts on lookup, and O_PATH alone
        // wouldn't necessarily trigger it.
        let canonical = path.canonicalize()?;
        let file = std::fs::File::open(&canonical).or_else(|_| {
            use std::os::unix::fs::OpenOptionsExt;
            std::fs::OpenOptions::new()
                .read(true)
                .custom_flags(libc_o_path())
                .open(&canonical)
        })?;
        let rule = PathBeneath { allowed_access: access & handled, parent_fd: file.as_raw_fd() };
        // landlock_add_rule(ruleset, LANDLOCK_RULE_PATH_BENEATH, &rule, 0)
        if unsafe { syscall(445, ruleset.as_raw_fd(), 1i32, &rule as *const PathBeneath, 0u32) } != 0 {
            return Err(std::io::Error::last_os_error());
        }
        Ok(())
    };

    let mut skipped = Vec::new();
    for folder in plan.write_folders(workspace, home, cache, harness_home, uid) {
        if let Err(error) = add(&folder, handled) {
            // The workspace missing is a broken launch, not a folder to shrug off: bounding a
            // thread to everywhere except its project would be worse than saying so.
            if folder == workspace {
                return Err(std::io::Error::other(format!(
                    "the project folder {} couldn't be put inside this thread's boundary ({error})",
                    workspace.display()
                )));
            }
            skipped.push(folder);
        }
    }
    for device in DEVICES {
        // A device file takes the file-shaped rights only; the kernel refuses directory rights
        // on a file.
        let _ = add(Path::new(device), WRITE_FILE | TRUNCATE | IOCTL_DEV);
    }
    let mkdirs = [plan.scratch.parent().map(Path::to_path_buf), Some(plan.scratch.clone())]
        .into_iter()
        .flatten()
        .filter_map(|p| std::ffi::CString::new(p.to_string_lossy().into_owned()).ok())
        .collect();
    Ok(Prepared { ruleset, mkdirs, skipped })
}

#[cfg(target_os = "linux")]
fn libc_o_path() -> i32 {
    0o10000000 // O_PATH
}

#[cfg(not(target_os = "linux"))]
pub struct Prepared {
    pub skipped: Vec<PathBuf>,
}

#[cfg(not(target_os = "linux"))]
pub fn prepare(_: &Plan, _: &Path, _: &Path, _: &Path, _: Option<&Path>, _: u32) -> std::io::Result<Prepared> {
    Err(std::io::Error::other("Landlock is Linux-only"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_boundary_round_trips_and_refuses_disguised_full_access() {
        let custom = Boundary {
            mode: Mode::Custom,
            folders: vec![PathBuf::from("/code/grants/nas/work/Acme")],
        };
        assert_eq!(Boundary::from_json(&custom.to_json()), Some(custom));
        assert!(Boundary::valid(&json!({"mode":"custom","folders":["/code/grants/nas/work"]})));
        assert!(Boundary::valid(&json!({"mode":"project","folders":[]})));
        assert!(Boundary::valid(&json!({"mode":"full","folders":[]})));
        for bad in [
            json!({"mode":"custom","folders":["/"]}),
            json!({"mode":"custom","folders":["/code"]}),
            json!({"mode":"custom","folders":["/code/grants"]}),
            json!({"mode":"custom","folders":["/code/grants/nas"]}),
            json!({"mode":"custom","folders":["relative/path"]}),
            json!({"mode":"custom","folders":["/code/grants/../home"]}),
            json!({"mode":"everything","folders":[]}),
            json!({"mode":"custom","folders":[42]}),
        ] {
            assert!(!Boundary::valid(&bad), "{bad}");
        }
    }

    #[test]
    fn the_note_names_what_the_agent_may_write_and_says_nothing_for_full() {
        let home = Path::new("/code/home");
        let plan = Plan::new(Boundary::project(), home, "cr_abc");
        let note = plan
            .prompt_note(Path::new("/code/projects/northwind"), &Enforcement::Kernel)
            .unwrap();
        assert!(note.contains("/code/projects/northwind"));
        assert!(note.contains(".cloudroom-scratch/cr_abc"));
        assert!(note.contains("read-only"));
        assert!(note.contains("enforced by the kernel"));
        assert!(note.contains("$TMPDIR"));
        let full = Plan::new(Boundary::full(), home, "cr_abc");
        assert!(full
            .prompt_note(Path::new("/code/projects/northwind"), &Enforcement::Kernel)
            .is_none());
    }

    /// The audit's sixth must-fix: the note used to claim kernel enforcement and a `$TMPDIR`
    /// for every bounded launch, including the ones the pill correctly called unenforced.
    #[test]
    fn an_unenforced_boundary_tells_the_agent_plainly_and_names_skipped_folders() {
        let home = Path::new("/code/home");
        let boundary = Boundary {
            mode: Mode::Custom,
            folders: vec![PathBuf::from("/code/grants/nas/work/not-mounted-xyz")],
        };
        let plan = Plan::new(boundary, home, "cr_abc");
        for why in [
            "OpenClaw runs its tools in a shared gateway.",
            "Agents here have sudo and the sandbox is the boundary.",
            "Nothing enforces the boundary here: this kernel has no Landlock.",
        ] {
            let note = plan
                .prompt_note(
                    Path::new("/code/projects/northwind"),
                    &Enforcement::None(why.to_owned()),
                )
                .unwrap();
            assert!(note.contains("nothing enforces it"), "{note}");
            assert!(note.contains(why), "{note}");
            assert!(note.contains("Keep the limit yourself"), "{note}");
            assert!(!note.contains("enforced by the kernel"), "{note}");
            assert!(!note.contains("also $TMPDIR"), "{note}");
            assert!(!note.contains("will be refused"), "{note}");
            // The unmounted grant is named as skipped, not listed as somewhere it may write.
            assert!(note.contains("not-mounted-xyz isn't there"), "{note}");
        }
        let kernel = plan
            .prompt_note(Path::new("/code/projects/northwind"), &Enforcement::Kernel)
            .unwrap();
        assert!(kernel.contains("not-mounted-xyz isn't there"), "{kernel}");
        assert_eq!(plan.missing_folders().len(), 1);
    }

    /// The audit's fourth must-fix: a symlink passed textual validation as one folder and
    /// `prepare` granted its target. What gets stored now is the real folder, and a link to
    /// somewhere too broad is refused by name.
    #[cfg(unix)]
    #[test]
    fn a_symlink_is_stored_as_the_folder_it_leads_to_or_refused() {
        let base = std::env::temp_dir().join(format!("zendo-canonical-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let real = base.join("share").join("Partner");
        std::fs::create_dir_all(&real).unwrap();
        std::fs::create_dir_all(base.join("project")).unwrap();
        let real = real.canonicalize().unwrap();
        let link = base.join("project").join("innocent-name");
        std::os::unix::fs::symlink(&real, &link).unwrap();
        let stored = Boundary::canonical(
            &json!({"mode":"custom","folders":[link.to_string_lossy(), real.to_string_lossy()]}),
        )
        .unwrap();
        assert_eq!(stored.folders, vec![real.clone()], "the pill must show the real folder, once");

        for (name, target) in [("root", "/"), ("etc", "/etc")] {
            let broad = base.join("project").join(name);
            std::os::unix::fs::symlink(target, &broad).unwrap();
            let refused = Boundary::canonical(
                &json!({"mode":"custom","folders":[broad.to_string_lossy()]}),
            )
            .unwrap_err();
            assert!(refused.contains("too broad"), "{name}: {refused}");
            assert!(refused.contains(target), "{name}: {refused}");
        }
        let gone = base.join("project").join("not-mounted");
        let refused =
            Boundary::canonical(&json!({"mode":"custom","folders":[gone.to_string_lossy()]}))
                .unwrap_err();
        assert!(refused.contains("isn't there"), "{refused}");
        // A file isn't a folder, and folders don't ride along under Project or Full.
        std::fs::write(base.join("project").join("a-file"), "x").unwrap();
        assert!(Boundary::canonical(
            &json!({"mode":"custom","folders":[base.join("project/a-file").to_string_lossy()]})
        )
        .unwrap_err()
        .contains("isn't a folder"));
        for mode in ["project", "full"] {
            let stored =
                Boundary::canonical(&json!({"mode":mode,"folders":[real.to_string_lossy()]}))
                    .unwrap();
            assert!(stored.folders.is_empty(), "{mode}");
        }
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn the_ruleset_includes_a_harness_home_outside_the_account_home() {
        let plan = Plan::new(Boundary::project(), Path::new("/code/home"), "cr_abc");
        let folders = plan.write_folders(
            Path::new("/code/projects/northwind"),
            Path::new("/code/home"),
            Path::new("/code/cache"),
            Some(Path::new("/srv/codex-home")),
            1001,
        );
        assert!(folders.contains(&PathBuf::from("/srv/codex-home")));
    }

    /// The real thing, in scratch: a child under the ruleset writes inside its boundary and is
    /// refused outside it, while reads stay open. Skipped where the kernel has no Landlock,
    /// which the test says out loud rather than passing quietly.
    #[cfg(target_os = "linux")]
    #[test]
    fn landlock_denies_writes_outside_and_allows_them_inside() {
        use std::os::unix::process::CommandExt;
        if let Err(why) = landlock_abi() {
            eprintln!("skipping Landlock write test: {why}");
            return;
        }
        let base = std::env::temp_dir().join(format!("zendo-boundary-{}", std::process::id()));
        let (inside, outside, home) = (base.join("project"), base.join("elsewhere"), base.join("home"));
        for dir in [&inside, &outside, &home] {
            std::fs::create_dir_all(dir).unwrap();
        }
        std::fs::write(outside.join("keep.txt"), "keep\n").unwrap();
        let plan = Plan::new(Boundary::project(), &home, "cr_test");
        let prepared = prepare(&plan, &inside, &home, &home, None, 1001).unwrap();
        let script = format!(
            r#"
import os, sys
def attempt(label, fn):
    try: fn(); print(label, "OK")
    except OSError as e: print(label, "ERR", e.errno)
attempt("write-inside", lambda: open({inside:?} + "/a.txt", "w").write("x"))
attempt("write-scratch", lambda: open(os.environ["TMPDIR"] + "/a.txt", "w").write("x"))
attempt("write-outside", lambda: open({outside:?} + "/b.txt", "w").write("x"))
attempt("unlink-outside", lambda: os.unlink({outside:?} + "/keep.txt"))
attempt("truncate-outside", lambda: os.truncate({outside:?} + "/keep.txt", 0))
attempt("read-outside", lambda: open({outside:?} + "/keep.txt").read())
attempt("dev-null", lambda: open("/dev/null", "w").write("x"))
            "#,
            inside = inside.to_string_lossy(),
            outside = outside.to_string_lossy(),
        );
        let mut command = std::process::Command::new("python3");
        command.args(["-c", &script]).env("TMPDIR", &plan.scratch);
        unsafe {
            command.pre_exec(move || {
                unsafe extern "C" {
                    fn prctl(option: i32, ...) -> i32;
                }
                if prctl(38, 1_u64, 0_u64, 0_u64, 0_u64) != 0 {
                    return Err(std::io::Error::last_os_error());
                }
                prepared.restrict()
            });
        }
        let output = command.output().unwrap();
        let text = String::from_utf8_lossy(&output.stdout);
        for expected in [
            "write-inside OK", "write-scratch OK", "write-outside ERR", "unlink-outside ERR",
            "truncate-outside ERR", "read-outside OK", "dev-null OK",
        ] {
            assert!(text.contains(expected), "missing {expected:?} in:\n{text}\nstatus {} stderr {}", output.status, String::from_utf8_lossy(&output.stderr));
        }
        assert_eq!(std::fs::read_to_string(outside.join("keep.txt")).unwrap(), "keep\n");
        let _ = std::fs::remove_dir_all(&base);
    }
    /// Build 70's real boundary proof. The chat comes from the registry,
    /// not a hand-made path, and the same child checks run again after
    /// the workspace becomes a project: its own folder writes, a sibling
    /// project and a grant don't, reads stay open. Warroom can run this
    /// unchanged; it only needs Linux Landlock and scratch.
    #[cfg(target_os = "linux")]
    #[test]
    fn landlock_bounds_a_chat_then_its_new_project() {
        use std::os::unix::process::CommandExt;
        if let Err(why) = landlock_abi() {
            eprintln!("skipping Landlock chat test: {why}");
            return;
        }
        let (base, workspaces) = crate::workspace::tests::fixture("chat-boundary");
        let root = workspaces.root().to_path_buf();
        let chat = workspaces.chat("cr_boundary_chat").unwrap();
        let project = workspaces.resolve("bb_proj_shop", Some("Shop")).unwrap();
        let sibling = workspaces.resolve("bb_proj_other", Some("Other")).unwrap();
        let grant = root.join("grants/nas");
        let home = base.join("home");
        for dir in [&chat.path, &project.path, &sibling.path, &grant, &home] {
            std::fs::create_dir_all(dir).unwrap();
        }
        std::fs::write(sibling.path.join("keep.txt"), "keep\n").unwrap();
        std::fs::write(grant.join("keep.txt"), "keep\n").unwrap();

        let check = |label: &str, inside: &Path, forbidden: &[&Path]| {
            let plan = Plan::new(Boundary::project(), &home, label);
            let prepared = prepare(&plan, inside, &home, &home, None, 1001).unwrap();
            let mut script = String::from("import os\ndef attempt(label, fn):\n    try: fn(); print(label, 'OK')\n    except OSError as e: print(label, 'ERR', e.errno)\n");
            script.push_str(&format!("attempt('inside', lambda: open({:?} + '/made.txt', 'w').write('x'))\n", inside.to_string_lossy()));
            for (i, path) in forbidden.iter().enumerate() {
                script.push_str(&format!("attempt('write-{i}', lambda: open({:?} + '/bad.txt', 'w').write('x'))\n", path.to_string_lossy()));
                script.push_str(&format!("attempt('read-{i}', lambda: open({:?} + '/keep.txt').read())\n", path.to_string_lossy()));
            }
            let mut command = std::process::Command::new("python3");
            command.args(["-c", &script]).env("TMPDIR", &plan.scratch);
            unsafe {
                command.pre_exec(move || {
                    unsafe extern "C" { fn prctl(option: i32, ...) -> i32; }
                    if prctl(38, 1_u64, 0_u64, 0_u64, 0_u64) != 0 {
                        return Err(std::io::Error::last_os_error());
                    }
                    prepared.restrict()
                });
            }
            let output = command.output().unwrap();
            let text = String::from_utf8_lossy(&output.stdout).into_owned();
            assert!(text.contains("inside OK"), "{label}:\n{text}\n{}", String::from_utf8_lossy(&output.stderr));
            for i in 0..forbidden.len() {
                assert!(text.contains(&format!("write-{i} ERR")), "{label} write {i}:\n{text}");
                assert!(text.contains(&format!("read-{i} OK")), "{label} read {i}:\n{text}");
            }
        };
        check("cr_boundary_chat", &chat.path, &[&sibling.path, &grant]);
        check("cr_boundary_project", &project.path, &[&sibling.path, &grant]);
        assert!(chat.path.join("made.txt").exists() && project.path.join("made.txt").exists());
        assert!(!sibling.path.join("bad.txt").exists() && !grant.join("bad.txt").exists());
        let _ = std::fs::remove_dir_all(base);
    }

}
