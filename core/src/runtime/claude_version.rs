//! Keep cloud Claude Code on the same version as the user's Mac (ADR 0133).
use super::claude;
use crate::config::Config;
use serde_json::{Value, json};
use std::{
    io,
    sync::{Arc, Mutex as StdMutex, OnceLock},
};
use tokio::sync::Mutex;

static INSTALL: OnceLock<Arc<Mutex<()>>> = OnceLock::new();
static LAST_ERROR: StdMutex<Option<String>> = StdMutex::new(None);
/// The last version-sync outcome `ensure` reached, so a catalogue refresh
/// (build 77) can report "current" vs "update waiting" without re-running the
/// sync. `None` until a Mac first reports its version this Core run.
static LAST_STATE: StdMutex<Option<Value>> = StdMutex::new(None);

fn record(state: Value) -> Value {
    *LAST_STATE.lock().unwrap() = Some(state.clone());
    state
}

/// The last version-sync state this Core reached, or `{"state":"unknown"}`
/// when no Mac has reported a version yet this run. States are `ensure`'s own:
/// `current`, `waiting` (an update is held for an idle window), `updating`,
/// and `failed`.
pub fn snapshot() -> Value {
    LAST_STATE
        .lock()
        .unwrap()
        .clone()
        .unwrap_or_else(|| json!({"state":"unknown"}))
}

pub fn valid(version: &str) -> bool {
    let parts: Vec<_> = version.split('.').collect();
    parts.len() == 3
        && parts.iter().all(|part| {
            !part.is_empty() && part.len() <= 6 && part.bytes().all(|b| b.is_ascii_digit())
        })
}

/// Numeric ordering for two `valid` versions: is `a` strictly newer than `b`?
/// (2026-12-21: a Mac still on 2.1.346 reported in after warroom reached
/// 2.1.354, and the sync dutifully downgraded the box, taking the 5.6 models
/// with it. Matching a Mac must never move the server backwards.)
fn newer(a: &str, b: &str) -> bool {
    let parse = |v: &str| {
        v.split('.')
            .map(|part| part.parse::<u64>().unwrap_or(0))
            .collect::<Vec<_>>()
    };
    parse(a) > parse(b)
}

async fn installed(config: &Config) -> io::Result<String> {
    let (_, out) = claude::run_output(config, &["--version"], 20).await?;
    String::from_utf8_lossy(&out)
        .split_whitespace()
        .next()
        .filter(|version| valid(version))
        .map(str::to_owned)
        .ok_or_else(|| io::Error::other("Claude did not report its version"))
}

/// Switch to `target` in the background. Switching while Claude runs can delete a live
/// binary, so a `busy` VM waits; idle sessions sleep after 30 minutes and free it.
pub async fn ensure(
    config: Config,
    target: String,
    busy: bool,
    on_updated: impl FnOnce() + Send + 'static,
) -> Value {
    let lock = INSTALL.get_or_init(Default::default).clone();
    let current = match installed(&config).await {
        Err(error) => {
            return record(
                json!({"state":"failed","target":target,"error":error.to_string()}),
            );
        }
        Ok(version) if version == target => {
            *LAST_ERROR.lock().unwrap() = None;
            return record(json!({"state":"current","installed":version,"target":target}));
        }
        Ok(version) if newer(&version, &target) => {
            // A Mac on an older Claude must not drag the server down with it:
            // two Macs on different versions would otherwise flap the box
            // between them, and a downgrade silently un-offers new models.
            *LAST_ERROR.lock().unwrap() = None;
            return record(json!({"state":"current","installed":version,"target":target,"note":"a Mac reported an older Claude; the newer install stays"}));
        }
        Ok(version) => version,
    };
    let Ok(guard) = lock.try_lock_owned() else {
        return record(json!({"state":"updating","installed":current,"target":target}));
    };
    if busy {
        return record(json!({"state":"waiting","installed":current,"target":target,"error":LAST_ERROR.lock().unwrap().clone()}));
    }
    let version = target.clone();
    let before = current.clone();
    tokio::spawn(async move {
        let current = before;
        let _guard = guard;
        // Only upgrades reach here (an older target returns above), but
        // --force keeps the installer from refusing a same-version repair.
        let result = claude::run_output(&config, &["install", &version, "--force"], 300).await;
        on_updated();
        let error = match result {
            Ok((Some(0), _)) => match installed(&config).await {
                Ok(now) if now == version => None,
                Ok(now) => Some(format!(
                    "Claude install finished but reports {now}, not {version}"
                )),
                Err(error) => Some(error.to_string()),
            },
            Ok((code, _)) => Some(format!("claude install {version} failed (exit {code:?})")),
            Err(error) => Some(format!("claude install {version} failed: {error}")),
        };
        *LAST_ERROR.lock().unwrap() = error.clone();
        record(match &error {
            None => json!({"state":"current","installed":version,"target":version}),
            Some(error) => json!({"state":"failed","installed":current,"target":version,"error":error}),
        });
    });
    record(json!({"state":"updating","installed":current,"target":target}))
}

#[cfg(test)]
mod tests {
    use super::newer;

    #[test]
    fn an_older_report_never_counts_as_an_upgrade() {
        // The 2026-12-21 flap: 2.1.346 reported in after 2.1.354 was installed.
        assert!(newer("2.1.354", "2.1.346"));
        assert!(!newer("2.1.346", "2.1.354"));
        assert!(!newer("2.1.354", "2.1.354"));
        assert!(newer("2.2.0", "2.1.999"));
        assert!(newer("3.0.0", "2.9.9"));
    }
}
