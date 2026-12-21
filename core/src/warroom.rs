//! War Room fork additions (2026-12-12): a core-side UI-preferences store
//! and the NAS grants API for Phase B. Everything in this module is
//! additive — no upstream route, field, or file format changes.
//!
//! Preferences: the desktop app's UI-preference keys are a fixed registry
//! (the app validates against `UI_PREFERENCE_KEYS` in
//! `gui/packages/domain`). The released core has no endpoint that persists
//! them server-side, so Paul's OpenRouter curator selection could only live
//! in one app's local storage. This store keeps the values in
//! `<state_dir>/preferences.json` behind the core's token auth, accepts the
//! upstream registry keys plus the fork's own `warroom.*` keys, and rejects
//! unknown keys on write, mirroring the app server's contract.
//!
//! Grants: the read side serves the `warroom-grant` tool's own registry
//! files. Creates and revokes are proxied to the `warroom-grants`
//! sidecar service (a root service beside the core, in the pattern of
//! the wake and receipts services), which shells out to the tool — the
//! tool stays the single source of truth for grant logic and mount
//! enforcement. The split exists because the core's capability bounding
//! set deliberately excludes CAP_SYS_ADMIN, so the core process cannot
//! perform mounts itself (and its NoNewPrivileges rules out sudo). The
//! core validates every input against `shares.tsv` before proxying, and
//! the sidecar validates again before running the tool.

