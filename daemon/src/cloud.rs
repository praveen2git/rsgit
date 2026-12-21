use crate::store::{Store, DEFAULT_USER_ID};
use axum::{
    body::Bytes,
    extract::{Path as AxumPath, State},
    http::{HeaderMap, StatusCode},
    routing::{get, post},
    Json, Router,
};
use hmac::{Hmac, Mac};
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::Sha256;
use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

type HmacSha256 = Hmac<Sha256>;

#[derive(Clone, Default)]
pub struct RateLimiter {
    buckets: Arc<Mutex<HashMap<String, VecDeque<Instant>>>>,
}

impl RateLimiter {
    pub fn allow(&self, key: &str, max_hits: usize, window: Duration) -> bool {
        let now = Instant::now();
        let mut map = match self.buckets.lock() {
            Ok(m) => m,
            Err(_) => return false,
        };
        let q = map.entry(key.to_string()).or_default();
        while let Some(&front) = q.front() {
            if now.duration_since(front) > window {
                q.pop_front();
            } else {
                break;
            }
        }
        if q.len() >= max_hits {
            return false;
        }
        q.push_back(now);
        true
    }
}

#[derive(Clone)]
pub struct CloudState {
    pub store: Store,
    pub limiter: RateLimiter,
}

pub fn cloud_router() -> Router<CloudState> {
    Router::new()
        .route("/smart-links", post(create_smart_link))
        .route("/smart-links/{slug}", get(resolve_smart_link))
        .route("/billing/subscription", get(get_subscription))
        .route("/billing/checkout", post(create_checkout_session))
        .route("/billing/portal", post(create_portal_session))
        .route("/webhooks/stripe", post(stripe_webhook))
        .route("/webhooks/hosting/{provider}", post(hosting_webhook))
}

pub fn verify_stripe_signature(secret: &str, sig_header: &str, payload: &[u8]) -> bool {
    let mut timestamp = None;
    let mut v1_sig = None;
    for part in sig_header.split(',') {
        let trimmed = part.trim();
        if let Some(t) = trimmed.strip_prefix("t=") {
            timestamp = Some(t);
        } else if let Some(v) = trimmed.strip_prefix("v1=") {
            v1_sig = Some(v);
        }
    }
    let (Some(ts), Some(expected_hex)) = (timestamp, v1_sig) else {
        return false;
    };
    let Ok(expected_bytes) = hex::decode(expected_hex) else {
        return false;
    };
    let Ok(mut mac) = HmacSha256::new_from_slice(secret.as_bytes()) else {
        return false;
    };
    mac.update(ts.as_bytes());
    mac.update(b".");
    mac.update(payload);
    mac.verify_slice(&expected_bytes).is_ok()
}

pub fn verify_github_signature(secret: &str, sig_header: &str, payload: &[u8]) -> bool {
    let Some(hex_part) = sig_header.strip_prefix("sha256=") else {
        return false;
    };
    let Ok(expected_bytes) = hex::decode(hex_part) else {
        return false;
    };
    let Ok(mut mac) = HmacSha256::new_from_slice(secret.as_bytes()) else {
        return false;
    };
    mac.update(payload);
    mac.verify_slice(&expected_bytes).is_ok()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SmartLinkBody {
    repo_id: Option<String>,
    commit_sha: String,
    branch_name: Option<String>,
    omit_remote_url: Option<bool>,
}

async fn create_smart_link(
    State(state): State<CloudState>,
    Json(body): Json<SmartLinkBody>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    if !state.limiter.allow("smart-links", 30, Duration::from_secs(60)) {
        return Err((StatusCode::TOO_MANY_REQUESTS, Json(json!({ "error": "Rate limit exceeded" }))));
    }
    let remote_url = body
        .repo_id
        .as_deref()
        .and_then(|rid| state.store.get_repo(DEFAULT_USER_ID, rid).ok())
        .and_then(|r| r.remote_url);

    let link = state
        .store
        .create_smart_link(
            DEFAULT_USER_ID,
            body.repo_id.as_deref(),
            body.commit_sha.trim(),
            body.branch_name.as_deref(),
            body.omit_remote_url.unwrap_or(false),
            remote_url.as_deref(),
        )
        .map_err(|e| (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))))?;

    let base = std::env::var("APP_BASE_URL").unwrap_or_else(|_| "http://127.0.0.1".to_string());
    Ok(Json(json!({
        "smartLink": link,
        "url": format!("{base}/api/cloud/smart-links/{}", link.slug)
    })))
}

