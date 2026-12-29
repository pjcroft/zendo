//! War Room provider usage, proxied on the server so its receipts credential
//! never enters the app, plugin settings, renderer storage, or a URL.

use axum::{
    Json,
    body::Body,
    http::{HeaderMap, StatusCode, header::CONTENT_TYPE},
    response::{IntoResponse, Response},
};
use serde_json::json;
use std::{env, fs, sync::LazyLock, time::Duration};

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

/// `GET /v1/warroom/usage-quotas`. The router's ordinary Core authentication
/// protects this route. The token file is read for every upstream attempt, so
/// rotation needs only a receipts-service restart, never a Core restart.
pub async fn usage_quotas() -> Response {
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
mod tests {
    use super::*;
    use axum::body::to_bytes;
    use std::{
        io::{BufRead, BufReader, Write},
        net::TcpListener,
        sync::{Mutex, MutexGuard},
        time::{SystemTime, UNIX_EPOCH},
    };

    static ENVIRONMENT: Mutex<()> = Mutex::new(());

    struct Environment {
        _guard: MutexGuard<'static, ()>,
        url: Option<std::ffi::OsString>,
        file: Option<std::ffi::OsString>,
    }

    impl Environment {
        fn set(url: &str, file: &std::path::Path) -> Self {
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
        let response = usage_quotas().await;
        server.join().unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let body = to_bytes(response.into_body(), MAX_USAGE_BODY as usize)
            .await
            .unwrap();
        let value: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(value["generated_at"], "2026-12-29T23:00:00Z");
        fs::remove_dir_all(directory).unwrap();
    }
}