use crate::session::Manager;
use axum::{
    Json, Router,
    extract::{Path, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::{delete, get},
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    fs,
    io,
    path::{Path as FsPath, PathBuf},
    sync::{Arc, Mutex},
    time::Duration,
};

pub fn routes() -> Router<Arc<Manager>> {
    Router::new()
        .route("/v1/preferences", get(list_preferences))
        .route(
            "/v1/preferences/{key}",
            get(get_preference).put(put_preference),
        )
        .route("/v1/grants/shares", get(list_shares))
        .route("/v1/grants/mounts", get(list_grant_mounts))
        .route("/v1/grants", get(list_grants).post(create_grant))
        .route("/v1/grants/{id}", delete(revoke_grant))
        .route("/v1/warroom/openrouter-models", get(openrouter_models))
}

fn error(status: StatusCode, code: &str, message: impl Into<String>) -> Response {
    (
        status,
        Json(json!({"error": message.into(), "code": code})),
    )
        .into_response()
}

// ---------------------------------------------------------------------------
// Preferences
// ---------------------------------------------------------------------------

/// The upstream UI-preference registry (mirrors `UI_PREFERENCE_KEYS` in
/// gui/packages/domain/src/ui-preferences.ts at the fork's upstream commit),
/// plus the fork's own keys. Keep the upstream half in step when the fork
/// rebases onto a newer upstream.
const PREFERENCE_KEYS: &[&str] = &[
    "sidebar.organizationMode",
    "sidebar.chronologicalSort",
    "sidebar.sortDirection",
    "sidebar.sectionSorts",
    "sidebar.sectionOrder",
    "sidebar.manualSectionOrder",
    "sidebar.machineSectionOrder",
    "sidebar.harnessSectionOrder",
    "sidebar.collapsedSections",
    "sidebar.collapsedProjects",
    "sidebar.collapsedThreads",
    "sidebar.collapseChildThreads",
    "sidebar.expandedThreads",
    "sidebar.collapsedEnvironments",
    "sidebar.collapsedThreadSections",
    "sidebar.collapsedMachines",
    "sidebar.collapsedHarnesses",
    "sidebar.footerOrder",
    "sidebar.hiddenFooterItems",
    "sidebar.pluginPanelOrder",
    "sidebar.visiblePluginPanels",
    "sidebar.navigationProvider",
    "sidebar.threadListProvider",
    "threadNaming.model",
    "threadNaming.rules",
    "threadNaming.renameSensitivity",
    "threadPurpose.enabled",
    "threadPurpose.showInSidebar",
    "threadPurpose.model",
    "threadPurpose.reasoningEffort",
    "promptSuggestions.enabled",
    "promptSuggestions.prompt",
    "skillSuggestions.enabled",
    "projectNudge.enabled",
    "projectNudge.confidence",
    "search.smart",
    "appearance.theme",
    "appearance.showSubagentBar",
    "defaults.startingMachine",
    "defaults.showUltraEfforts",
    // War Room fork keys.
    "warroom.openrouterSelection",
    "warroom.browserTarget",
];

/// The curator selection's shape, mirroring the app domain's list schema
/// (`uiPreferenceStringListSchema`): strings of 1..=1024 chars, at most
/// 10,000 entries.
const STRING_MAX: usize = 1_024;
const LIST_MAX: usize = 10_000;

fn known_key(key: &str) -> bool {
    PREFERENCE_KEYS.contains(&key)
}

fn validate_value(key: &str, value: &Value) -> Result<(), String> {
    if key == "warroom.openrouterSelection" {
        let list = value
            .as_array()
            .ok_or("warroom.openrouterSelection must be a JSON array of model IDs")?;
        if list.len() > LIST_MAX {
            return Err(format!(
                "warroom.openrouterSelection has more than {LIST_MAX} entries"
            ));
        }
        for entry in list {
            let entry = entry
                .as_str()
                .ok_or("warroom.openrouterSelection entries must be strings")?;
            if entry.is_empty() || entry.chars().count() > STRING_MAX {
                return Err(
                    "warroom.openrouterSelection entries must be 1-1024 characters".into(),
                );
            }
        }
    }
    if key == "warroom.browserTarget" {
        // Tweak #23: which browser War Room agents use — the server
        // browser on this core ("server", the default when unset) or
        // Paul's Mac browser ("mac"). A plain JSON string; the receipts
        // service mirrors it to a file agents read.
        let target = value
            .as_str()
            .ok_or("warroom.browserTarget must be a string: \"server\" or \"mac\"")?;
        if !matches!(target, "server" | "mac") {
            return Err("warroom.browserTarget must be \"server\" or \"mac\"".into());
        }
    }
    // Other keys accept any JSON value: the core does not reimplement the
    // app's per-key schemas; the app stays the authority on their shapes.
    Ok(())
}

/// The preferences store: one JSON file in the state directory, written
/// atomically (temp file, fsync, rename) like the sync settings beside it.
pub struct Preferences {
    path: PathBuf,
    values: Mutex<BTreeMap<String, Value>>,
}

impl Preferences {
    pub fn open(state_dir: &FsPath) -> io::Result<Self> {
        let path = state_dir.join("preferences.json");
        let values = match fs::read(&path) {
            Ok(bytes) => serde_json::from_slice(&bytes)
                .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))?,
            Err(e) if e.kind() == io::ErrorKind::NotFound => BTreeMap::new(),
            Err(e) => return Err(e),
        };
        Ok(Self {
            path,
            values: Mutex::new(values),
        })
    }

    fn save(&self, values: &BTreeMap<String, Value>) -> io::Result<()> {
        use std::io::Write;
        use std::os::unix::fs::OpenOptionsExt;
        let temporary = self.path.with_extension("pending");
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .mode(0o600)
            .open(&temporary)?;
        file.write_all(&serde_json::to_vec(values)?)?;
        file.sync_all()?;
        fs::rename(&temporary, &self.path)?;
        if let Some(parent) = self.path.parent() {
            fs::File::open(parent)?.sync_all()?;
        }
        Ok(())
    }

    fn all(&self) -> BTreeMap<String, Value> {
        self.values
            .lock()
            .unwrap()
            .iter()
            .filter(|(key, _)| known_key(key))
            .map(|(key, value)| (key.clone(), value.clone()))
            .collect()
    }

    fn get(&self, key: &str) -> Option<Value> {
        self.values.lock().unwrap().get(key).cloned()
    }

    fn set(&self, key: &str, value: Value) -> io::Result<()> {
        let mut values = self.values.lock().unwrap();
        values.insert(key.to_owned(), value);
        self.save(&values)
    }
}

async fn list_preferences(State(manager): State<Arc<Manager>>) -> Response {
    Json(json!({"preferences": manager.preferences.all()})).into_response()
}