async fn resolve_smart_link(
    State(state): State<CloudState>,
    AxumPath(slug): AxumPath<String>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let link = state
        .store
        .resolve_smart_link(&slug)
        .map_err(|e| (StatusCode::NOT_FOUND, Json(json!({ "error": e }))))?;
    Ok(Json(json!({ "smartLink": link })))
}

async fn get_subscription(State(state): State<CloudState>) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let sub = state
        .store
        .get_subscription(DEFAULT_USER_ID)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e }))))?;
    Ok(Json(json!({ "subscription": sub })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CheckoutBody {
    price_id: String,
    plan_tier: Option<String>,
}

async fn create_checkout_session(
    State(state): State<CloudState>,
    Json(body): Json<CheckoutBody>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    if !state.limiter.allow("billing", 10, Duration::from_secs(60)) {
        return Err((StatusCode::TOO_MANY_REQUESTS, Json(json!({ "error": "Rate limit exceeded" }))));
    }
    let stripe_key = std::env::var("STRIPE_SECRET_KEY").unwrap_or_default();
    if stripe_key.trim().is_empty() {
        let tier = body.plan_tier.as_deref().unwrap_or("pro");
        state
            .store
            .upsert_subscription_from_webhook(
                DEFAULT_USER_ID,
                "local_desktop",
                "local_full_edition",
                tier,
                "active",
                0,
                "usd",
                None,
            )
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e }))))?;
        return Ok(Json(json!({
            "unlocked": true,
            "planTier": tier,
            "redirectUrl": Value::Null
        })));
    }
    let app_url = std::env::var("APP_BASE_URL").unwrap_or_else(|_| "http://127.0.0.1".to_string());
    let client = reqwest::Client::new();
    let resp = client
        .post("https://api.stripe.com/v1/checkout/sessions")
        .bearer_auth(&stripe_key)
        .form(&[
            ("mode", "subscription"),
            ("line_items[0][price]", body.price_id.trim()),
            ("line_items[0][quantity]", "1"),
            ("success_url", &format!("{app_url}/?billing=success")),
            ("cancel_url", &format!("{app_url}/?billing=cancel")),
            ("client_reference_id", DEFAULT_USER_ID),
            ("metadata[plan_tier]", body.plan_tier.as_deref().unwrap_or("pro")),
        ])
        .send()
        .await
        .map_err(|e| (StatusCode::BAD_GATEWAY, Json(json!({ "error": e.to_string() }))))?;

    let v: Value = resp.json().await.map_err(|e| (StatusCode::BAD_GATEWAY, Json(json!({ "error": e.to_string() }))))?;
    let url = v.get("url").and_then(|u| u.as_str()).ok_or_else(|| {
        (StatusCode::BAD_REQUEST, Json(json!({ "error": format!("Stripe Checkout error: {v}") })))
    })?;
    Ok(Json(json!({ "redirectUrl": url })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PortalBody {
    customer_id: String,
}

async fn create_portal_session(
    State(state): State<CloudState>,
    Json(body): Json<PortalBody>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    if !state.limiter.allow("billing", 10, Duration::from_secs(60)) {
        return Err((StatusCode::TOO_MANY_REQUESTS, Json(json!({ "error": "Rate limit exceeded" }))));
    }
    let stripe_key = std::env::var("STRIPE_SECRET_KEY").unwrap_or_default();
    if stripe_key.trim().is_empty() {
        return Err((StatusCode::BAD_REQUEST, Json(json!({ "error": "STRIPE_SECRET_KEY not configured" }))));
    }
    let app_url = std::env::var("APP_BASE_URL").unwrap_or_else(|_| "http://127.0.0.1".to_string());
    let client = reqwest::Client::new();
    let resp = client
        .post("https://api.stripe.com/v1/billing_portal/sessions")
        .bearer_auth(&stripe_key)
        .form(&[
            ("customer", body.customer_id.trim()),
            ("return_url", &app_url),
        ])
        .send()
        .await
        .map_err(|e| (StatusCode::BAD_GATEWAY, Json(json!({ "error": e.to_string() }))))?;

    let v: Value = resp.json().await.map_err(|e| (StatusCode::BAD_GATEWAY, Json(json!({ "error": e.to_string() }))))?;
    let url = v.get("url").and_then(|u| u.as_str()).ok_or_else(|| {
        (StatusCode::BAD_REQUEST, Json(json!({ "error": format!("Stripe Portal error: {v}") })))
    })?;
    Ok(Json(json!({ "redirectUrl": url })))
}

async fn stripe_webhook(
    State(state): State<CloudState>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let secret = std::env::var("STRIPE_WEBHOOK_SECRET").unwrap_or_default();
    let sig = headers
        .get("stripe-signature")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    if secret.is_empty() || !verify_stripe_signature(&secret, sig, &body) {
        return Err((StatusCode::UNAUTHORIZED, Json(json!({ "error": "Invalid Stripe signature" }))));
    }

    let event: Value = serde_json::from_slice(&body)
        .map_err(|_| (StatusCode::BAD_REQUEST, Json(json!({ "error": "Invalid JSON" }))))?;
    let event_id = event.get("id").and_then(|v| v.as_str()).unwrap_or("");
    let event_type = event.get("type").and_then(|v| v.as_str()).unwrap_or("");

    let is_new = state
        .store
        .record_webhook_event("stripe", event_id, event_type)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e }))))?;
    if !is_new {
        return Ok(Json(json!({ "received": true, "duplicate": true })));
    }

    process_stripe_event(&state.store, event_type, &event)
        .map_err(|e| (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))))?;
    Ok(Json(json!({ "received": true })))
}

