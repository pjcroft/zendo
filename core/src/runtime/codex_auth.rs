//! Codex has two logins side by side (build 85): the API key in the Codex home, and a ChatGPT subscription in a
//! `chatgpt` folder inside it. Codex keeps one `auth.json` per `CODEX_HOME`, so two folders is what keeps a
//! sign-in from ever overwriting the key. Everything else in the subscription home links back to the main home, so
//! threads, settings, skills and Codex's databases are the same under either login.
use crate::{
    config::{Config, HarnessConfig},
    workspace::storage::Guard,
};
use serde::{Deserialize, Serialize};
use std::{
    io,
    path::{Path, PathBuf},
    process::Stdio,
    time::Duration,
};
use tokio::process::Command;

const CHOICE: &str = "codex-auth-method";
const SUBSCRIPTION_DIR: &str = "chatgpt";
const SHARED_HOME: &str = "ZENDO_CODEX_SHARED_HOME";

/// Shell run as the agent account before a Codex that uses the subscription home. Does nothing otherwise.
/// `config.toml` is always relinked: the main home's is the one that counts.
pub(super) const PREPARE: &str = r#"if [ -n "${ZENDO_CODEX_SHARED_HOME-}" ]; then
  m=$ZENDO_CODEX_SHARED_HOME
  mkdir -p "$CODEX_HOME" "$m/sessions" "$m/archived_sessions" "$m/skills"
  for src in "$m"/* "$m"/.[!.]*; do
    [ -e "$src" ] || continue
    n=${src##*/}
    case $n in auth.json*|chatgpt|*.sqlite*|*.lock) continue ;; esac
    d=$CODEX_HOME/$n
    if [ "$n" = config.toml ]; then ln -sfn "$src" "$d" || [ -L "$d" ]; continue; fi
    [ -L "$d" ] && continue
    if [ -d "$d" ]; then rmdir "$d" 2>/dev/null || continue; fi
    [ -e "$d" ] || ln -s "$src" "$d" || [ -L "$d" ]
  done
fi"#;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Method {
    Subscription,
    ApiKey,
}
impl Method {
    pub fn name(self) -> &'static str {
        match self {
            Method::Subscription => "subscription",
            Method::ApiKey => "api_key",
        }
    }
}

/// The saved choice. None until the user picks one or a subscription sign-in is first seen: Codex then runs on the
/// main home, exactly as before.
pub(crate) fn selected(config: &Config) -> Option<Method> {
    match std::fs::read_to_string(config.state_dir.join(CHOICE)).ok()?.trim() {
        "subscription" => Some(Method::Subscription),
        "api_key" => Some(Method::ApiKey),
        _ => None,
    }
}

pub(crate) fn select(config: &Config, method: Method) -> io::Result<()> {
    let temporary = config.state_dir.join(format!("{CHOICE}.tmp"));
    std::fs::write(&temporary, method.name())?;
    std::fs::rename(temporary, config.state_dir.join(CHOICE))
}

pub(crate) fn subscription_home(profile: &HarnessConfig) -> PathBuf {
    profile.home.join(SUBSCRIPTION_DIR)
}

pub(crate) fn home(profile: &HarnessConfig, method: Option<Method>) -> PathBuf {
    match method {
        Some(Method::Subscription) => subscription_home(profile),
        _ => profile.home.clone(),
    }
}

/// Points a Codex process at the chosen login.
pub(super) fn apply(command: &mut Command, profile: &HarnessConfig, method: Option<Method>) {
    command.env("CODEX_HOME", home(profile, method));
    if method == Some(Method::Subscription) {
        command
            .env(SHARED_HOME, &profile.home)
            .env("CODEX_SQLITE_HOME", &profile.home)
            // A key saved in the user's Cloud environment must not stand in for the subscription.
            .env_remove("CODEX_API_KEY");
    } else {
        command.env_remove(SHARED_HOME);
    }
}