async fn get_preference(
    State(manager): State<Arc<Manager>>,
    Path(key): Path<String>,
) -> Response {
    if !known_key(&key) {
        return error(
            StatusCode::NOT_FOUND,
            "ui_preference_not_found",
            format!("Unknown UI preference '{key}'"),
        );
    }
    match manager.preferences.get(&key) {
        Some(value) => Json(json!({"key": key, "value": value})).into_response(),
        None => error(
            StatusCode::NOT_FOUND,
            "ui_preference_not_set",
            format!("UI preference '{key}' is not set on this core"),
        ),
    }
}

#[derive(Deserialize)]
struct PutPreference {
    value: Option<Value>,
}

async fn put_preference(
    State(manager): State<Arc<Manager>>,
    Path(key): Path<String>,
    Json(input): Json<PutPreference>,
) -> Response {
    if !known_key(&key) {
        return error(
            StatusCode::NOT_FOUND,
            "ui_preference_not_found",
            format!("Unknown UI preference '{key}'"),
        );
    }
    let Some(value) = input.value else {
        return error(
            StatusCode::BAD_REQUEST,
            "invalid_request",
            "body must carry a 'value'",
        );
    };
    if let Err(message) = validate_value(&key, &value) {
        return error(StatusCode::BAD_REQUEST, "invalid_request", message);
    }
    match manager.preferences.set(&key, value.clone()) {
        Ok(()) => Json(json!({"key": key, "value": value})).into_response(),
        Err(e) => error(
            StatusCode::SERVICE_UNAVAILABLE,
            "storage_unavailable",
            format!("could not save preference: {e}"),
        ),
    }
}
// ---------------------------------------------------------------------------
// Grants (NAS Phase B)
// ---------------------------------------------------------------------------

fn shares_path() -> PathBuf {
    std::env::var("WARROOM_SHARES_TSV")
        .map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from("/etc/warroom/shares.tsv"))
}

fn grants_path() -> PathBuf {
    std::env::var("WARROOM_GRANTS_TSV")
        .map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from("/etc/warroom/grants.tsv"))
}

fn grants_service_url() -> String {
    std::env::var("WARROOM_GRANTS_URL").unwrap_or_else(|_| "http://127.0.0.1:9862".into())
}

fn grants_service_token() -> Result<String, String> {
    let path = std::env::var("WARROOM_GRANTS_TOKEN_FILE")
        .unwrap_or_else(|_| "/etc/warroom/grants-service-token".into());
    fs::read_to_string(&path)
        .map(|text| text.trim().to_owned())
        .map_err(|e| format!("cannot read grants service token: {e}"))
}

/// Calls the warroom-grants sidecar (see the module docs for why grants
/// mutations live there). Returns the sidecar's status and JSON body.
async fn call_grants_service(
    method: reqwest::Method,
    path: &str,
    body: Option<Value>,
) -> Result<(StatusCode, Value), String> {
    let token = grants_service_token()?;
    let client = reqwest::Client::new();
    let mut request = client
        .request(method, format!("{}{path}", grants_service_url()))
        .bearer_auth(token)
        .timeout(Duration::from_secs(120));
    if let Some(body) = body {
        request = request.json(&body);
    }
    let response = request
        .send()
        .await
        .map_err(|e| format!("grants service unreachable: {e}"))?;
    let status = StatusCode::from_u16(response.status().as_u16())
        .unwrap_or(StatusCode::BAD_GATEWAY);
    let value: Value = response.json().await.unwrap_or_else(|_| json!({}));
    Ok((status, value))
}

fn relay(status: StatusCode, value: Value) -> Response {
    (status, Json(value)).into_response()
}

struct Share {
    device: String,
    slug: String,
    unc: String,
    mount: String,
}

fn read_shares() -> Result<Vec<Share>, String> {
    let text = fs::read_to_string(shares_path())
        .map_err(|e| format!("cannot read shares registry: {e}"))?;
    let mut shares = Vec::new();
    for line in text.lines() {
        if line.trim().is_empty() {
            continue;
        }
        let fields: Vec<&str> = line.split('\t').collect();
        if fields.len() < 5 {
            return Err(format!("malformed shares registry line: {line}"));
        }
        shares.push(Share {
            device: fields[0].to_owned(),
            slug: fields[1].to_owned(),
            unc: fields[2].to_owned(),
            // fields[3] is the credentials file path: never exposed.
            mount: fields[4].to_owned(),
        });
    }
    Ok(shares)
}

