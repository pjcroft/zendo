//! Build 85: the ChatGPT subscription beside the API key, against a fake Codex that signs in from
//! `$CODEX_HOME/auth.json` the way the real app-server does.
use super::*;
use crate::{
    config::{Config, HarnessConfig},
    runtime::codex_auth::{self, Method},
};
use std::{collections::BTreeMap, path::PathBuf, time::Duration};

const FAKE: &str = r#"#!/usr/bin/env python3
import json, os, pathlib, sys
home = pathlib.Path(os.environ['CODEX_HOME'])
def auth():
    try: return json.loads((home / 'auth.json').read_text())
    except FileNotFoundError: return {}
for line in sys.stdin:
    m = json.loads(line)
    if 'id' not in m: continue
    method, result, saved = m['method'], {}, auth()
    if method == 'account/read':
        if saved.get('OPENAI_API_KEY') == 'sk-refused':
            print(json.dumps({'id': m['id'], 'error': {'code': -1, 'message': '401 Unauthorized'}}), flush=True)
            continue
        account = None
        if saved.get('OPENAI_API_KEY'): account = {'type': 'apiKey'}
        elif saved.get('tokens'): account = {'type': 'chatgpt', 'email': 'fixture@example.invalid', 'planType': 'plus'}
        result = {'account': account, 'requiresOpenaiAuth': True}
    elif method == 'account/rateLimits/read':
        if not saved.get('tokens'):
            print(json.dumps({'id': m['id'], 'error': {'code': -32600, 'message': 'codex account authentication required to read rate limits'}}), flush=True)
            continue
        if saved['tokens']['access_token'] == 'dead':
            print(json.dumps({'id': m['id'], 'error': {'code': -32603, 'message': 'Your access token could not be refreshed. Please log out and sign in again.'}}), flush=True)
            continue
        result = {'rateLimits': {'primary': {'usedPercent': 0}, 'secondary': None, 'credits': {}}}
    elif method == 'account/login/start':
        result = {'loginId': 'l', 'verificationUrl': 'https://auth.openai.com/codex/device', 'userCode': 'TEST-1234'}
    print(json.dumps({'id': m['id'], 'result': result}), flush=True)
    if method == 'account/login/start':
        (home / 'auth.json').write_text(json.dumps({'auth_mode': 'chatgpt', 'tokens': {'access_token': 'new'}}))
        print(json.dumps({'method': 'account/login/completed', 'params': {'loginId': 'l', 'success': True}}), flush=True)
"#;

const KEY: &str = r#"{"auth_mode":"apikey","OPENAI_API_KEY":"sk-fixture-only"}"#;