pub fn process_stripe_event(store: &Store, event_type: &str, event: &Value) -> Result<(), String> {
    let obj = event
        .get("data")
        .and_then(|d| d.get("object"))
        .ok_or("Missing data.object")?;

    match event_type {
        "checkout.session.completed" => {
            let user_id = obj
                .get("client_reference_id")
                .and_then(|v| v.as_str())
                .unwrap_or(DEFAULT_USER_ID);
            let cust = obj.get("customer").and_then(|v| v.as_str()).unwrap_or("cus_test");
            let sub_id = obj.get("subscription").and_then(|v| v.as_str()).unwrap_or("sub_test");
            let tier = obj
                .get("metadata")
                .and_then(|m| m.get("plan_tier"))
                .and_then(|v| v.as_str())
                .unwrap_or("pro");
            let amount = obj.get("amount_total").and_then(|v| v.as_i64()).unwrap_or(500);
            store.upsert_subscription_from_webhook(
                user_id,
                cust,
                sub_id,
                tier,
                "active",
                amount,
                "usd",
                None,
            )?;
        }
        "customer.subscription.updated" | "customer.subscription.deleted" => {
            let sub_id = obj.get("id").and_then(|v| v.as_str()).unwrap_or("");
            let cust = obj.get("customer").and_then(|v| v.as_str()).unwrap_or("cus_test");
            let status = if event_type == "customer.subscription.deleted" {
                "canceled"
            } else {
                obj.get("status").and_then(|v| v.as_str()).unwrap_or("active")
            };
            let norm_status = match status {
                "active" | "trialing" | "past_due" | "canceled" => status,
                _ => "past_due",
            };
            store.upsert_subscription_from_webhook(
                DEFAULT_USER_ID,
                cust,
                sub_id,
                "pro",
                norm_status,
                500,
                "usd",
                None,
            )?;
        }
        "invoice.payment_failed" => {
            let sub_id = obj.get("subscription").and_then(|v| v.as_str()).unwrap_or("sub_test");
            let cust = obj.get("customer").and_then(|v| v.as_str()).unwrap_or("cus_test");
            store.upsert_subscription_from_webhook(
                DEFAULT_USER_ID,
                cust,
                sub_id,
                "pro",
                "past_due",
                500,
                "usd",
                None,
            )?;
        }
        _ => {}
    }
    Ok(())
}