fn share_json(share: &Share) -> Value {
    json!({
        "device": share.device,
        "slug": share.slug,
        "unc": share.unc,
        "mount": share.mount,
    })
}

async fn list_shares() -> Response {
    match read_shares() {
        Ok(shares) => Json(json!({
            "shares": shares.iter().map(share_json).collect::<Vec<_>>(),
        }))
        .into_response(),
        Err(message) => error(StatusCode::SERVICE_UNAVAILABLE, "grants_unavailable", message),
    }
}

fn grant_json(fields: &[&str]) -> Value {
    // grants.tsv: id, device, slug, folder, mode, scope, granted_at,
    // expires ("-" for forever), target.
    let expires = fields[7].parse::<i64>().ok();
    json!({
        "id": fields[0],
        "device": fields[1],
        "slug": fields[2],
        "folder": fields[3],
        "mode": fields[4],
        "scope": fields[5],
        "granted_at": fields[6].parse::<i64>().unwrap_or(0),
        "expires": expires,
        "target": fields[8],
    })
}

fn read_grants() -> Result<Vec<Value>, String> {
    let text = match fs::read_to_string(grants_path()) {
        Ok(text) => text,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(format!("cannot read grants registry: {e}")),
    };
    let mut grants = Vec::new();
    for line in text.lines() {
        if line.trim().is_empty() {
            continue;
        }
        let fields: Vec<&str> = line.split('\t').collect();
        if fields.len() < 9 {
            return Err(format!("malformed grants registry line: {line}"));
        }
        grants.push(grant_json(&fields));
    }
    Ok(grants)
}

async fn list_grants() -> Response {
    match read_grants() {
        Ok(grants) => Json(json!({"grants": grants})).into_response(),
        Err(message) => error(StatusCode::SERVICE_UNAVAILABLE, "grants_unavailable", message),
    }
}


/// What the grants actually are on this machine, for the Mac's mounted-drive
/// guard (2026-12-20). The registry alone can't answer that: `grants.tsv`
/// names a device and a slug but no host, `shares.tsv` covers the NAS shares
/// and not the SSHFS grants, and neither says where a bind mount's root sits
/// inside its share. The kernel knows all of it, so this reads
/// `/proc/self/mountinfo` — source, type, and the root within the share for
/// binds — and fills in from `/etc/fstab` whatever isn't mounted right now,
/// because the SSHFS grants are automounts that drop after ten idle minutes
/// and show up as bare `autofs` in mountinfo. Read-only, grants tree only,
/// and the options never travel: an fstab CIFS line names its credentials
/// file, and a boolean is all the Mac needs.
struct GrantMount {
    target: String,
    source: String,
    fstype: String,
    /// Where this mount's root sits inside its share ("/" unless it's a bind
    /// of a subfolder). Fstab can't say, so a declared-only grant gets "/".
    root: String,
    read_only: bool,
    mounted: bool,
}