fn chatgpt(token: &str) -> String {
    format!(r#"{{"auth_mode":"chatgpt","OPENAI_API_KEY":null,"tokens":{{"access_token":"{token}"}}}}"#)
}

struct Fixture {
    root: PathBuf,
    home: PathBuf,
    config: Config,
}
impl Fixture {
    /// A Codex home holding the API key, as warroom's does.
    fn new(name: &str) -> Self {
        use std::os::unix::fs::PermissionsExt;
        let root = std::env::temp_dir().join(format!("cloudroom-codex-auth-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let home = root.join("home/.codex");
        std::fs::create_dir_all(&home).unwrap();
        std::fs::create_dir_all(root.join("state")).unwrap();
        std::fs::write(home.join("auth.json"), KEY).unwrap();
        std::fs::write(home.join("config.toml"), "# main\n").unwrap();
        let binary = root.join("codex");
        std::fs::write(&binary, FAKE).unwrap();
        std::fs::set_permissions(&binary, std::fs::Permissions::from_mode(0o755)).unwrap();
        let mut harnesses = BTreeMap::new();
        harnesses.insert(
            runtime::Kind::Codex,
            HarnessConfig { binary, home: home.clone(), model: "test".into(), provider: None },
        );
        let config = Config {
            listen: "127.0.0.1:0".parse().unwrap(),
            token: "x".repeat(32),
            state_dir: root.join("state"),
            repository: root.clone(),
            api_url: None,
            store: "test".into(),
            instance: None,
            account_home: root.join("home"),
            default_harness: runtime::Kind::Codex,
            harnesses,
            storage: None,
            rpc_timeout: Duration::from_secs(10),
            diagnostic_upload: Duration::from_secs(60),
            previous_exit_wait: Duration::from_secs(3),
            boundary: None,
        };
        Self { root, home, config }
    }
    fn subscription(&self) -> PathBuf {
        self.home.join("chatgpt")
    }
    fn sign_in(&self, token: &str) {
        std::fs::create_dir_all(self.subscription()).unwrap();
        std::fs::write(self.subscription().join("auth.json"), chatgpt(token)).unwrap();
    }
    fn key_untouched(&self) {
        assert_eq!(std::fs::read_to_string(self.home.join("auth.json")).unwrap(), KEY);
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.root);
    }
}

#[tokio::test]
async fn without_a_subscription_sign_in_codex_runs_on_the_key_as_before() {
    let fixture = Fixture::new("key");
    let manager = Manager::open(fixture.config.clone()).unwrap();
    let status = manager.codex_auth_status().await;
    assert_eq!(status.state, "connected");
    assert_eq!(status.auth_method, Some("api_key"));
    assert_eq!(status.email, None);
    assert_eq!(codex_auth::selected(&fixture.config), None);
    assert!(!fixture.subscription().exists());
    fixture.key_untouched();
}

#[tokio::test]
async fn a_sign_in_becomes_the_default_and_the_switch_goes_both_ways() {
    let fixture = Fixture::new("switch");
    let manager = Manager::open(fixture.config.clone()).unwrap();
    assert_eq!(manager.codex_auth_status().await.auth_method, Some("api_key"));
    fixture.sign_in("live");
    // The cached key answer gives way as soon as the sign-in is seen.
    let status = manager.codex_auth_status().await;
    assert_eq!((status.state, status.auth_method), ("connected", Some("subscription")));
    assert_eq!(status.email.as_deref(), Some("fixture@example.invalid"));
    assert_eq!(codex_auth::selected(&fixture.config), Some(Method::Subscription));
    // The subscription home shares everything but the login.
    let sub = fixture.subscription();
    for shared in ["config.toml", "sessions", "archived_sessions", "skills"] {
        assert!(std::fs::symlink_metadata(sub.join(shared)).unwrap().is_symlink(), "{shared}");
    }
    assert!(!std::fs::symlink_metadata(sub.join("auth.json")).unwrap().is_symlink());
    assert!(!sub.join("chatgpt").exists());

    let status = manager.set_codex_auth_method(Method::ApiKey).await.unwrap();
    assert_eq!((status.state, status.auth_method, status.email), ("connected", Some("api_key"), None));
    // The sign-in is still there, but the choice stays the user's.
    assert_eq!(manager.codex_auth_status().await.auth_method, Some("api_key"));
    let status = manager.set_codex_auth_method(Method::Subscription).await.unwrap();
    assert_eq!((status.state, status.auth_method), ("connected", Some("subscription")));
    fixture.key_untouched();
}

#[tokio::test]
async fn a_selected_subscription_that_is_absent_or_expired_asks_for_sign_in() {
    let fixture = Fixture::new("absent");
    let manager = Manager::open(fixture.config.clone()).unwrap();
    let status = manager.set_codex_auth_method(Method::Subscription).await.unwrap();
    assert_eq!((status.state, status.auth_method), ("missing", Some("subscription")));
    // A login copied from a Mac never fills the subscription.
    let copied = serde_json::json!({"tokens":{"id_token":"a","access_token":"b","refresh_token":"c","account_id":"d"}});
    assert_eq!(manager.import_codex_login(copied).await.unwrap().state, "missing");
    assert!(!fixture.subscription().join("auth.json").exists());
    fixture.sign_in("dead");
    let status = manager.set_codex_auth_method(Method::Subscription).await.unwrap();
    assert_eq!(status.state, "missing");
    assert_eq!(status.message, Some(runtime::auth::LOGIN_REJECTED));
    fixture.key_untouched();
}

#[tokio::test]
async fn an_app_sign_in_writes_beside_the_key_never_over_it() {
    let fixture = Fixture::new("app");
    let manager = Manager::open(fixture.config.clone()).unwrap();
    manager.set_codex_auth_method(Method::Subscription).await.unwrap();
    assert_eq!(manager.codex_login("request".into()).await.unwrap().state, "waiting");
    let mut status = manager.codex_auth_status().await;
    for _ in 0..50 {
        if status.state != "waiting" {
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
        status = manager.codex_auth_status().await;
    }
    assert_eq!((status.state, status.auth_method), ("connected", Some("subscription")));
    assert!(fixture.subscription().join("auth.json").exists());
    fixture.key_untouched();
}

/// A key Codex refuses shows "sign in"; that sign-in must not replace the key file.
#[tokio::test]
async fn a_sign_in_after_a_refused_key_still_keeps_the_key() {
    let fixture = Fixture::new("rejected");
    let refused = KEY.replace("sk-fixture-only", "sk-refused");
    std::fs::write(fixture.home.join("auth.json"), &refused).unwrap();
    let manager = Manager::open(fixture.config.clone()).unwrap();
    assert_eq!(manager.codex_auth_status().await.state, "missing");
    assert_eq!(manager.codex_login("request".into()).await.unwrap().state, "waiting");
    for _ in 0..50 {
        if manager.codex_auth_status().await.state != "waiting" {
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    assert_eq!(codex_auth::selected(&fixture.config), Some(Method::Subscription));
    assert_eq!(std::fs::read_to_string(fixture.home.join("auth.json")).unwrap(), refused);
}

/// The one file that would be a quiet fall back: a key where the subscription should be.
#[tokio::test]
async fn a_key_in_the_subscription_home_is_not_the_subscription() {
    let fixture = Fixture::new("key-in-sub");
    std::fs::create_dir_all(fixture.subscription()).unwrap();
    std::fs::write(fixture.subscription().join("auth.json"), KEY).unwrap();
    let manager = Manager::open(fixture.config.clone()).unwrap();
    // Never adopted on its own,
    assert_eq!(manager.codex_auth_status().await.auth_method, Some("api_key"));
    assert_eq!(codex_auth::selected(&fixture.config), None);
    // and once selected it asks for a sign-in rather than running on that key.
    let status = manager.set_codex_auth_method(Method::Subscription).await.unwrap();
    assert_eq!((status.state, status.auth_method), ("missing", Some("subscription")));
    fixture.key_untouched();
    assert_eq!(std::fs::read_to_string(fixture.home.join("config.toml")).unwrap(), "# main\n");
}

/// A ChatGPT sign-in may carry a key Codex derived from it; it still counts as the sign-in.
#[tokio::test]
async fn a_sign_in_that_carries_a_derived_key_is_still_adopted() {
    let fixture = Fixture::new("derived");
    std::fs::create_dir_all(fixture.subscription()).unwrap();
    std::fs::write(
        fixture.subscription().join("auth.json"),
        r#"{"auth_mode":"chatgpt","OPENAI_API_KEY":"sk-derived","tokens":{"access_token":"live"}}"#,
    )
    .unwrap();
    let manager = Manager::open(fixture.config.clone()).unwrap();
    manager.adopt_codex_subscription().await;
    assert_eq!(codex_auth::selected(&fixture.config), Some(Method::Subscription));
    fixture.key_untouched();
}

#[test]
fn each_choice_points_codex_at_its_own_home() {
    let fixture = Fixture::new("env");
    let profile = &fixture.config.harnesses[&runtime::Kind::Codex];
    for method in [None, Some(Method::ApiKey)] {
        assert_eq!(codex_auth::home(profile, method), fixture.home);
    }
    assert_eq!(codex_auth::home(profile, Some(Method::Subscription)), fixture.subscription());
}

#[tokio::test]
async fn usage_follows_the_login_in_use() {
    use crate::api::usage::Codex;
    let fixture = Fixture::new("usage");
    let manager = Manager::open(fixture.config.clone()).unwrap();
    assert!(matches!(manager.codex_usage().await, Some(Codex::ApiKey)));
    fixture.sign_in("live");
    let Some(Codex::Subscription(windows)) = manager.codex_usage().await else { panic!("expected the subscription's windows") };
    assert_eq!(windows.len(), 1);
    codex_auth::select(&fixture.config, Method::ApiKey).unwrap();
    assert!(matches!(manager.codex_usage().await, Some(Codex::ApiKey)));
    codex_auth::select(&fixture.config, Method::Subscription).unwrap();
    std::fs::remove_file(fixture.subscription().join("auth.json")).unwrap();
    assert!(matches!(manager.codex_usage().await, Some(Codex::SignedOut)));
    fixture.key_untouched();
}

#[tokio::test]
async fn the_usage_route_answers_for_the_login_in_use() {
    use crate::api::usage::{tests::Environment, usage_quotas};
    use axum::{body::to_bytes, extract::State};
    use std::io::{BufRead, BufReader, Write};
    let fixture = Fixture::new("usage-route");
    let manager = Manager::open(fixture.config.clone()).unwrap();
    let token = fixture.root.join("receipts-token");
    std::fs::write(&token, "fixture-token").unwrap();
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    let server = std::thread::spawn(move || {
        for _ in 0..2 {
            let (mut stream, _) = listener.accept().unwrap();
            let mut reader = BufReader::new(stream.try_clone().unwrap());
            let mut line = String::new();
            while reader.read_line(&mut line).unwrap() > 2 {
                line.clear();
            }
            let body = r#"{"providers":[{"id":"codex","label":"Codex","windows":[],"credits_detail":"$1.00 today"}]}"#;
            write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).unwrap();
        }
    });
    let _environment = Environment::set(&format!("http://{address}/usage-quotas"), &token);
    let mut entries = Vec::new();
    for sign_in in [false, true] {
        if sign_in {
            fixture.sign_in("live");
        }
        let response = usage_quotas(State(manager.clone())).await;
        let body = to_bytes(response.into_body(), 1 << 20).await.unwrap();
        entries.push(serde_json::from_slice::<serde_json::Value>(&body).unwrap()["providers"][0].clone());
    }
    server.join().unwrap();
    assert_eq!(entries[0]["auth_method"], "api_key");
    assert_eq!(entries[0]["credits_detail"], "API-key mode · $1.00 today");
    assert_eq!(entries[1]["auth_method"], "subscription");
    assert_eq!(entries[1]["windows"][0]["used_percent"], 0.0);
    fixture.key_untouched();
}