async fn hosting_webhook(
    State(state): State<CloudState>,
    AxumPath(provider): AxumPath<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    if provider == "github" {
        let secret = std::env::var("GITHUB_WEBHOOK_SECRET").unwrap_or_default();
        let sig = headers
            .get("x-hub-signature-256")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("");
        if !secret.is_empty() && !verify_github_signature(&secret, sig, &body) {
            return Err((StatusCode::UNAUTHORIZED, Json(json!({ "error": "Invalid GitHub signature" }))));
        }
    }
    let delivery_id = headers
        .get("x-github-delivery")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("local");
    let event_name = headers
        .get("x-github-event")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("pull_request");
    let _ = state
        .store
        .record_webhook_event(&provider, delivery_id, event_name);
    Ok(Json(json!({ "received": true })))
}

#[allow(dead_code)]
pub async fn send_transactional_email(
    limiter: &RateLimiter,
    to: &str,
    subject: &str,
    html: &str,
) -> Result<(), String> {
    if !limiter.allow("email", 20, Duration::from_secs(60)) {
        return Err("Email rate limit exceeded".to_string());
    }
    let api_key = std::env::var("RESEND_API_KEY").unwrap_or_default();
    let from = std::env::var("RESEND_FROM_EMAIL").unwrap_or_default();
    if api_key.trim().is_empty() || from.trim().is_empty() {
        return Err("RESEND_API_KEY and RESEND_FROM_EMAIL must be configured in .env.local".to_string());
    }
    let resp = reqwest::Client::new()
        .post("https://api.resend.com/emails")
        .bearer_auth(&api_key)
        .json(&json!({
            "from": from,
            "to": [to],
            "subject": subject,
            "html": html,
        }))
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("Resend API failed ({})", resp.status()));
    }
    Ok(())
}

pub fn spawn_background_jobs(store: Store) {
    tokio::spawn(async move {
        let mut ticker = tokio::time::interval(Duration::from_secs(900));
        loop {
            ticker.tick().await;
            if let Err(err) = run_pr_sync_cycle(&store).await {
                store.record_job_dead_letter("background_pr_poller", &err);
            }
        }
    });
}

async fn run_pr_sync_cycle(store: &Store) -> Result<(), String> {
    let (_, repos) = store.list_repos(DEFAULT_USER_ID, None)?;
    let accounts = store.list_hosting_accounts(DEFAULT_USER_ID)?;
    if accounts.is_empty() {
        return Ok(());
    }
    let first_secret = store.get_hosting_account_secret(DEFAULT_USER_ID, &accounts[0].id)?;
    for repo in repos.into_iter().take(5) {
        if let Some(ref remote) = repo.remote_url {
            if let Ok((Some(prs), etag)) =
                crate::hosting::fetch_pull_requests(&first_secret, &repo.id, remote, None).await
            {
                let _ = store.upsert_pull_requests(
                    DEFAULT_USER_ID,
                    &repo.id,
                    Some(&first_secret.id),
                    &prs,
                    etag.as_deref(),
                );
            }
        }
    }
    Ok(())
}
