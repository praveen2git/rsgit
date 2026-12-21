use axum::{
    extract::{Request, State},
    http::{header, HeaderMap, StatusCode},
    middleware::Next,
    response::{IntoResponse, Response},
    Json,
};
use serde_json::json;

#[derive(Clone)]
pub struct AuthConfig {
    pub token: String,
    pub port: u16,
}

impl AuthConfig {
    pub fn new(port: u16) -> Self {
        let token = format!("{}{}", uuid::Uuid::new_v4().simple(), uuid::Uuid::new_v4().simple());
        Self { token, port }
    }

    pub fn verify_host_and_origin(&self, headers: &HeaderMap) -> Result<(), StatusCode> {
        let host = headers
            .get(header::HOST)
            .and_then(|v| v.to_str().ok())
            .ok_or(StatusCode::FORBIDDEN)?;

        let allowed_hosts = [
            format!("127.0.0.1:{}", self.port),
            format!("localhost:{}", self.port),
        ];
        if !allowed_hosts.iter().any(|h| h == host) {
            return Err(StatusCode::FORBIDDEN);
        }

        if let Some(origin) = headers.get(header::ORIGIN).and_then(|v| v.to_str().ok()) {
            let allowed_origins = [
                format!("http://127.0.0.1:{}", self.port),
                format!("http://localhost:{}", self.port),
            ];
            if !allowed_origins.iter().any(|o| o == origin) {
                return Err(StatusCode::FORBIDDEN);
            }
        }

        Ok(())
    }

    pub fn verify_bearer(&self, candidate: &str) -> bool {
        constant_time_eq(self.token.as_bytes(), candidate.as_bytes())
    }
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

pub async fn require_local_host(
    State(auth): State<AuthConfig>,
    req: Request,
    next: Next,
) -> Response {
    if let Err(code) = auth.verify_host_and_origin(req.headers()) {
        return (code, Json(json!({ "error": "Forbidden host or origin" }))).into_response();
    }
    next.run(req).await
}

pub async fn require_api_auth(
    State(auth): State<AuthConfig>,
    req: Request,
    next: Next,
) -> Response {
    if let Err(code) = auth.verify_host_and_origin(req.headers()) {
        return (code, Json(json!({ "error": "Forbidden host or origin" }))).into_response();
    }

    // WebSocket upgrade passes token via Sec-WebSocket-Protocol: bearer, <token>
    let is_ws_upgrade = req
        .headers()
        .get(header::UPGRADE)
        .and_then(|v| v.to_str().ok())
        .map(|v| v.eq_ignore_ascii_case("websocket"))
        .unwrap_or(false);

    if is_ws_upgrade {
        if let Some(proto_hdr) = req
            .headers()
            .get("sec-websocket-protocol")
            .and_then(|v| v.to_str().ok())
        {
            let parts: Vec<&str> = proto_hdr.split(',').map(|s| s.trim()).collect();
            if parts.len() >= 2 && parts[0] == "bearer" && auth.verify_bearer(parts[1]) {
                return next.run(req).await;
            }
        }
        return (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "Unauthorized WebSocket token" })),
        )
            .into_response();
    }

    let provided = req
        .headers()
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "));

    match provided {
        Some(tok) if auth.verify_bearer(tok) => next.run(req).await,
        _ => (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "Missing or invalid session bearer token" })),
        )
            .into_response(),
    }
}