/// Mountinfo and fstab escape spaces, tabs and backslashes in paths as octal.
fn unescape_mount(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'\\' && i + 3 < bytes.len() {
            if let Ok(value) = u8::from_str_radix(&text[i + 1..i + 4], 8) {
                out.push(value);
                i += 4;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn grant_target(path: &str) -> bool {
    // One grant is at least a device and a name under the tree; the tree
    // itself and a whole device aren't grants, the same line the boundary
    // draws.
    path.strip_prefix("/code/grants/")
        .is_some_and(|rest| rest.split('/').filter(|part| !part.is_empty()).count() >= 2)
}

fn parse_mountinfo(text: &str) -> Vec<GrantMount> {
    let mut mounts = Vec::new();
    for line in text.lines() {
        let Some((left, right)) = line.split_once(" - ") else { continue };
        let left: Vec<&str> = left.split_whitespace().collect();
        let right: Vec<&str> = right.split_whitespace().collect();
        if left.len() < 6 || right.len() < 2 {
            continue;
        }
        let target = unescape_mount(left[4]);
        // An idle automount says nothing about what it mounts; fstab does.
        if !grant_target(&target) || right[0] == "autofs" {
            continue;
        }
        mounts.push(GrantMount {
            target,
            source: unescape_mount(right[1]),
            fstype: right[0].to_owned(),
            root: unescape_mount(left[3]),
            read_only: left[5].split(',').any(|option| option == "ro"),
            mounted: true,
        });
    }
    mounts
}

fn parse_fstab(text: &str) -> Vec<GrantMount> {
    let mut mounts = Vec::new();
    for line in text.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let fields: Vec<&str> = line.split_whitespace().collect();
        if fields.len() < 4 {
            continue;
        }
        let target = unescape_mount(fields[1]);
        if !grant_target(&target) || matches!(fields[2], "swap" | "proc" | "sysfs") {
            continue;
        }
        mounts.push(GrantMount {
            target,
            source: unescape_mount(fields[0]),
            fstype: fields[2].to_owned(),
            root: "/".into(),
            read_only: fields[3].split(',').any(|option| option == "ro"),
            mounted: false,
        });
    }
    mounts
}

/// Fstab first, the kernel on top: a mounted grant's real source and root
/// beat its declaration, and an idle automount keeps the declaration.
fn merge_grant_mounts(declared: Vec<GrantMount>, mounted: Vec<GrantMount>) -> Vec<GrantMount> {
    let mut out: Vec<GrantMount> = Vec::new();
    for mount in declared.into_iter().chain(mounted) {
        if let Some(existing) = out.iter_mut().find(|m| m.target == mount.target) {
            *existing = mount;
        } else {
            out.push(mount);
        }
    }
    out.sort_by(|a, b| a.target.cmp(&b.target));
    out
}

async fn list_grant_mounts() -> Response {
    let mountinfo = std::env::var("WARROOM_MOUNTINFO")
        .unwrap_or_else(|_| "/proc/self/mountinfo".into());
    let fstab = std::env::var("WARROOM_FSTAB").unwrap_or_else(|_| "/etc/fstab".into());
    let mounts = merge_grant_mounts(
        parse_fstab(&fs::read_to_string(fstab).unwrap_or_default()),
        parse_mountinfo(&fs::read_to_string(mountinfo).unwrap_or_default()),
    );
    Json(json!({
        "mounts": mounts.iter().map(|mount| json!({
            "target": mount.target,
            "source": mount.source,
            "fstype": mount.fstype,
            "root": mount.root,
            "read_only": mount.read_only,
            "mounted": mount.mounted,
        })).collect::<Vec<_>>(),
    }))
    .into_response()
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CreateGrant {
    device: String,
    slug: String,
    #[serde(default = "default_folder")]
    folder: String,
    #[serde(default = "default_mode")]
    mode: String,
    #[serde(default = "default_scope")]
    scope: String,
    #[serde(default)]
    ttl_hours: Option<u64>,
}

fn default_folder() -> String {
    ".".into()
}

fn default_mode() -> String {
    "ro".into()
}

fn default_scope() -> String {
    "session".into()
}

async fn create_grant(Json(input): Json<CreateGrant>) -> Response {
    // Validate against the shares registry before touching the tool.
    let shares = match read_shares() {
        Ok(shares) => shares,
        Err(message) => {
            return error(StatusCode::SERVICE_UNAVAILABLE, "grants_unavailable", message);
        }
    };
    if !shares
        .iter()
        .any(|s| s.device == input.device && s.slug == input.slug)
    {
        return error(
            StatusCode::BAD_REQUEST,
            "invalid_grant",
            format!("unknown share {}/{}", input.device, input.slug),
        );
    }
    let folder = input.folder.trim().trim_matches('/');
    let folder = if folder.is_empty() { "." } else { folder };
    if folder.split('/').any(|part| part == ".." || part.is_empty()) {
        return error(
            StatusCode::BAD_REQUEST,
            "invalid_grant",
            "folder must be a relative path without '..'",
        );
    }
    if !matches!(input.mode.as_str(), "ro" | "rw") {
        return error(
            StatusCode::BAD_REQUEST,
            "invalid_grant",
            "mode must be 'ro' or 'rw'",
        );
    }
    if !matches!(input.scope.as_str(), "session" | "forever") {
        return error(
            StatusCode::BAD_REQUEST,
            "invalid_grant",
            "scope must be 'session' or 'forever'",
        );
    }
    let ttl = input.ttl_hours.unwrap_or(12);
    if !(1..=168).contains(&ttl) {
        return error(
            StatusCode::BAD_REQUEST,
            "invalid_grant",
            "ttl_hours must be between 1 and 168",
        );
    }
    let body = json!({
        "device": input.device,
        "slug": input.slug,
        "folder": folder,
        "mode": input.mode,
        "scope": input.scope,
        "ttl_hours": ttl,
    });
    match call_grants_service(reqwest::Method::POST, "/grants", Some(body)).await {
        Ok((status, value)) => relay(status, value),
        Err(message) => error(StatusCode::SERVICE_UNAVAILABLE, "grants_unavailable", message),
    }
}

async fn revoke_grant(Path(id): Path<String>) -> Response {
    if id.is_empty()
        || !id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return error(
            StatusCode::BAD_REQUEST,
            "invalid_grant",
            "invalid grant id",
        );
    }
    match call_grants_service(reqwest::Method::DELETE, &format!("/grants/{id}"), None).await {
        Ok((status, value)) => relay(status, value),
        Err(message) => error(StatusCode::SERVICE_UNAVAILABLE, "grants_unavailable", message),
    }
}

// ---------------------------------------------------------------------------
// OpenRouter catalogue (build 56)
// ---------------------------------------------------------------------------

/// The public catalogue, cached on the core so neither Mac's renderer has to
/// fetch OpenRouter itself — a renderer fetch had no deadline worth the
/// name, competed for the local connection pool, and a failure read as "No
/// models match your search". Six hours fresh, stale forever when a refresh
/// fails, one refresh at a time, failures remembered for a minute.
pub struct OpenRouterCatalog {
    path: PathBuf,
    state: tokio::sync::Mutex<CatalogState>,
}

#[derive(Default)]
struct CatalogState {
    cached: Option<(i64, Value)>,
    failed_at: Option<i64>,
}

const CATALOG_FRESH_MS: i64 = 6 * 60 * 60 * 1000;
const CATALOG_NEGATIVE_MS: i64 = 60_000;
const CATALOG_URL: &str = "https://openrouter.ai/api/v1/models";

#[derive(Debug, PartialEq)]
enum CatalogDecision {
    ServeFresh,
    ServeStaleAfterRecentFailure,
    FailAfterRecentFailure,
    Refresh,
}

/// Whether a catalogue holds at least one model the app can show. The audit
/// found every layer accepting `data: []`: one upstream hiccup that returned
/// an empty list cached it here as fresh for six hours, and the settings
/// page on both Macs said "Loading…" until the cache expired. An empty or
/// unparseable catalogue is a fetch failure, so stale-beats-empty can do
/// its job. The ID shape matches the renderer's own parser.
fn catalog_has_models(data: &Value) -> bool {
    data.as_array().is_some_and(|rows| {
        rows.iter().any(|row| {
            row.get("id").and_then(Value::as_str).is_some_and(|id| {
                id.split_once('/').is_some_and(|(provider, model)| {
                    !provider.is_empty()
                        && !model.is_empty()
                        && !id.chars().any(char::is_whitespace)
                })
            })
        })
    })
}

/// The whole cache policy, pure so it's testable without a network.
fn catalog_decision(now: i64, cached_at: Option<i64>, failed_at: Option<i64>, refresh: bool) -> CatalogDecision {
    if refresh {
        return CatalogDecision::Refresh;
    }
    // A stamp in the future — clock skew, a restored state directory — isn't
    // fresh for as long as the skew lasts. It simply isn't a stamp to trust.
    if let Some(at) = cached_at {
        if (0..CATALOG_FRESH_MS).contains(&(now - at)) {
            return CatalogDecision::ServeFresh;
        }
    }
    if let Some(at) = failed_at {
        if (0..CATALOG_NEGATIVE_MS).contains(&(now - at)) {
            return if cached_at.is_some() {
                CatalogDecision::ServeStaleAfterRecentFailure
            } else {
                CatalogDecision::FailAfterRecentFailure
            };
        }
    }
    CatalogDecision::Refresh
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

impl OpenRouterCatalog {
    pub fn open(state_dir: &FsPath) -> Self {
        let path = state_dir.join("openrouter-catalog.json");
        let cached = fs::read(&path)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok())
            .and_then(|value| {
                let at = value.get("fetched_at")?.as_i64()?;
                let data = value.get("data")?.clone();
                // A cache poisoned before this check existed doesn't load.
                catalog_has_models(&data).then_some((at, data))
            });
        Self { path, state: tokio::sync::Mutex::new(CatalogState { cached, failed_at: None }) }
    }

    fn save(&self, fetched_at: i64, data: &Value) -> io::Result<()> {
        use std::io::Write;
        use std::os::unix::fs::OpenOptionsExt;
        let temporary = self.path.with_extension("pending");
        let mut file = fs::OpenOptions::new().write(true).create(true).truncate(true).mode(0o600).open(&temporary)?;
        file.write_all(&serde_json::to_vec(&json!({"fetched_at": fetched_at, "data": data}))?)?;
        file.sync_all()?;
        fs::rename(&temporary, &self.path)
    }

    async fn models(&self, refresh: bool) -> Result<Value, String> {
        // The mutex is the single-flight: concurrent callers queue here and
        // the second one finds the first one's fresh cache.
        let mut state = self.state.lock().await;
        let now = now_ms();
        match catalog_decision(now, state.cached.as_ref().map(|(at, _)| *at), state.failed_at, refresh) {
            CatalogDecision::ServeFresh => {
                let (at, data) = state.cached.clone().unwrap();
                return Ok(json!({"data": data, "fetched_at": at, "stale": false}));
            }
            CatalogDecision::ServeStaleAfterRecentFailure => {
                let (at, data) = state.cached.clone().unwrap();
                return Ok(json!({"data": data, "fetched_at": at, "stale": true}));
            }
            CatalogDecision::FailAfterRecentFailure => {
                return Err("the OpenRouter catalogue couldn't be fetched a moment ago".into());
            }
            CatalogDecision::Refresh => {}
        }
        let fetched = async {
            let response = reqwest::Client::new()
                .get(CATALOG_URL)
                .timeout(Duration::from_secs(6))
                .send().await.map_err(|e| format!("OpenRouter unreachable: {e}"))?;
            if !response.status().is_success() {
                return Err(format!("OpenRouter answered {}", response.status()));
            }
            let body: Value = response.json().await.map_err(|e| format!("OpenRouter sent unreadable JSON: {e}"))?;
            let data = body.get("data").cloned().filter(Value::is_array)
                .ok_or("OpenRouter's catalogue had no data array")?;
            if !catalog_has_models(&data) {
                return Err("OpenRouter's catalogue came back empty".into());
            }
            Ok::<Value, String>(data)
        }.await;
        match fetched {
            Ok(data) => {
                let at = now_ms();
                let _ = self.save(at, &data);
                state.cached = Some((at, data.clone()));
                state.failed_at = None;
                Ok(json!({"data": data, "fetched_at": at, "stale": false}))
            }
            Err(message) => {
                state.failed_at = Some(now_ms());
                match &state.cached {
                    Some((at, data)) => Ok(json!({"data": data, "fetched_at": at, "stale": true})),
                    None => Err(message),
                }
            }
        }
    }
}

#[derive(Deserialize)]
struct CatalogQuery {
    refresh: Option<String>,
}

async fn openrouter_models(
    State(manager): State<Arc<Manager>>,
    axum::extract::Query(query): axum::extract::Query<CatalogQuery>,
) -> Response {
    match manager.openrouter_catalog.models(query.refresh.as_deref() == Some("1")).await {
        Ok(value) => Json(value).into_response(),
        Err(message) => error(StatusCode::BAD_GATEWAY, "openrouter_unavailable", message),
    }
}

#[cfg(test)]
mod catalog_tests {
    use super::*;

    #[test]
    fn cache_decisions() {
        let now = 100_000_000;
        assert_eq!(catalog_decision(now, None, None, false), CatalogDecision::Refresh);
        assert_eq!(catalog_decision(now, Some(now - 1000), None, false), CatalogDecision::ServeFresh);
        assert_eq!(catalog_decision(now, Some(now - CATALOG_FRESH_MS), None, false), CatalogDecision::Refresh);
        // Stale beats hammering a failing upstream; no cache means the
        // failure itself is cached for the minute.
        assert_eq!(catalog_decision(now, Some(now - CATALOG_FRESH_MS - 1), Some(now - 1000), false), CatalogDecision::ServeStaleAfterRecentFailure);
        assert_eq!(catalog_decision(now, None, Some(now - 1000), false), CatalogDecision::FailAfterRecentFailure);
        assert_eq!(catalog_decision(now, None, Some(now - CATALOG_NEGATIVE_MS), false), CatalogDecision::Refresh);
        // An explicit retry bypasses freshness and the negative cache.
        assert_eq!(catalog_decision(now, Some(now), Some(now), true), CatalogDecision::Refresh);
        // Clock skew doesn't make a cache fresh, or a failure permanent.
        assert_eq!(catalog_decision(now, Some(now + 60 * 60 * 1000), None, false), CatalogDecision::Refresh);
        assert_eq!(catalog_decision(now, None, Some(now + 60 * 60 * 1000), false), CatalogDecision::Refresh);
    }

    #[test]
    fn empty_catalogues_are_failures() {
        assert!(!catalog_has_models(&json!([])));
        assert!(!catalog_has_models(&json!([{"id": "nope"}, null, "x", {"id": "a b/c"}, {"id": "/c"}, {"id": "a/"}])));
        assert!(!catalog_has_models(&json!({"data": []})));
        assert!(catalog_has_models(&json!([{"id": "anthropic/claude-sonnet-4.5"}])));
        // One good row among malformed ones is a catalogue; the renderer
        // drops the rest.
        assert!(catalog_has_models(&json!([null, {"id": "a/b/c"}])));
    }

    #[test]
    fn a_poisoned_cache_on_disk_doesnt_load() {
        let dir = std::env::temp_dir().join(format!("zendo-catalog-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("openrouter-catalog.json"), json!({"fetched_at": now_ms(), "data": []}).to_string()).unwrap();
        let catalog = OpenRouterCatalog::open(&dir);
        assert!(catalog.state.blocking_lock().cached.is_none());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn grant_mounts_come_from_the_kernel_with_fstab_filling_the_idle_ones() {
        // Production's shapes: a CIFS bind whose root is a subfolder of the
        // share, an idle SSHFS automount showing as bare autofs, and mounts
        // that aren't grants at all.
        let mountinfo = "\
36 25 0:32 / /proc rw,nosuid,nodev,noexec shared:14 - proc proc rw
412 36 0:88 /Acme /code/grants/nas/work ro,relatime shared:200 - cifs //192.168.50.40/Work ro
413 36 0:89 / /code/grants/fileserver/storage rw,relatime shared:201 - autofs systemd-1 rw
414 36 8:1 / /code rw,relatime shared:202 - ext4 /dev/nvme0n1p2 rw
415 36 0:90 / /code/grants/nas/macbook\\040tm rw,relatime shared:203 - cifs //192.168.50.40/MacBook\\040TM rw
";
        let fstab = "\
# grants
UUID=abc / ext4 defaults 0 1
//192.168.50.40/Work /code/grants/nas/work cifs ro,credentials=/etc/warroom/secret.cred,_netdev 0 0
alex@192.168.50.20:/mnt/files /code/grants/fileserver/storage fuse.sshfs rw,noauto,x-systemd.automount,_netdev 0 0
alex@192.168.50.20:/home/alex /code/grants/fileserver/home fuse.sshfs rw,noauto,x-systemd.automount,_netdev 0 0
/srv/zendo-data /code none bind 0 0
";
        let mounts = merge_grant_mounts(parse_fstab(fstab), parse_mountinfo(mountinfo));
        let targets: Vec<&str> = mounts.iter().map(|m| m.target.as_str()).collect();
        assert_eq!(targets, ["/code/grants/fileserver/home", "/code/grants/fileserver/storage", "/code/grants/nas/macbook tm", "/code/grants/nas/work"]);
        let work = &mounts[3];
        assert!(work.mounted && work.read_only);
        assert_eq!(work.source, "//192.168.50.40/Work");
        // The bind's root, which only the kernel knows.
        assert_eq!(work.root, "/Acme");
        let storage = &mounts[1];
        assert!(!storage.mounted && !storage.read_only);
        assert_eq!(storage.source, "alex@192.168.50.20:/mnt/files");
        assert_eq!(storage.fstype, "fuse.sshfs");
        assert_eq!(mounts[2].source, "//192.168.50.40/MacBook TM");
    }
}
