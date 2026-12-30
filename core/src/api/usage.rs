//! War Room provider usage, proxied on the server so its receipts credential
//! never enters the app, plugin settings, renderer storage, or a URL.

use crate::session::Manager;
use axum::{
    Json,
    body::{Body, to_bytes},
    extract::State,
    http::{HeaderMap, StatusCode, header::{CONTENT_LENGTH, CONTENT_TYPE}},
    response::{IntoResponse, Response},
};
use serde_json::{Value, json};
use std::{
    env, fs,
    sync::{Arc, LazyLock},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

const DEFAULT_RECEIPTS_URL: &str = "http://127.0.0.1:9861/usage-quotas";
const DEFAULT_TOKEN_FILE: &str = "/etc/warroom/receipts-token";
const MAX_USAGE_BODY: u64 = 4 * 1024 * 1024;

static HTTP: LazyLock<reqwest::Client> = LazyLock::new(|| {
    reqwest::Client::builder()
        // A redirect must never forward the receipts credential to another origin.
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(15))
        .build()
        .expect("the receipts HTTP client configuration is valid")
});

fn failure(status: StatusCode, code: &str, message: &str) -> Response {
    (status, Json(json!({ "code": code, "error": message }))).into_response()
}

fn token_path() -> std::path::PathBuf {
    env::var_os("WARROOM_RECEIPTS_TOKEN_FILE")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|| std::path::PathBuf::from(DEFAULT_TOKEN_FILE))
}

fn token() -> Result<String, Response> {
    let token = fs::read_to_string(token_path()).map_err(|_| {
        failure(
            StatusCode::SERVICE_UNAVAILABLE,
            "usage_quotas_unavailable",
            "The usage service credential is unavailable.",
        )
    })?;
    let token = token.trim().to_owned();
    if token.is_empty() {
        return Err(failure(
            StatusCode::SERVICE_UNAVAILABLE,
            "usage_quotas_unavailable",
            "The usage service credential is unavailable.",
        ));
    }
    Ok(token)
}

async fn request(token: String) -> Result<reqwest::Response, Response> {
    let url = env::var("WARROOM_RECEIPTS_URL").unwrap_or_else(|_| DEFAULT_RECEIPTS_URL.to_owned());
    HTTP.get(url).bearer_auth(token).send().await.map_err(|_| {
        failure(
            StatusCode::BAD_GATEWAY,
            "usage_quotas_unavailable",
            "The usage service could not be reached.",
        )
    })
}

/// What the Codex entry should say for the login in use (build 85). The usage service only knows the key side.
pub(crate) enum Codex {
    /// Keep the service's API spend, if it has any, and say the key is in use. A key has no quota windows.
    ApiKey,
    /// The subscription's windows as Codex reports them now.
    Subscription(Vec<Value>),
    SignedOut,
    Unavailable,
}

impl Codex {
    /// From an `account/rateLimits/read` result. A window without a percentage is left out, never filled in.
    pub(crate) fn subscription(result: &Value) -> Self {
        let limits = &result["rateLimits"];
        if !limits.is_object() {
            return Codex::Unavailable;
        }
        let windows = ["primary", "secondary"].iter().filter_map(|slot| {
            let window = &limits[*slot];
            let used = window["usedPercent"].as_f64()?;
            let (id, label) = match window["windowDurationMins"].as_u64() {
                Some(300) => ("five-hour".to_owned(), "5 hour".to_owned()),
                Some(10080) => ("weekly".to_owned(), "Weekly".to_owned()),
                Some(minutes) if minutes % 1440 == 0 => (format!("codex-{slot}"), format!("{} day", minutes / 1440)),
                Some(minutes) if minutes % 60 == 0 => (format!("codex-{slot}"), format!("{} hour", minutes / 60)),
                _ => (format!("codex-{slot}"), "Limit".to_owned()),
            };
            Some(json!({ "id": id, "label": label, "used_percent": used,
                "resets_at": window["resetsAt"].as_u64().map(rfc3339) }))
        });
        Codex::Subscription(windows.collect())
    }
}