/// What a Codex home's login is. Read as the agent account; only this word ever leaves the file.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Saved {
    None,
    ApiKey,
    ChatGpt,
}

const INSPECT: &str = r#"import json, sys
try:
    with open(sys.argv[1], 'rb') as file:
        value = json.load(file)
except FileNotFoundError:
    print('none')
    raise SystemExit
mode = value.get('auth_mode')
signed_in = bool((value.get('tokens') or {}).get('access_token'))
# A ChatGPT sign-in can carry a key Codex derived from it; the mode says which login the file is.
if mode == 'chatgpt' and signed_in:
    print('chatgpt')
elif value.get('OPENAI_API_KEY'):
    print('api_key')
elif mode is None and signed_in:
    print('chatgpt')
else:
    print('none')
"#;

pub(crate) async fn saved(storage: &Guard, home: &Path) -> io::Result<Saved> {
    let mut command = Command::new("python3");
    command
        .env_clear()
        .env("PATH", "/usr/local/bin:/usr/bin:/bin")
        .current_dir("/")
        .args(["-I", "-c", INSPECT])
        .arg(home.join("auth.json"))
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        // A parse error would quote the file.
        .stderr(Stdio::null())
        .kill_on_drop(true);
    let (child, _workload) = storage.spawn_operator(&mut command)?;
    let output = tokio::time::timeout(Duration::from_secs(10), child.wait_with_output()).await??;
    match output.stdout.trim_ascii() {
        b"none" => Ok(Saved::None),
        b"api_key" => Ok(Saved::ApiKey),
        b"chatgpt" => Ok(Saved::ChatGpt),
        _ => Err(io::Error::other("unreadable Codex login file")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    /// Both ways Core starts Codex for a session: plain, and behind the command guard.
    #[tokio::test]
    async fn every_codex_start_uses_the_chosen_login() {
        let root = std::env::temp_dir().join(format!("cloudroom-codex-start-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let home = root.join("home/.codex");
        std::fs::create_dir_all(&home).unwrap();
        std::fs::create_dir_all(root.join("state")).unwrap();
        std::fs::write(home.join("config.toml"), "").unwrap();
        std::fs::write(root.join("state/environment"), "CODEX_API_KEY=sk-saved\n").unwrap();
        let binary = root.join("codex");
        std::fs::write(&binary, "#!/bin/sh\necho \"$CODEX_HOME|${CODEX_SQLITE_HOME-}|${CODEX_API_KEY-}|$1\"\n").unwrap();
        std::fs::set_permissions(&binary, std::fs::Permissions::from_mode(0o755)).unwrap();
        let profile = HarnessConfig { binary, home: home.clone(), model: "test".into(), provider: None };
        let config = Config {
            listen: "127.0.0.1:0".parse().unwrap(),
            token: "x".repeat(32),
            state_dir: root.join("state"),
            repository: root.clone(),
            api_url: None,
            store: "test".into(),
            instance: None,
            account_home: root.join("home"),
            default_harness: crate::runtime::Kind::Codex,
            harnesses: Default::default(),
            storage: None,
            rpc_timeout: Duration::from_secs(10),
            diagnostic_upload: Duration::from_secs(60),
            previous_exit_wait: Duration::from_secs(3),
            boundary: None,
        };
        for (method, expected) in [
            (None, format!("{}||sk-saved|app-server", home.display())),
            (Some(Method::ApiKey), format!("{}||sk-saved|app-server", home.display())),
            (Some(Method::Subscription), format!("{0}/chatgpt|{0}||app-server", home.display())),
        ] {
            if let Some(method) = method {
                select(&config, method).unwrap();
            }
            for mut command in [
                crate::runtime::codex::command(&config, &profile),
                crate::runtime::command_guard::codex_command(&config, &profile),
            ] {
                let output = command.output().await.unwrap();
                assert_eq!(String::from_utf8_lossy(&output.stdout).trim(), expected, "{method:?}");
            }
        }
        std::fs::remove_dir_all(root).unwrap();
    }
}