/// Unix seconds as `2026-12-30T16:00:00Z`.
fn rfc3339(seconds: u64) -> String {
    let (days, time) = (seconds / 86_400, seconds % 86_400);
    // Days since 1970-01-01 to a calendar date (Howard Hinnant's civil_from_days).
    let z = days + 719_468;
    let (era, doe) = (z / 146_097, z % 146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let (day, month) = (doy - (153 * mp + 2) / 5 + 1, if mp < 10 { mp + 3 } else { mp - 9 });
    let year = yoe + era * 400 + u64::from(month <= 2);
    format!("{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}Z", time / 3600, time / 60 % 60, time % 60)
}

/// Puts the login in use into the service's payload. None leaves a body that is not that payload as it was.
fn overlay(body: &[u8], codex: Codex) -> Option<Vec<u8>> {
    let mut payload: Value = serde_json::from_slice(body).ok()?;
    let providers = payload.get_mut("providers")?.as_array_mut()?;
    let previous = providers.iter().position(|entry| entry["id"] == "codex").map(|at| providers.remove(at));
    let subscription = !matches!(codex, Codex::ApiKey);
    let mut entry = json!({ "id": "codex", "label": "Codex", "auth_method": "subscription", "windows": [] });
    match codex {
        Codex::ApiKey => {
            entry["auth_method"] = json!("api_key");
            let spend = previous.as_ref().and_then(|entry| entry["credits_detail"].as_str());
            entry["credits_detail"] = json!(match spend {
                Some(spend) => format!("API-key mode · {spend}"),
                None => "API-key mode · no quota windows".to_owned(),
            });
        }
        Codex::Subscription(windows) => entry["windows"] = json!(windows),
        Codex::SignedOut => entry["status"] = json!("signed_out"),
        Codex::Unavailable => {
            entry["status"] = json!("error");
            entry["message"] = json!("Could not read the Codex subscription limits.");
        }
    }
    // These figures are read now; the rest of the payload may be a saved copy.
    if subscription {
        let now = SystemTime::now().duration_since(UNIX_EPOCH).ok()?.as_secs();
        entry["observed_at"] = json!(rfc3339(now));
    }
    providers.push(entry);
    // The service's notes about its API spend do not belong to the subscription.
    if subscription && let Some(errors) = payload.get_mut("errors").and_then(Value::as_array_mut) {
        errors.retain(|error| !error.as_str().is_some_and(|text| text.starts_with("Codex:")));
    }
    serde_json::to_vec(&payload).ok()
}

/// `GET /v1/warroom/usage-quotas`: the usage service's payload, with Codex shown for the login in use.
pub async fn usage_quotas(State(manager): State<Arc<Manager>>) -> Response {
    let response = proxy().await;
    if !response.status().is_success() {
        return response;
    }
    let (mut parts, body) = response.into_parts();
    let Ok(body) = to_bytes(body, MAX_USAGE_BODY as usize).await else {
        return failure(StatusCode::BAD_GATEWAY, "usage_quotas_invalid_response", "The usage service returned an invalid response.");
    };
    let shown = match manager.codex_usage().await {
        Some(codex) => overlay(&body, codex),
        None => None,
    };
    if shown.is_some() {
        parts.headers.remove(CONTENT_LENGTH);
    }
    Response::from_parts(parts, shown.map(Body::from).unwrap_or_else(|| Body::from(body)))
}

/// The proxy itself. The router's ordinary Core authentication
/// protects this route. The token file is read for every upstream attempt, so
/// rotation needs only a receipts-service restart, never a Core restart.
async fn proxy() -> Response {
    let mut response = match token() {
        Ok(value) => match request(value).await {
            Ok(response) => response,
            Err(response) => return response,
        },
        Err(response) => return response,
    };
    if response.status() == StatusCode::UNAUTHORIZED {
        // Build 84 acceptance: re-read after a 401 and retry exactly once.
        // No comparison with the old token: an atomic rotation can race the read.
        response = match token() {
            Ok(value) => match request(value).await {
                Ok(response) => response,
                Err(response) => return response,
            },
            Err(response) => return response,
        };
    }
    if response.status() == StatusCode::UNAUTHORIZED {
        return failure(
            StatusCode::BAD_GATEWAY,
            "usage_quotas_unavailable",
            "The usage service rejected its credential after one retry.",
        );
    }
    if response
        .content_length()
        .is_some_and(|size| size > MAX_USAGE_BODY)
    {
        return failure(
            StatusCode::BAD_GATEWAY,
            "usage_quotas_invalid_response",
            "The usage service response was too large.",
        );
    }
    let status = response.status();
    let headers = response.headers().clone();
    let body = match response.bytes().await {
        Ok(body) if body.len() as u64 <= MAX_USAGE_BODY => body,
        Ok(_) => {
            return failure(
                StatusCode::BAD_GATEWAY,
                "usage_quotas_invalid_response",
                "The usage service response was too large.",
            );
        }
        Err(_) => {
            return failure(
                StatusCode::BAD_GATEWAY,
                "usage_quotas_unavailable",
                "The usage service response was interrupted.",
            );
        }
    };
    let mut output = HeaderMap::new();
    if let Some(content_type) = headers.get(CONTENT_TYPE) {
        output.insert(CONTENT_TYPE, content_type.clone());
    }
    Response::builder()
        .status(status)
        .body(Body::from(body))
        .map(|mut response| {
            *response.headers_mut() = output;
            response
        })
        .unwrap_or_else(|_| {
            failure(
                StatusCode::BAD_GATEWAY,
                "usage_quotas_invalid_response",
                "The usage service returned an invalid response.",
            )
        })
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::{
        io::{BufRead, BufReader, Write},
        net::TcpListener,
        sync::{Mutex, MutexGuard},
    };

    static ENVIRONMENT: Mutex<()> = Mutex::new(());

    pub(crate) struct Environment {
        _guard: MutexGuard<'static, ()>,
        url: Option<std::ffi::OsString>,
        file: Option<std::ffi::OsString>,
    }

    impl Environment {
        pub(crate) fn set(url: &str, file: &std::path::Path) -> Self {
            let guard = ENVIRONMENT.lock().unwrap();
            let saved = Self {
                _guard: guard,
                url: env::var_os("WARROOM_RECEIPTS_URL"),
                file: env::var_os("WARROOM_RECEIPTS_TOKEN_FILE"),
            };
            // This test serializes both variables and restores them before releasing the lock.
            unsafe {
                env::set_var("WARROOM_RECEIPTS_URL", url);
                env::set_var("WARROOM_RECEIPTS_TOKEN_FILE", file);
            }
            saved
        }
    }

    impl Drop for Environment {
        fn drop(&mut self) {
            unsafe {
                match &self.url {
                    Some(value) => env::set_var("WARROOM_RECEIPTS_URL", value),
                    None => env::remove_var("WARROOM_RECEIPTS_URL"),
                }
                match &self.file {
                    Some(value) => env::set_var("WARROOM_RECEIPTS_TOKEN_FILE", value),
                    None => env::remove_var("WARROOM_RECEIPTS_TOKEN_FILE"),
                }
            }
        }
    }

    #[test]
    fn unset_override_uses_the_receipts_service_token_path() {
        let _environment = Environment::set(
            "http://127.0.0.1:1/usage-quotas",
            std::path::Path::new("/unused-test-token"),
        );
        unsafe { env::remove_var("WARROOM_RECEIPTS_TOKEN_FILE") };
        assert_eq!(token_path(), std::path::PathBuf::from(DEFAULT_TOKEN_FILE));
        assert_eq!(DEFAULT_TOKEN_FILE, "/etc/warroom/receipts-token");
    }

    #[tokio::test]
    async fn rotation_rereads_the_file_and_retries_once() {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let directory =
            env::temp_dir().join(format!("cloudroom-usage-{}-{unique}", std::process::id()));
        fs::create_dir(&directory).unwrap();
        let token_file = directory.join("token");
        fs::write(&token_file, "test-token-before-rotation\n").unwrap();

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let rotating_token_file = token_file.clone();
        let server = std::thread::spawn(move || {
            for attempt in 0..2 {
                let (mut stream, _) = listener.accept().unwrap();
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut authorization = None;
                loop {
                    let mut line = String::new();
                    reader.read_line(&mut line).unwrap();
                    if line == "\r\n" || line.is_empty() {
                        break;
                    }
                    if line.to_ascii_lowercase().starts_with("authorization:") {
                        authorization = line
                            .split_once(':')
                            .map(|(_, value)| value.trim().to_owned());
                    }
                }
                if attempt == 0 {
                    assert_eq!(
                        authorization.as_deref(),
                        Some("Bearer test-token-before-rotation")
                    );
                    fs::write(&rotating_token_file, "test-token-after-rotation\n").unwrap();
                    stream.write_all(b"HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").unwrap();
                } else {
                    assert_eq!(
                        authorization.as_deref(),
                        Some("Bearer test-token-after-rotation")
                    );
                    let body =
                        br#"{"generated_at":"2026-12-29T23:00:00Z","providers":[],"errors":[]}"#;
                    write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len()).unwrap();
                    stream.write_all(body).unwrap();
                }
            }
        });

        let _environment = Environment::set(&format!("http://{address}/usage-quotas"), &token_file);
        // Only the test file and test stand-in rotate. Production is untouched.
        let response = proxy().await;
        server.join().unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let body = to_bytes(response.into_body(), MAX_USAGE_BODY as usize)
            .await
            .unwrap();
        let value: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(value["generated_at"], "2026-12-29T23:00:00Z");
        fs::remove_dir_all(directory).unwrap();
    }

    const PAYLOAD: &str = r#"{"generated_at":"2026-12-30T00:00:00Z","providers":[{"id":"claude-code","label":"Claude Pro","windows":[]},{"id":"codex","label":"Codex","windows":[],"credits_detail":"$1.00 today · $2.00 this month"}],"errors":["Codex: stale","Claude: kept"]}"#;

    fn shown(body: &str, codex: Codex) -> Value {
        serde_json::from_slice(&overlay(body.as_bytes(), codex).unwrap()).unwrap()
    }

    #[test]
    fn the_subscription_shows_its_five_hour_and_weekly_windows_only() {
        let payload = shown(PAYLOAD, Codex::subscription(&json!({"rateLimits": {
            "primary": {"usedPercent": 12, "windowDurationMins": 300, "resetsAt": 1798700000},
            "secondary": {"usedPercent": 34, "windowDurationMins": 10080, "resetsAt": null},
        }})));
        let codex = &payload["providers"][1];
        assert_eq!(codex["auth_method"], "subscription");
        assert_eq!(codex["windows"], json!([
            {"id": "five-hour", "label": "5 hour", "used_percent": 12.0, "resets_at": "2026-12-31T06:53:20Z"},
            {"id": "weekly", "label": "Weekly", "used_percent": 34.0, "resets_at": null},
        ]));
        assert!(codex.get("credits_detail").is_none(), "API spend is not the subscription's");
        assert!(codex["observed_at"].is_string());
        assert_eq!(payload["errors"], json!(["Claude: kept"]));
        assert_eq!(payload["providers"][0]["id"], "claude-code");
    }

    #[test]
    fn a_key_has_no_windows_and_sign_out_has_no_numbers() {
        let key = shown(PAYLOAD, Codex::ApiKey);
        assert_eq!(key["providers"][1]["windows"], json!([]));
        assert_eq!(key["providers"][1]["credits_detail"], "API-key mode · $1.00 today · $2.00 this month");
        assert_eq!(key["errors"], json!(["Codex: stale", "Claude: kept"]));
        let bare = shown(r#"{"providers":[]}"#, Codex::ApiKey);
        assert_eq!(bare["providers"][0]["credits_detail"], "API-key mode · no quota windows");
        for (codex, status) in [(Codex::SignedOut, "signed_out"), (Codex::subscription(&json!({})), "error")] {
            let payload = shown(PAYLOAD, codex);
            assert_eq!(payload["providers"][1]["status"], status);
            assert_eq!(payload["providers"][1]["windows"], json!([]));
            assert!(payload["providers"][1].get("credits_detail").is_none());
        }
        assert!(overlay(b"not json", Codex::ApiKey).is_none());
    }
}
