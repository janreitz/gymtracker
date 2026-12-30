use std::sync::atomic::Ordering::Relaxed;

use argon2::password_hash::rand_core::OsRng;
use argon2::{PasswordHash, PasswordHasher, PasswordVerifier};
use axum::response::IntoResponse;
use axum::{
    Json, Router,
    extract::{Request, State},
    http::{HeaderValue, StatusCode},
    middleware::Next,
    response::Response,
    routing::{get, patch, post},
};
use password_hash::rand_core::RngCore;
use sha2::Digest;
use sqlx::error::ErrorKind;
use std::collections::HashMap;
use std::fmt::Write;

fn to_hex(bytes: &[u8]) -> String {
    let mut hex = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        write!(hex, "{byte:02x}").unwrap();
    }
    hex
}

async fn log_request(mut req: Request, next: Next) -> Response {
    static REQUEST_COUNTER: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

    let id = REQUEST_COUNTER.fetch_add(1, Relaxed);
    req.headers_mut().insert(
        "x-request-id",
        HeaderValue::from_str(&id.to_string()).unwrap(),
    );

    let tic = std::time::Instant::now();
    println!("[{}] {} -> {}", id, req.method().as_str(), req.uri().path());

    let mut response = next.run(req).await;
    response.headers_mut().insert(
        "x-request-id",
        HeaderValue::from_str(&id.to_string()).unwrap(),
    );

    let latency = tic.elapsed();
    println!(
        "[{}] took {} us Status: {}",
        id,
        latency.as_micros(),
        response.status().as_str()
    );

    response
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let db_url = std::env::var("DATABASE_URL")?;
    let pool = sqlx::PgPool::connect(&db_url).await?;
    sqlx::migrate!().run(&pool).await?;

    let logging = axum::middleware::from_fn(log_request);
    let app = Router::new()
        .route("/health", get(health))
        .route("/auth/register", post(register))
        .route("/auth/login", post(login))
        .route("/auth/logout", post(logout))
        .route("/auth/me", get(auth_me))
        .route("/exercises", get(list_exercises).post(create_exercise))
        .route(
            "/exercises/{id}",
            get(get_exercise)
                .patch(patch_exercise)
                .delete(delete_exercise),
        )
        .route("/exercises/{id}/merge", post(merge_exercise))
        .route(
            "/session-templates",
            get(list_session_templates).post(create_session_template),
        )
        .route(
            "/session-templates/{id}",
            get(get_session_template)
                .patch(patch_session_template)
                .delete(delete_session_template),
        )
        .route(
            "/session-templates/{id}/collaborators",
            get(list_template_collaborators).post(create_template_collaborator),
        )
        .route(
            "/session-templates/{id}/collaborators/{user_id}",
            patch(patch_template_collaborator).delete(delete_template_collaborator),
        )
        .route("/sessions", get(list_sessions).post(create_session))
        .route(
            "/sessions/{id}",
            get(get_session).patch(patch_session).delete(delete_session),
        )
        .route("/sessions/{id}/complete", post(complete_session))
        .route(
            "/sessions/{id}/exercises",
            get(list_logged_exercises).post(create_logged_exercise),
        )
        .route(
            "/sessions/{id}/exercises/{eid}",
            patch(patch_logged_exercise).delete(delete_logged_exercise),
        )
        .route(
            "/sessions/{id}/exercises/{eid}/sets",
            get(list_logged_sets).post(create_logged_set),
        )
        .route(
            "/sessions/{id}/exercises/{eid}/sets/{sid}",
            patch(patch_logged_set).delete(delete_logged_set),
        )
        .route(
            "/sessions/{id}/collaborators",
            get(list_session_collaborators).post(create_session_collaborator),
        )
        .route(
            "/sessions/{id}/collaborators/{user_id}",
            patch(patch_session_collaborator).delete(delete_session_collaborator),
        )
        .route(
            "/sessions/{id}/cardio",
            get(get_cardio_detail).patch(patch_cardio_detail),
        )
        .route(
            "/sessions/{id}/gps-points",
            get(list_gps_points).post(create_gps_points),
        )
        .route(
            "/sessions/{id}/heart-rate-samples",
            get(list_heart_rate_samples).post(create_heart_rate_samples),
        )
        .layer(logging)
        .with_state(pool);

    let listener = tokio::net::TcpListener::bind("0.0.0.0:3000").await.unwrap();
    println!("listening on {}", listener.local_addr().unwrap());
    axum::serve(listener, app).await.unwrap();
    Ok(())
}

async fn health() -> &'static str {
    "ok"
}

#[derive(serde::Deserialize)]
struct RegisterRequest {
    email: String,
    password: String,
    display_name: String,
}
async fn register(
    State(pool): State<sqlx::PgPool>,

    Json(body): Json<RegisterRequest>,
) -> Result<StatusCode, (StatusCode, String)> {
    // 1. hash body.password with Argon2 (needs a random SaltString)
    let salt = argon2::password_hash::SaltString::generate(&mut OsRng);
    let password_hash = argon2::Argon2::default()
        .hash_password(body.password.as_bytes(), &salt)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .to_string();

    // 2. insert into 'users'
    sqlx::query!(
        "INSERT INTO users (email, display_name, password_hash) VALUES ($1, $2, $3)",
        body.email,
        body.display_name,
        password_hash
    )
    .execute(&pool)
    .await
    .map_err(|e| match e {
        sqlx::Error::Database(db_err) if db_err.kind() == ErrorKind::UniqueViolation => (
            StatusCode::CONFLICT,
            format!("User with email {} already exists", body.email),
        ),
        e => (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()),
    })?;

    Ok(StatusCode::CREATED)
}

#[derive(serde::Deserialize)]
struct LoginRequest {
    email: String,
    password: String,
}

async fn login(
    State(pool): State<sqlx::PgPool>,
    Json(body): Json<LoginRequest>,
) -> Result<Response, (StatusCode, String)> {
    let user = sqlx::query!(
        "SELECT id, password_hash From users Where email = $1",
        body.email
    )
    .fetch_optional(&pool)
    .await
    .map_err(|e| {
        println!(
            "DB error on login attempt for user: {} '{}'",
            body.email,
            e
        );
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            "Database error?".to_string(),
        )
    })?
    .ok_or((
        StatusCode::UNAUTHORIZED,
        "invalid email or password".to_string(),
    ))?;

    let parsed_hash = PasswordHash::new(&user.password_hash).map_err(|e| {
        println!(
            "PasswordHash error for user {} {}",
            body.email,
            e
        );
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            "This seems like it's our fault, something went wrong during password_hash storage"
                .to_string(),
        )
    })?;

    argon2::Argon2::default()
        .verify_password(body.password.as_bytes(), &parsed_hash)
        .map_err(|e| {
            println!(
                "Failed login attempt for user: {} {}",
                body.email,
                e
            );
            (
                StatusCode::UNAUTHORIZED,
                "invalid email or password".to_string(),
            )
        })?;

    let mut token_bytes = [0u8; 32];
    OsRng.fill_bytes(&mut token_bytes);
    let token = to_hex(&token_bytes);
    let token_hash = to_hex(&sha2::Sha256::digest(token.as_bytes()));

    let max_age = std::time::Duration::from_hours(24 * 30);
    let expires_at = time::OffsetDateTime::now_utc() + max_age;

    sqlx::query!(
        "INSERT INTO auth_sessions (user_id, token_hash, expires_at) VALUES ($1, $2, $3)",
        user.id,
        token_hash,
        expires_at,
    )
    .execute(&pool)
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    let cookie = format!(
        "token={}; HttpOnly; Path=/; Max-Age={}; SameSite=Lax",
        token,
        max_age.as_secs()
    );

    let mut response = StatusCode::OK.into_response();
    response.headers_mut().insert(
        axum::http::header::SET_COOKIE,
        HeaderValue::from_str(&cookie).unwrap(),
    );

    Ok(response)
}

fn parse_token(cookie: &str) -> Option<&str> {
    for element in cookie.split(';') {
        if !element.starts_with("token=") {
            continue;
        }
        return Some(&element[6..]);
    }
    None
}

fn get_token_hash_from_headers(header: &axum::http::HeaderMap) -> Option<String> {
    let cookie = header.get(axum::http::header::COOKIE)?;

    let cookie_str = cookie
        .to_str()
        .inspect_err(|e| println!("Error during cookie to string conversion: {}", e))
        .ok()?;

    let token = parse_token(cookie_str)?;

    Some(to_hex(&sha2::Sha256::digest(token.as_bytes())))
}

struct CurrentUser {
    id: uuid::Uuid,
    email: String,
    display_name: String,
}

impl axum::extract::FromRequestParts<sqlx::PgPool> for CurrentUser {
    type Rejection = (StatusCode, String);

    async fn from_request_parts(
        parts: &mut axum::http::request::Parts,
        pool: &sqlx::PgPool,
    ) -> Result<Self, Self::Rejection> {
        let token_hash = get_token_hash_from_headers(&parts.headers)
            .ok_or((StatusCode::UNAUTHORIZED, "not authenticated".to_string()))?;

        let user = sqlx::query!(
            "
            SELECT users.id, users.email, users.display_name
            FROM auth_sessions
            JOIN users ON users.id = auth_sessions.user_id
            WHERE auth_sessions.token_hash = $1 AND auth_sessions.expires_at > now()
        ",
            token_hash
        )
        .fetch_optional(pool)
        .await
        .map_err(|e| {
            println!("DB error while authenticating request: {}", e);
            (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
        })?
        .ok_or((StatusCode::UNAUTHORIZED, "not authenticated".to_string()))?;

        Ok(CurrentUser {
            id: user.id,
            email: user.email,
            display_name: user.display_name,
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum AccessLevel {
    Viewer,
    Editor,
    Owner,
}

fn parse_role(role: &str) -> AccessLevel {
    match role {
        "owner" => AccessLevel::Owner,
        "editor" => AccessLevel::Editor,
        _ => AccessLevel::Viewer,
    }
}

async fn session_access_level(
    pool: &sqlx::PgPool,
    session_id: uuid::Uuid,
    user_id: uuid::Uuid,
) -> Result<Option<AccessLevel>, sqlx::Error> {
    let row = sqlx::query!(
        "SELECT CASE WHEN workout_sessions.owner_id = $2 THEN 'owner'
                     ELSE session_collaborators.role END AS \"access!\"
         FROM workout_sessions
         LEFT JOIN session_collaborators
             ON session_collaborators.session_id = workout_sessions.id
             AND session_collaborators.user_id = $2
         WHERE workout_sessions.id = $1
           AND (workout_sessions.owner_id = $2 OR session_collaborators.user_id = $2)",
        session_id,
        user_id
    )
    .fetch_optional(pool)
    .await?;

    Ok(row.map(|r| parse_role(&r.access)))
}

async fn require_session_access(
    pool: &sqlx::PgPool,
    session_id: uuid::Uuid,
    user_id: uuid::Uuid,
    minimum: AccessLevel,
) -> Result<(), (StatusCode, String)> {
    let level = session_access_level(pool, session_id, user_id)
        .await
        .map_err(|e| {
            println!("DB error checking session access: {}", e);
            (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
        })?;

    match level {
        None => Err((StatusCode::NOT_FOUND, "session not found".to_string())),
        Some(level) if level < minimum => Err((
            StatusCode::FORBIDDEN,
            "insufficient permissions".to_string(),
        )),
        Some(_) => Ok(()),
    }
}

async fn template_access_level(
    pool: &sqlx::PgPool,
    template_id: uuid::Uuid,
    user_id: uuid::Uuid,
) -> Result<Option<AccessLevel>, sqlx::Error> {
    let row = sqlx::query!(
        "SELECT CASE WHEN session_templates.owner_id = $2 THEN 'owner'
                     ELSE template_collaborators.role END AS \"access!\"
         FROM session_templates
         LEFT JOIN template_collaborators
             ON template_collaborators.template_id = session_templates.id
             AND template_collaborators.user_id = $2
         WHERE session_templates.id = $1
           AND (session_templates.owner_id = $2 OR template_collaborators.user_id = $2)",
        template_id,
        user_id
    )
    .fetch_optional(pool)
    .await?;

    Ok(row.map(|r| parse_role(&r.access)))
}

async fn require_template_access(
    pool: &sqlx::PgPool,
    template_id: uuid::Uuid,
    user_id: uuid::Uuid,
    minimum: AccessLevel,
) -> Result<(), (StatusCode, String)> {
    let level = template_access_level(pool, template_id, user_id)
        .await
        .map_err(|e| {
            println!("DB error checking template access: {}", e);
            (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
        })?;

    match level {
        None => Err((
            StatusCode::NOT_FOUND,
            "session template not found".to_string(),
        )),
        Some(level) if level < minimum => Err((
            StatusCode::FORBIDDEN,
            "insufficient permissions".to_string(),
        )),
        Some(_) => Ok(()),
    }
}

#[derive(serde::Serialize)]
struct AuthMeResponse {
    id: String,
    email: String,
    display_name: String,
}

async fn auth_me(user: CurrentUser) -> Json<AuthMeResponse> {
    Json(AuthMeResponse {
        id: user.id.to_string(),
        email: user.email,
        display_name: user.display_name,
    })
}

async fn logout(
    State(pool): State<sqlx::PgPool>,
    headers: axum::http::HeaderMap,
) -> Result<Response, (StatusCode, String)> {
    if let Some(token_hash) = get_token_hash_from_headers(&headers) {
        sqlx::query!(
            "DELETE FROM auth_sessions WHERE token_hash = $1",
            token_hash
        )
        .execute(&pool)
        .await
        .map_err(|e| {
            println!("DB Error on logout: {}", e);
            (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
        })?;
    }

    let cookie = "token=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax";

    let mut response = StatusCode::NO_CONTENT.into_response();
    response.headers_mut().insert(
        axum::http::header::SET_COOKIE,
        HeaderValue::from_str(cookie).unwrap(),
    );

    Ok(response)
}

#[derive(serde::Serialize)]
struct ExerciseResponse {
    id: uuid::Uuid,
    name: String,
    aliases: Vec<String>,
    notes: Option<String>,
    tags: Vec<String>,
    kind: String,
    #[serde(with = "time::serde::rfc3339")]
    created_at: time::OffsetDateTime,
    #[serde(with = "time::serde::rfc3339")]
    last_edited_at: time::OffsetDateTime,
}

async fn list_exercises(
    State(pool): State<sqlx::PgPool>,
    user: CurrentUser,
) -> Result<Json<Vec<ExerciseResponse>>, (StatusCode, String)> {
    let exercises = sqlx::query_as!(
        ExerciseResponse,
        "SELECT id, name, aliases, notes, tags, kind, created_at, last_edited_at
         FROM exercises WHERE owner_id = $1 ORDER BY name",
        user.id
    )
    .fetch_all(&pool)
    .await
    .map_err(|e| {
        println!("DB error on GET /exercises: {}", e);
        (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
    })?;

    Ok(Json(exercises))
}

#[derive(serde::Deserialize)]
struct CreateExerciseRequest {
    name: String,
    #[serde(default)]
    aliases: Vec<String>,
    notes: Option<String>,
    #[serde(default)]
    tags: Vec<String>,
}

async fn create_exercise(
    State(pool): State<sqlx::PgPool>,
    user: CurrentUser,
    Json(body): Json<CreateExerciseRequest>,
) -> Result<(StatusCode, Json<ExerciseResponse>), (StatusCode, String)> {
    let exercise = sqlx::query_as!(
        ExerciseResponse,
        "INSERT INTO exercises (owner_id, name, aliases, notes, tags, created_by, last_edited_by)
         VALUES ($1, $2, $3, $4, $5, $1, $1)
         RETURNING id, name, aliases, notes, tags, kind, created_at, last_edited_at",
        user.id,
        body.name,
        &body.aliases,
        body.notes,
        &body.tags,
    )
    .fetch_one(&pool)
    .await
    .map_err(|e| {
        println!("DB error on POST /exercises: {}", e);
        (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
    })?;

    Ok((StatusCode::CREATED, Json(exercise)))
}

async fn get_exercise(
    State(pool): State<sqlx::PgPool>,
    user: CurrentUser,
    axum::extract::Path(id): axum::extract::Path<uuid::Uuid>,
) -> Result<Json<ExerciseResponse>, (StatusCode, String)> {
    let exercise = sqlx::query_as!(
        ExerciseResponse,
        "SELECT id, name, aliases, notes, tags, kind, created_at, last_edited_at
         FROM exercises WHERE id = $1 AND owner_id = $2",
        id,
        user.id
    )
    .fetch_optional(&pool)
    .await
    .map_err(|e| {
        println!("DB error on GET /exercises/:id: {}", e);
        (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
    })?
    .ok_or((StatusCode::NOT_FOUND, "exercise not found".to_string()))?;

    Ok(Json(exercise))
}

#[derive(serde::Deserialize)]
struct PatchExerciseRequest {
    name: Option<String>,
    aliases: Option<Vec<String>>,
    notes: Option<String>,
    tags: Option<Vec<String>>,
    // 'strength', 'cardio', or 'mixed' - see the exercises.kind migration.
    kind: Option<String>,
}

async fn patch_exercise(
    State(pool): State<sqlx::PgPool>,
    user: CurrentUser,
    axum::extract::Path(id): axum::extract::Path<uuid::Uuid>,
    Json(body): Json<PatchExerciseRequest>,
) -> Result<Json<ExerciseResponse>, (StatusCode, String)> {
    let exercise = sqlx::query_as!(
        ExerciseResponse,
        "UPDATE exercises
         SET name = COALESCE($3, name),
             aliases = COALESCE($4, aliases),
             notes = COALESCE($5, notes),
             tags = COALESCE($6, tags),
             kind = COALESCE($7, kind),
             last_edited_at = now(),
             last_edited_by = $2
         WHERE id = $1 AND owner_id = $2
         RETURNING id, name, aliases, notes, tags, kind, created_at, last_edited_at",
        id,
        user.id,
        body.name,
        body.aliases.as_deref(),
        body.notes,
        body.tags.as_deref(),
        body.kind,
    )
    .fetch_optional(&pool)
    .await
    .map_err(|e| match &e {
        sqlx::Error::Database(db_err) if db_err.kind() == ErrorKind::CheckViolation => (
            StatusCode::BAD_REQUEST,
            "kind must be 'strength', 'cardio', or 'mixed'".to_string(),
        ),
        _ => {
            println!("DB error on PATCH /exercises/:id: {}", e);
            (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
        }
    })?
    .ok_or((StatusCode::NOT_FOUND, "exercise not found".to_string()))?;

    Ok(Json(exercise))
}

async fn delete_exercise(
    State(pool): State<sqlx::PgPool>,
    user: CurrentUser,
    axum::extract::Path(id): axum::extract::Path<uuid::Uuid>,
) -> Result<StatusCode, (StatusCode, String)> {
    let result = sqlx::query!(
        "DELETE FROM exercises WHERE id = $1 AND owner_id = $2",
        id,
        user.id
    )
    .execute(&pool)
    .await
    .map_err(|e| {
        println!("DB error on DELETE /exercises/:id: {}", e);
        (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
    })?;

    if result.rows_affected() == 0 {
        return Err((StatusCode::NOT_FOUND, "exercise not found".to_string()));
    }

    Ok(StatusCode::NO_CONTENT)
}

#[derive(serde::Deserialize)]
struct MergeExerciseRequest {
    into_id: uuid::Uuid,
}

struct MergeableExercise {
    name: String,
    aliases: Vec<String>,
    kind: String,
}

// Ports v1's rename-onto-an-existing-name merge prompt (the frontend
// decides when to call this - see ExerciseDocumentEditor.tsx). `id` is
// consumed: every logged_exercises row pointing at it is repointed at
// `into_id`, its name/aliases fold into into_id's aliases (so a lookup by
// the old name still resolves - see exerciseHelpers.ts), and it's deleted.
// into_id only adopts `id`'s kind if into_id was still unclassified
// ('mixed') - an exercise someone already classified keeps that choice.
async fn merge_exercise(
    State(pool): State<sqlx::PgPool>,
    user: CurrentUser,
    axum::extract::Path(id): axum::extract::Path<uuid::Uuid>,
    Json(body): Json<MergeExerciseRequest>,
) -> Result<Json<ExerciseResponse>, (StatusCode, String)> {
    if id == body.into_id {
        return Err((StatusCode::BAD_REQUEST, "cannot merge an exercise into itself".to_string()));
    }

    let mut tx = pool.begin().await.map_err(|e| {
        println!("DB error starting transaction on POST /exercises/:id/merge: {}", e);
        (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
    })?;

    let source = sqlx::query_as!(
        MergeableExercise,
        "SELECT name, aliases, kind FROM exercises WHERE id = $1 AND owner_id = $2",
        id,
        user.id
    )
    .fetch_optional(&mut *tx)
    .await
    .map_err(|e| {
        println!("DB error reading source exercise on POST /exercises/:id/merge: {}", e);
        (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
    })?
    .ok_or((StatusCode::NOT_FOUND, "exercise not found".to_string()))?;

    let target = sqlx::query_as!(
        MergeableExercise,
        "SELECT name, aliases, kind FROM exercises WHERE id = $1 AND owner_id = $2",
        body.into_id,
        user.id
    )
    .fetch_optional(&mut *tx)
    .await
    .map_err(|e| {
        println!("DB error reading target exercise on POST /exercises/:id/merge: {}", e);
        (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
    })?
    .ok_or((StatusCode::NOT_FOUND, "target exercise not found".to_string()))?;

    let mut merged_aliases = target.aliases;
    merged_aliases.push(source.name);
    merged_aliases.extend(source.aliases);
    merged_aliases.retain(|a| a != &target.name);
    merged_aliases.sort();
    merged_aliases.dedup();

    let merged_kind = if target.kind == "mixed" { source.kind } else { target.kind };

    sqlx::query!(
        "UPDATE logged_exercises SET exercise_id = $1 WHERE exercise_id = $2",
        body.into_id,
        id
    )
    .execute(&mut *tx)
    .await
    .map_err(|e| {
        println!("DB error repointing logged_exercises on POST /exercises/:id/merge: {}", e);
        (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
    })?;

    let merged = sqlx::query_as!(
        ExerciseResponse,
        "UPDATE exercises
         SET aliases = $2, kind = $3, last_edited_at = now(), last_edited_by = $4
         WHERE id = $1
         RETURNING id, name, aliases, notes, tags, kind, created_at, last_edited_at",
        body.into_id,
        &merged_aliases,
        merged_kind,
        user.id,
    )
    .fetch_one(&mut *tx)
    .await
    .map_err(|e| {
        println!("DB error updating target exercise on POST /exercises/:id/merge: {}", e);
        (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
    })?;

    sqlx::query!("DELETE FROM exercises WHERE id = $1", id)
        .execute(&mut *tx)
        .await
        .map_err(|e| {
            println!("DB error deleting source exercise on POST /exercises/:id/merge: {}", e);
            (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
        })?;

    tx.commit().await.map_err(|e| {
        println!("DB error committing POST /exercises/:id/merge: {}", e);
        (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
    })?;

    Ok(Json(merged))
}

#[derive(serde::Serialize)]
struct SessionTemplateResponse {
    id: uuid::Uuid,
    name: String,
    kind: String,
    #[serde(with = "time::serde::rfc3339")]
    created_at: time::OffsetDateTime,
    #[serde(with = "time::serde::rfc3339")]
    last_edited_at: time::OffsetDateTime,
}

async fn list_session_templates(
    State(pool): State<sqlx::PgPool>,
    user: CurrentUser,
) -> Result<Json<Vec<SessionTemplateResponse>>, (StatusCode, String)> {
    let templates = sqlx::query_as!(
        SessionTemplateResponse,
        "SELECT session_templates.id, session_templates.name, session_templates.kind,
                session_templates.created_at, session_templates.last_edited_at
         FROM session_templates
         LEFT JOIN template_collaborators
             ON template_collaborators.template_id = session_templates.id
             AND template_collaborators.user_id = $1
         WHERE session_templates.owner_id = $1 OR template_collaborators.user_id = $1
         ORDER BY session_templates.name",
        user.id
    )
    .fetch_all(&pool)
    .await
    .map_err(|e| {
        println!("DB error on GET /session-templates: {}", e);
        (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
    })?;

    Ok(Json(templates))
}

#[derive(serde::Deserialize)]
struct CreateSessionTemplateRequest {
    name: String,
    kind: Option<String>,
}

async fn create_session_template(
    State(pool): State<sqlx::PgPool>,
    user: CurrentUser,
    Json(body): Json<CreateSessionTemplateRequest>,
) -> Result<(StatusCode, Json<SessionTemplateResponse>), (StatusCode, String)> {
    let kind = body.kind.unwrap_or_else(|| "strength".to_string());

    let template = sqlx::query_as!(
        SessionTemplateResponse,
        "INSERT INTO session_templates (owner_id, name, kind, created_by, last_edited_by)
         VALUES ($1, $2, $3, $1, $1)
         RETURNING id, name, kind, created_at, last_edited_at",
        user.id,
        body.name,
        kind,
    )
    .fetch_one(&pool)
    .await
    .map_err(|e| match &e {
        sqlx::Error::Database(db_err) if db_err.kind() == ErrorKind::CheckViolation => (
            StatusCode::BAD_REQUEST,
            "kind must be 'strength' or 'cardio'".to_string(),
        ),
        _ => {
            println!("DB error on POST /session-templates: {}", e);
            (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
        }
    })?;

    Ok((StatusCode::CREATED, Json(template)))
}

async fn get_session_template(
    State(pool): State<sqlx::PgPool>,
    user: CurrentUser,
    axum::extract::Path(id): axum::extract::Path<uuid::Uuid>,
) -> Result<Json<SessionTemplateResponse>, (StatusCode, String)> {
    require_template_access(&pool, id, user.id, AccessLevel::Viewer).await?;

    let template = sqlx::query_as!(
        SessionTemplateResponse,
        "SELECT id, name, kind, created_at, last_edited_at
         FROM session_templates WHERE id = $1",
        id,
    )
    .fetch_optional(&pool)
    .await
    .map_err(|e| {
        println!("DB error on GET /session-templates/:id: {}", e);
        (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
    })?
    .ok_or((
        StatusCode::NOT_FOUND,
        "session template not found".to_string(),
    ))?;

    Ok(Json(template))
}

#[derive(serde::Deserialize)]
struct PatchSessionTemplateRequest {
    name: Option<String>,
    kind: Option<String>,
}

async fn patch_session_template(
    State(pool): State<sqlx::PgPool>,
    user: CurrentUser,
    axum::extract::Path(id): axum::extract::Path<uuid::Uuid>,
    Json(body): Json<PatchSessionTemplateRequest>,
) -> Result<Json<SessionTemplateResponse>, (StatusCode, String)> {
    require_template_access(&pool, id, user.id, AccessLevel::Editor).await?;

    let template = sqlx::query_as!(
        SessionTemplateResponse,
        "UPDATE session_templates
         SET name = COALESCE($3, name),
             kind = COALESCE($4, kind),
             last_edited_at = now(),
             last_edited_by = $2
         WHERE id = $1
         RETURNING id, name, kind, created_at, last_edited_at",
        id,
        user.id,
        body.name,
        body.kind,
    )
    .fetch_optional(&pool)
    .await
    .map_err(|e| match &e {
        sqlx::Error::Database(db_err) if db_err.kind() == ErrorKind::CheckViolation => (
            StatusCode::BAD_REQUEST,
            "kind must be 'strength' or 'cardio'".to_string(),
        ),
        _ => {
            println!("DB error on PATCH /session-templates/:id: {}", e);
            (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
        }
    })?
    .ok_or((
        StatusCode::NOT_FOUND,
        "session template not found".to_string(),
    ))?;

    Ok(Json(template))
}

async fn delete_session_template(
    State(pool): State<sqlx::PgPool>,
    user: CurrentUser,
    axum::extract::Path(id): axum::extract::Path<uuid::Uuid>,
) -> Result<StatusCode, (StatusCode, String)> {
    require_template_access(&pool, id, user.id, AccessLevel::Owner).await?;

    let result = sqlx::query!("DELETE FROM session_templates WHERE id = $1", id)
        .execute(&pool)
        .await
        .map_err(|e| {
            println!("DB error on DELETE /session-templates/:id: {}", e);
            (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
        })?;

    if result.rows_affected() == 0 {
        return Err((
            StatusCode::NOT_FOUND,
            "session template not found".to_string(),
        ));
    }

    Ok(StatusCode::NO_CONTENT)
}

#[derive(serde::Serialize)]
struct SessionResponse {
    id: uuid::Uuid,
    template_id: Option<uuid::Uuid>,
    kind: String,
    #[serde(with = "time::serde::rfc3339")]
    started_at: time::OffsetDateTime,
    #[serde(with = "time::serde::rfc3339::option")]
    completed_at: Option<time::OffsetDateTime>,
    avg_heart_rate_bpm: Option<i32>,
    max_heart_rate_bpm: Option<i32>,
}

// A session with everything in it, so that opening the app doesn't take a
// request per session and per logged exercise.
#[derive(serde::Serialize)]
struct FullSessionResponse {
    #[serde(flatten)]
    session: SessionResponse,
    exercises: Vec<FullLoggedExerciseResponse>,
    // Only filled in for the owner, like GET /sessions/:id/collaborators.
    collaborators: Vec<CollaboratorResponse>,
}

#[derive(serde::Serialize)]
struct FullLoggedExerciseResponse {
    #[serde(flatten)]
    exercise: LoggedExerciseResponse,
    sets: Vec<LoggedSetResponse>,
}

// Takes three queries however many sessions there are. Doesn't check access:
// `sessions` must be ones the user may see.
async fn fill_sessions(
    pool: &sqlx::PgPool,
    user_id: uuid::Uuid,
    sessions: Vec<SessionResponse>,
) -> Result<Vec<FullSessionResponse>, (StatusCode, String)> {
    let db_error = |e: sqlx::Error| {
        println!("DB error filling sessions: {}", e);
        (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
    };
    let ids: Vec<uuid::Uuid> = sessions.iter().map(|s| s.id).collect();

    let mut sets: HashMap<uuid::Uuid, Vec<LoggedSetResponse>> = HashMap::new();
    for row in sqlx::query!(
        "SELECT logged_sets.logged_exercise_id, logged_sets.id, logged_sets.position,
                logged_sets.logged_at, logged_sets.logged_by, logged_sets.performed_by,
                logged_sets.weight_kg, logged_sets.weight_display_unit, logged_sets.reps,
                logged_sets.duration_seconds, logged_sets.duration_display_unit,
                logged_sets.distance_meters, logged_sets.distance_display_unit,
                logged_sets.notes
         FROM logged_sets
         JOIN logged_exercises ON logged_exercises.id = logged_sets.logged_exercise_id
         WHERE logged_exercises.session_id = ANY($1)
         ORDER BY logged_sets.position, logged_sets.id",
        &ids
    )
    .fetch_all(pool)
    .await
    .map_err(db_error)?
    {
        sets.entry(row.logged_exercise_id)
            .or_default()
            .push(LoggedSetResponse {
                id: row.id,
                position: row.position,
                logged_at: row.logged_at,
                logged_by: row.logged_by,
                performed_by: row.performed_by,
                weight_kg: row.weight_kg,
                weight_display_unit: row.weight_display_unit,
                reps: row.reps,
                duration_seconds: row.duration_seconds,
                duration_display_unit: row.duration_display_unit,
                distance_meters: row.distance_meters,
                distance_display_unit: row.distance_display_unit,
                notes: row.notes,
            });
    }

    let mut exercises: HashMap<uuid::Uuid, Vec<FullLoggedExerciseResponse>> = HashMap::new();
    for row in sqlx::query!(
        "SELECT logged_exercises.id, logged_exercises.session_id AS \"session_id!\",
                logged_exercises.exercise_id, exercises.name AS exercise_name,
                logged_exercises.position
         FROM logged_exercises
         JOIN exercises ON exercises.id = logged_exercises.exercise_id
         WHERE logged_exercises.session_id = ANY($1)
         ORDER BY logged_exercises.position, logged_exercises.id",
        &ids
    )
    .fetch_all(pool)
    .await
    .map_err(db_error)?
    {
        exercises
            .entry(row.session_id)
            .or_default()
            .push(FullLoggedExerciseResponse {
                sets: sets.remove(&row.id).unwrap_or_default(),
                exercise: LoggedExerciseResponse {
                    id: row.id,
                    exercise_id: row.exercise_id,
                    exercise_name: row.exercise_name,
                    position: row.position,
                },
            });
    }

    let mut collaborators: HashMap<uuid::Uuid, Vec<CollaboratorResponse>> = HashMap::new();
    for row in sqlx::query!(
        "SELECT session_collaborators.session_id, users.id AS user_id, users.email,
                users.display_name, session_collaborators.role, session_collaborators.invited_at
         FROM session_collaborators
         JOIN users ON users.id = session_collaborators.user_id
         JOIN workout_sessions ON workout_sessions.id = session_collaborators.session_id
         WHERE session_collaborators.session_id = ANY($1) AND workout_sessions.owner_id = $2
         ORDER BY session_collaborators.invited_at",
        &ids,
        user_id
    )
    .fetch_all(pool)
    .await
    .map_err(db_error)?
    {
        collaborators
            .entry(row.session_id)
            .or_default()
            .push(CollaboratorResponse {
                user_id: row.user_id,
                email: row.email,
                display_name: row.display_name,
                role: row.role,
                invited_at: row.invited_at,
            });
    }

    Ok(sessions
        .into_iter()
        .map(|session| FullSessionResponse {
            exercises: exercises.remove(&session.id).unwrap_or_default(),
            collaborators: collaborators.remove(&session.id).unwrap_or_default(),
            session,
        })
        .collect())
}

async fn fill_session(
    pool: &sqlx::PgPool,
    user_id: uuid::Uuid,
    session: SessionResponse,
) -> Result<Json<FullSessionResponse>, (StatusCode, String)> {
    let mut filled = fill_sessions(pool, user_id, vec![session]).await?;
    Ok(Json(filled.remove(0)))
}

async fn list_sessions(
    State(pool): State<sqlx::PgPool>,
    user: CurrentUser,
) -> Result<Json<Vec<FullSessionResponse>>, (StatusCode, String)> {
    let sessions = sqlx::query_as!(
        SessionResponse,
        "SELECT workout_sessions.id, workout_sessions.template_id, workout_sessions.kind,
                workout_sessions.started_at, workout_sessions.completed_at,
                workout_sessions.avg_heart_rate_bpm, workout_sessions.max_heart_rate_bpm
         FROM workout_sessions
         LEFT JOIN session_collaborators
             ON session_collaborators.session_id = workout_sessions.id
             AND session_collaborators.user_id = $1
         WHERE workout_sessions.owner_id = $1 OR session_collaborators.user_id = $1
         ORDER BY workout_sessions.started_at DESC",
        user.id
    )
    .fetch_all(&pool)
    .await
    .map_err(|e| {
        println!("DB error on GET /sessions: {}", e);
        (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
    })?;

    Ok(Json(fill_sessions(&pool, user.id, sessions).await?))
}

#[derive(serde::Deserialize)]
struct CreateSessionRequest {
    template_id: Option<uuid::Uuid>,
    kind: Option<String>,
}

async fn create_session(
    State(pool): State<sqlx::PgPool>,
    user: CurrentUser,
    Json(body): Json<CreateSessionRequest>,
) -> Result<(StatusCode, Json<FullSessionResponse>), (StatusCode, String)> {
    if let Some(template_id) = body.template_id {
        require_template_access(&pool, template_id, user.id, AccessLevel::Viewer).await?;
    }

    // An explicit body.kind always wins; otherwise a session started from a
    // template inherits that template's kind (a cardio template shouldn't
    // require the caller to separately remember to pass kind=cardio).
    let kind = match body.kind {
        Some(kind) => kind,
        None => match body.template_id {
            Some(template_id) => sqlx::query_scalar!(
                "SELECT kind FROM session_templates WHERE id = $1",
                template_id
            )
            .fetch_one(&pool)
            .await
            .map_err(|e| {
                println!("DB error looking up template kind: {}", e);
                (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
            })?,
            None => "strength".to_string(),
        },
    };

    let mut tx = pool.begin().await.map_err(|e| {
        println!("DB error starting transaction on POST /sessions: {}", e);
        (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
    })?;

    let session = sqlx::query_as!(
        SessionResponse,
        "INSERT INTO workout_sessions (owner_id, template_id, kind, created_by, last_edited_by)
         VALUES ($1, $2, $3, $1, $1)
         RETURNING id, template_id, kind, started_at, completed_at,
                   avg_heart_rate_bpm, max_heart_rate_bpm",
        user.id,
        body.template_id,
        kind,
    )
    .fetch_one(&mut *tx)
    .await
    .map_err(|e| match &e {
        sqlx::Error::Database(db_err) if db_err.kind() == ErrorKind::CheckViolation => (
            StatusCode::BAD_REQUEST,
            "kind must be 'strength' or 'cardio'".to_string(),
        ),
        _ => {
            println!("DB error on POST /sessions: {}", e);
            (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
        }
    })?;

    // Cardio sessions always have a matching cardio_sessions detail row, created here so
    // /sessions/:id/cardio and the gps/heart-rate endpoints never have to upsert on first write.
    if session.kind == "cardio" {
        sqlx::query!(
            "INSERT INTO cardio_sessions (session_id) VALUES ($1)",
            session.id
        )
        .execute(&mut *tx)
        .await
        .map_err(|e| {
            println!("DB error creating cardio_sessions row: {}", e);
            (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
        })?;
    }

    tx.commit().await.map_err(|e| {
        println!("DB error committing transaction on POST /sessions: {}", e);
        (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
    })?;

    Ok((
        StatusCode::CREATED,
        fill_session(&pool, user.id, session).await?,
    ))
}

async fn get_session(
    State(pool): State<sqlx::PgPool>,
    user: CurrentUser,
    axum::extract::Path(id): axum::extract::Path<uuid::Uuid>,
) -> Result<Json<FullSessionResponse>, (StatusCode, String)> {
    require_session_access(&pool, id, user.id, AccessLevel::Viewer).await?;

    let session = sqlx::query_as!(
        SessionResponse,
        "SELECT id, template_id, kind, started_at, completed_at,
                avg_heart_rate_bpm, max_heart_rate_bpm
         FROM workout_sessions WHERE id = $1",
        id,
    )
    .fetch_optional(&pool)
    .await
    .map_err(|e| {
        println!("DB error on GET /sessions/:id: {}", e);
        (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
    })?
    .ok_or((StatusCode::NOT_FOUND, "session not found".to_string()))?;

    fill_session(&pool, user.id, session).await
}

#[derive(serde::Deserialize)]
struct PatchSessionRequest {
    kind: Option<String>,
    #[serde(default, with = "time::serde::rfc3339::option")]
    started_at: Option<time::OffsetDateTime>,
    // Settable directly (rather than only via POST /complete, which always
    // uses now()) so historical data - e.g. the legacy-backup importer - can
    // backdate a session's completion instead of every import landing on
    // the import timestamp.
    #[serde(default, with = "time::serde::rfc3339::option")]
    completed_at: Option<time::OffsetDateTime>,
}

async fn patch_session(
    State(pool): State<sqlx::PgPool>,
    user: CurrentUser,
    axum::extract::Path(id): axum::extract::Path<uuid::Uuid>,
    Json(body): Json<PatchSessionRequest>,
) -> Result<Json<FullSessionResponse>, (StatusCode, String)> {
    require_session_access(&pool, id, user.id, AccessLevel::Editor).await?;

    let mut tx = pool.begin().await.map_err(|e| {
        println!("DB error starting transaction on PATCH /sessions/:id: {}", e);
        (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
    })?;

    // A retroactive backdate (moving started_at) shifts completed_at and
    // every logged set under this session by the same delta, rather than
    // overwriting them to one timestamp - sets made minutes apart during a
    // live session keep that same relative spacing once the whole session
    // is moved to an earlier date. An explicit completed_at in the body
    // still wins outright.
    let existing = sqlx::query!(
        "SELECT started_at, completed_at FROM workout_sessions WHERE id = $1",
        id
    )
    .fetch_optional(&mut *tx)
    .await
    .map_err(|e| {
        println!("DB error reading session on PATCH /sessions/:id: {}", e);
        (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
    })?
    .ok_or((StatusCode::NOT_FOUND, "session not found".to_string()))?;

    let delta = body
        .started_at
        .map(|new_started_at| new_started_at - existing.started_at);
    let new_completed_at = match body.completed_at {
        Some(c) => Some(c),
        None => match delta {
            Some(d) => existing.completed_at.map(|c| c + d),
            None => existing.completed_at,
        },
    };

    let session = sqlx::query_as!(
        SessionResponse,
        "UPDATE workout_sessions
         SET kind = COALESCE($3, kind),
             started_at = COALESCE($4, started_at),
             completed_at = $5,
             last_edited_at = now(),
             last_edited_by = $2
         WHERE id = $1
         RETURNING id, template_id, kind, started_at, completed_at,
                   avg_heart_rate_bpm, max_heart_rate_bpm",
        id,
        user.id,
        body.kind,
        body.started_at,
        new_completed_at,
    )
    .fetch_one(&mut *tx)
    .await
    .map_err(|e| match &e {
        sqlx::Error::Database(db_err) if db_err.kind() == ErrorKind::CheckViolation => (
            StatusCode::BAD_REQUEST,
            "kind must be 'strength' or 'cardio'".to_string(),
        ),
        _ => {
            println!("DB error on PATCH /sessions/:id: {}", e);
            (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
        }
    })?;

    if let Some(d) = delta {
        // sqlx's query! macro binds INTERVAL params as PgInterval, not
        // time::Duration (the latter only has a manual Encode impl for
        // ad-hoc .bind() calls, not the macro's compile-time type checking).
        let interval = sqlx::postgres::types::PgInterval::try_from(d).map_err(|e| {
            println!("Error converting delta to PgInterval on PATCH /sessions/:id: {}", e);
            (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
        })?;
        sqlx::query!(
            "UPDATE logged_sets
             SET logged_at = logged_at + $2
             FROM logged_exercises
             WHERE logged_sets.logged_exercise_id = logged_exercises.id
               AND logged_exercises.session_id = $1",
            id,
            interval,
        )
        .execute(&mut *tx)
        .await
        .map_err(|e| {
            println!("DB error shifting logged_sets on PATCH /sessions/:id: {}", e);
            (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
        })?;
    }

    if session.kind == "cardio" {
        sqlx::query!(
            "INSERT INTO cardio_sessions (session_id) VALUES ($1) ON CONFLICT (session_id) DO NOTHING",
            session.id
        )
        .execute(&mut *tx)
        .await
        .map_err(|e| {
            println!("DB error ensuring cardio_sessions row on PATCH /sessions/:id: {}", e);
            (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
        })?;
    }

    tx.commit().await.map_err(|e| {
        println!("DB error committing PATCH /sessions/:id: {}", e);
        (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
    })?;

    fill_session(&pool, user.id, session).await
}

async fn delete_session(
    State(pool): State<sqlx::PgPool>,
    user: CurrentUser,
    axum::extract::Path(id): axum::extract::Path<uuid::Uuid>,
) -> Result<StatusCode, (StatusCode, String)> {
    require_session_access(&pool, id, user.id, AccessLevel::Owner).await?;

    let result = sqlx::query!("DELETE FROM workout_sessions WHERE id = $1", id)
        .execute(&pool)
        .await
        .map_err(|e| {
            println!("DB error on DELETE /sessions/:id: {}", e);
            (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
        })?;

    if result.rows_affected() == 0 {
        return Err((StatusCode::NOT_FOUND, "session not found".to_string()));
    }

    Ok(StatusCode::NO_CONTENT)
}

async fn complete_session(
    State(pool): State<sqlx::PgPool>,
    user: CurrentUser,
    axum::extract::Path(id): axum::extract::Path<uuid::Uuid>,
) -> Result<Json<FullSessionResponse>, (StatusCode, String)> {
    require_session_access(&pool, id, user.id, AccessLevel::Editor).await?;

    // completed_at lands on the last set actually logged, not on whenever
    // this request happens to arrive - pressing "Done" an hour (or a day)
    // after actually finishing in the gym shouldn't inflate the session's
    // duration, and this is what the heatmap's time-weighted day coloring
    // (classifyDayActivity) ultimately depends on. Falls back to now() for
    // a session with no sets logged at all.
    //
    // Heart rate rollup is unconditional on kind now - whichever session
    // actually has heart_rate_samples gets an avg/max, strength included
    // (the only kind that ever collects them live - see the migration
    // note). Both subqueries are bare aggregates with no GROUP BY, so each
    // always returns exactly one row even over zero matches - a session
    // with no HR data or no sets just gets NULL avg/max / falls back to
    // now(), not a skipped update.
    let session = sqlx::query_as!(
        SessionResponse,
        "UPDATE workout_sessions
         SET completed_at = COALESCE(last_set.last_logged_at, now()),
             last_edited_at = now(),
             last_edited_by = $2,
             avg_heart_rate_bpm = hr.avg_bpm,
             max_heart_rate_bpm = hr.max_bpm
         FROM (
            SELECT ROUND(AVG(bpm))::int4 AS avg_bpm, MAX(bpm) AS max_bpm
            FROM heart_rate_samples WHERE session_id = $1
         ) hr,
         (
            SELECT MAX(ls.logged_at) AS last_logged_at
            FROM logged_sets ls
            JOIN logged_exercises le ON le.id = ls.logged_exercise_id
            WHERE le.session_id = $1
         ) last_set
         WHERE workout_sessions.id = $1
         RETURNING id, template_id, kind, started_at, completed_at,
                   avg_heart_rate_bpm, max_heart_rate_bpm",
        id,
        user.id,
    )
    .fetch_optional(&pool)
    .await
    .map_err(|e| {
        println!("DB error on POST /sessions/:id/complete: {}", e);
        (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
    })?
    .ok_or((StatusCode::NOT_FOUND, "session not found".to_string()))?;

    fill_session(&pool, user.id, session).await
}

async fn session_owner_id(
    pool: &sqlx::PgPool,
    session_id: uuid::Uuid,
) -> Result<uuid::Uuid, sqlx::Error> {
    let row = sqlx::query!(
        "SELECT owner_id FROM workout_sessions WHERE id = $1",
        session_id
    )
    .fetch_one(pool)
    .await?;
    Ok(row.owner_id)
}

#[derive(serde::Serialize)]
struct LoggedExerciseResponse {
    id: uuid::Uuid,
    exercise_id: uuid::Uuid,
    exercise_name: String,
    position: i32,
}

async fn list_logged_exercises(
    State(pool): State<sqlx::PgPool>,
    user: CurrentUser,
    axum::extract::Path(session_id): axum::extract::Path<uuid::Uuid>,
) -> Result<Json<Vec<LoggedExerciseResponse>>, (StatusCode, String)> {
    require_session_access(&pool, session_id, user.id, AccessLevel::Viewer).await?;

    let exercises = sqlx::query_as!(
        LoggedExerciseResponse,
        "SELECT logged_exercises.id, logged_exercises.exercise_id,
                exercises.name AS exercise_name, logged_exercises.position
         FROM logged_exercises
         JOIN exercises ON exercises.id = logged_exercises.exercise_id
         WHERE logged_exercises.session_id = $1
         ORDER BY logged_exercises.position, logged_exercises.id",
        session_id
    )
    .fetch_all(&pool)
    .await
    .map_err(|e| {
        println!("DB error on GET /sessions/:id/exercises: {}", e);
        (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
    })?;

    Ok(Json(exercises))
}

#[derive(serde::Deserialize)]
struct CreateLoggedExerciseRequest {
    exercise_id: uuid::Uuid,
}

async fn create_logged_exercise(
    State(pool): State<sqlx::PgPool>,
    user: CurrentUser,
    axum::extract::Path(session_id): axum::extract::Path<uuid::Uuid>,
    Json(body): Json<CreateLoggedExerciseRequest>,
) -> Result<(StatusCode, Json<LoggedExerciseResponse>), (StatusCode, String)> {
    require_session_access(&pool, session_id, user.id, AccessLevel::Editor).await?;

    // Exercises aren't shareable via collaborators, so the exercise being logged must come
    // from the session owner's library, not the acting (possibly collaborator) user's library.
    let owner_id = session_owner_id(&pool, session_id).await.map_err(|e| {
        println!("DB error fetching session owner: {}", e);
        (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
    })?;

    let exercise_owned = sqlx::query!(
        "SELECT id FROM exercises WHERE id = $1 AND owner_id = $2",
        body.exercise_id,
        owner_id
    )
    .fetch_optional(&pool)
    .await
    .map_err(|e| {
        println!("DB error checking exercise ownership: {}", e);
        (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
    })?;

    if exercise_owned.is_none() {
        return Err((StatusCode::NOT_FOUND, "exercise not found".to_string()));
    }

    let logged_exercise = sqlx::query_as!(
        LoggedExerciseResponse,
        "WITH inserted AS (
            INSERT INTO logged_exercises (session_id, exercise_id, position)
            SELECT $1, $2, COALESCE(MAX(position) + 1, 0)
            FROM logged_exercises WHERE session_id = $1
            RETURNING id, exercise_id, position
         )
         SELECT inserted.id, inserted.exercise_id, exercises.name AS exercise_name, inserted.position
         FROM inserted JOIN exercises ON exercises.id = inserted.exercise_id",
        session_id,
        body.exercise_id
    )
    .fetch_one(&pool)
    .await
    .map_err(|e| {
        println!("DB error on POST /sessions/:id/exercises: {}", e);
        (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
    })?;

    Ok((StatusCode::CREATED, Json(logged_exercise)))
}

#[derive(serde::Deserialize)]
struct PatchLoggedExerciseRequest {
    position: i32,
}

async fn patch_logged_exercise(
    State(pool): State<sqlx::PgPool>,
    user: CurrentUser,
    axum::extract::Path((session_id, logged_exercise_id)): axum::extract::Path<(
        uuid::Uuid,
        uuid::Uuid,
    )>,
    Json(body): Json<PatchLoggedExerciseRequest>,
) -> Result<Json<LoggedExerciseResponse>, (StatusCode, String)> {
    require_session_access(&pool, session_id, user.id, AccessLevel::Editor).await?;

    let logged_exercise = sqlx::query_as!(
        LoggedExerciseResponse,
        "WITH updated AS (
            UPDATE logged_exercises SET position = $3
            WHERE id = $1 AND session_id = $2
            RETURNING id, exercise_id, position
         )
         SELECT updated.id, updated.exercise_id, exercises.name AS exercise_name, updated.position
         FROM updated JOIN exercises ON exercises.id = updated.exercise_id",
        logged_exercise_id,
        session_id,
        body.position
    )
    .fetch_optional(&pool)
    .await
    .map_err(|e| {
        println!("DB error on PATCH /sessions/:id/exercises/:eid: {}", e);
        (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
    })?
    .ok_or((
        StatusCode::NOT_FOUND,
        "logged exercise not found".to_string(),
    ))?;

    Ok(Json(logged_exercise))
}

async fn delete_logged_exercise(
    State(pool): State<sqlx::PgPool>,
    user: CurrentUser,
    axum::extract::Path((session_id, logged_exercise_id)): axum::extract::Path<(
        uuid::Uuid,
        uuid::Uuid,
    )>,
) -> Result<StatusCode, (StatusCode, String)> {
    require_session_access(&pool, session_id, user.id, AccessLevel::Editor).await?;

    let result = sqlx::query!(
        "DELETE FROM logged_exercises WHERE id = $1 AND session_id = $2",
        logged_exercise_id,
        session_id
    )
    .execute(&pool)
    .await
    .map_err(|e| {
        println!("DB error on DELETE /sessions/:id/exercises/:eid: {}", e);
        (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
    })?;

    if result.rows_affected() == 0 {
        return Err((
            StatusCode::NOT_FOUND,
            "logged exercise not found".to_string(),
        ));
    }

    Ok(StatusCode::NO_CONTENT)
}

async fn require_logged_exercise_access(
    pool: &sqlx::PgPool,
    session_id: uuid::Uuid,
    logged_exercise_id: uuid::Uuid,
    user_id: uuid::Uuid,
    minimum: AccessLevel,
) -> Result<(), (StatusCode, String)> {
    require_session_access(pool, session_id, user_id, minimum).await?;

    let row = sqlx::query!(
        "SELECT id FROM logged_exercises WHERE id = $1 AND session_id = $2",
        logged_exercise_id,
        session_id
    )
    .fetch_optional(pool)
    .await
    .map_err(|e| {
        println!("DB error checking logged exercise: {}", e);
        (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
    })?;

    if row.is_none() {
        return Err((
            StatusCode::NOT_FOUND,
            "logged exercise not found".to_string(),
        ));
    }

    Ok(())
}

#[derive(serde::Serialize)]
struct LoggedSetResponse {
    id: uuid::Uuid,
    position: i32,
    #[serde(with = "time::serde::rfc3339")]
    logged_at: time::OffsetDateTime,
    logged_by: uuid::Uuid,
    performed_by: uuid::Uuid,
    weight_kg: Option<f64>,
    weight_display_unit: Option<String>,
    reps: Option<i32>,
    duration_seconds: Option<i32>,
    duration_display_unit: Option<String>,
    distance_meters: Option<f64>,
    distance_display_unit: Option<String>,
    notes: Option<String>,
}

async fn list_logged_sets(
    State(pool): State<sqlx::PgPool>,
    user: CurrentUser,
    axum::extract::Path((session_id, logged_exercise_id)): axum::extract::Path<(
        uuid::Uuid,
        uuid::Uuid,
    )>,
) -> Result<Json<Vec<LoggedSetResponse>>, (StatusCode, String)> {
    require_logged_exercise_access(
        &pool,
        session_id,
        logged_exercise_id,
        user.id,
        AccessLevel::Viewer,
    )
    .await?;

    let sets = sqlx::query_as!(
        LoggedSetResponse,
        "SELECT id, position, logged_at, logged_by, performed_by, weight_kg,
                weight_display_unit, reps, duration_seconds, duration_display_unit,
                distance_meters, distance_display_unit, notes
         FROM logged_sets WHERE logged_exercise_id = $1 ORDER BY position, id",
        logged_exercise_id
    )
    .fetch_all(&pool)
    .await
    .map_err(|e| {
        println!("DB error on GET .../sets: {}", e);
        (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
    })?;

    Ok(Json(sets))
}

#[derive(serde::Deserialize)]
struct CreateLoggedSetRequest {
    performed_by: Option<uuid::Uuid>,
    // Defaults to now() (via COALESCE, same as the column default) - settable
    // so historical data - e.g. the legacy-backup importer - can backdate a
    // set instead of every import landing on the import timestamp.
    #[serde(default, with = "time::serde::rfc3339::option")]
    logged_at: Option<time::OffsetDateTime>,
    weight_kg: Option<f64>,
    weight_display_unit: Option<String>,
    reps: Option<i32>,
    duration_seconds: Option<i32>,
    duration_display_unit: Option<String>,
    distance_meters: Option<f64>,
    distance_display_unit: Option<String>,
    notes: Option<String>,
}

async fn create_logged_set(
    State(pool): State<sqlx::PgPool>,
    user: CurrentUser,
    axum::extract::Path((session_id, logged_exercise_id)): axum::extract::Path<(
        uuid::Uuid,
        uuid::Uuid,
    )>,
    Json(body): Json<CreateLoggedSetRequest>,
) -> Result<(StatusCode, Json<LoggedSetResponse>), (StatusCode, String)> {
    require_logged_exercise_access(
        &pool,
        session_id,
        logged_exercise_id,
        user.id,
        AccessLevel::Editor,
    )
    .await?;

    let performed_by = body.performed_by.unwrap_or(user.id);

    let set = sqlx::query_as!(
        LoggedSetResponse,
        "INSERT INTO logged_sets (
            logged_exercise_id, position, logged_at, logged_by, performed_by,
            weight_kg, weight_display_unit, reps, duration_seconds, duration_display_unit,
            distance_meters, distance_display_unit, notes
         )
         SELECT $1, COALESCE(MAX(position) + 1, 0), COALESCE($2, now()), $3, $4, $5, $6, $7, $8, $9, $10, $11, $12
         FROM logged_sets WHERE logged_exercise_id = $1
         RETURNING id, position, logged_at, logged_by, performed_by, weight_kg,
                   weight_display_unit, reps, duration_seconds, duration_display_unit,
                   distance_meters, distance_display_unit, notes",
        logged_exercise_id,
        body.logged_at,
        user.id,
        performed_by,
        body.weight_kg,
        body.weight_display_unit,
        body.reps,
        body.duration_seconds,
        body.duration_display_unit,
        body.distance_meters,
        body.distance_display_unit,
        body.notes,
    )
    .fetch_one(&pool)
    .await
    .map_err(|e| match &e {
        sqlx::Error::Database(db_err) if db_err.kind() == ErrorKind::ForeignKeyViolation => (
            StatusCode::BAD_REQUEST,
            "performed_by does not reference an existing user".to_string(),
        ),
        _ => {
            println!("DB error on POST .../sets: {}", e);
            (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
        }
    })?;

    Ok((StatusCode::CREATED, Json(set)))
}

#[derive(serde::Deserialize)]
struct PatchLoggedSetRequest {
    position: Option<i32>,
    performed_by: Option<uuid::Uuid>,
    #[serde(default, with = "time::serde::rfc3339::option")]
    logged_at: Option<time::OffsetDateTime>,
    weight_kg: Option<f64>,
    weight_display_unit: Option<String>,
    reps: Option<i32>,
    duration_seconds: Option<i32>,
    duration_display_unit: Option<String>,
    distance_meters: Option<f64>,
    distance_display_unit: Option<String>,
    notes: Option<String>,
}

async fn patch_logged_set(
    State(pool): State<sqlx::PgPool>,
    user: CurrentUser,
    axum::extract::Path((session_id, logged_exercise_id, set_id)): axum::extract::Path<(
        uuid::Uuid,
        uuid::Uuid,
        uuid::Uuid,
    )>,
    Json(body): Json<PatchLoggedSetRequest>,
) -> Result<Json<LoggedSetResponse>, (StatusCode, String)> {
    require_logged_exercise_access(
        &pool,
        session_id,
        logged_exercise_id,
        user.id,
        AccessLevel::Editor,
    )
    .await?;

    let set = sqlx::query_as!(
        LoggedSetResponse,
        "UPDATE logged_sets
         SET position = COALESCE($3, position),
             performed_by = COALESCE($4, performed_by),
             logged_at = COALESCE($5, logged_at),
             weight_kg = COALESCE($6, weight_kg),
             weight_display_unit = COALESCE($7, weight_display_unit),
             reps = COALESCE($8, reps),
             duration_seconds = COALESCE($9, duration_seconds),
             duration_display_unit = COALESCE($10, duration_display_unit),
             distance_meters = COALESCE($11, distance_meters),
             distance_display_unit = COALESCE($12, distance_display_unit),
             notes = COALESCE($13, notes)
         WHERE id = $1 AND logged_exercise_id = $2
         RETURNING id, position, logged_at, logged_by, performed_by, weight_kg,
                   weight_display_unit, reps, duration_seconds, duration_display_unit,
                   distance_meters, distance_display_unit, notes",
        set_id,
        logged_exercise_id,
        body.position,
        body.performed_by,
        body.logged_at,
        body.weight_kg,
        body.weight_display_unit,
        body.reps,
        body.duration_seconds,
        body.duration_display_unit,
        body.distance_meters,
        body.distance_display_unit,
        body.notes,
    )
    .fetch_optional(&pool)
    .await
    .map_err(|e| match &e {
        sqlx::Error::Database(db_err) if db_err.kind() == ErrorKind::ForeignKeyViolation => (
            StatusCode::BAD_REQUEST,
            "performed_by does not reference an existing user".to_string(),
        ),
        _ => {
            println!("DB error on PATCH .../sets/:sid: {}", e);
            (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
        }
    })?
    .ok_or((StatusCode::NOT_FOUND, "logged set not found".to_string()))?;

    Ok(Json(set))
}

async fn delete_logged_set(
    State(pool): State<sqlx::PgPool>,
    user: CurrentUser,
    axum::extract::Path((session_id, logged_exercise_id, set_id)): axum::extract::Path<(
        uuid::Uuid,
        uuid::Uuid,
        uuid::Uuid,
    )>,
) -> Result<StatusCode, (StatusCode, String)> {
    require_logged_exercise_access(
        &pool,
        session_id,
        logged_exercise_id,
        user.id,
        AccessLevel::Editor,
    )
    .await?;

    let result = sqlx::query!(
        "DELETE FROM logged_sets WHERE id = $1 AND logged_exercise_id = $2",
        set_id,
        logged_exercise_id
    )
    .execute(&pool)
    .await
    .map_err(|e| {
        println!("DB error on DELETE .../sets/:sid: {}", e);
        (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
    })?;

    if result.rows_affected() == 0 {
        return Err((StatusCode::NOT_FOUND, "logged set not found".to_string()));
    }

    Ok(StatusCode::NO_CONTENT)
}

async fn find_user_by_email(
    pool: &sqlx::PgPool,
    email: &str,
) -> Result<Option<uuid::Uuid>, sqlx::Error> {
    let row = sqlx::query!("SELECT id FROM users WHERE email = $1", email)
        .fetch_optional(pool)
        .await?;
    Ok(row.map(|r| r.id))
}

#[derive(serde::Serialize)]
struct CollaboratorResponse {
    user_id: uuid::Uuid,
    email: String,
    display_name: String,
    role: String,
    #[serde(with = "time::serde::rfc3339")]
    invited_at: time::OffsetDateTime,
}

#[derive(serde::Deserialize)]
struct CreateCollaboratorRequest {
    email: String,
    role: String,
}

#[derive(serde::Deserialize)]
struct PatchCollaboratorRequest {
    role: String,
}

async fn list_session_collaborators(
    State(pool): State<sqlx::PgPool>,
    user: CurrentUser,
    axum::extract::Path(session_id): axum::extract::Path<uuid::Uuid>,
) -> Result<Json<Vec<CollaboratorResponse>>, (StatusCode, String)> {
    require_session_access(&pool, session_id, user.id, AccessLevel::Owner).await?;

    let collaborators = sqlx::query_as!(
        CollaboratorResponse,
        "SELECT users.id AS user_id, users.email, users.display_name,
                session_collaborators.role, session_collaborators.invited_at
         FROM session_collaborators
         JOIN users ON users.id = session_collaborators.user_id
         WHERE session_collaborators.session_id = $1
         ORDER BY session_collaborators.invited_at",
        session_id
    )
    .fetch_all(&pool)
    .await
    .map_err(|e| {
        println!("DB error on GET /sessions/:id/collaborators: {}", e);
        (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
    })?;

    Ok(Json(collaborators))
}

async fn create_session_collaborator(
    State(pool): State<sqlx::PgPool>,
    user: CurrentUser,
    axum::extract::Path(session_id): axum::extract::Path<uuid::Uuid>,
    Json(body): Json<CreateCollaboratorRequest>,
) -> Result<(StatusCode, Json<CollaboratorResponse>), (StatusCode, String)> {
    require_session_access(&pool, session_id, user.id, AccessLevel::Owner).await?;

    let invitee_id = find_user_by_email(&pool, &body.email)
        .await
        .map_err(|e| {
            println!("DB error looking up user by email: {}", e);
            (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
        })?
        .ok_or((StatusCode::NOT_FOUND, "no user with that email".to_string()))?;

    if invitee_id == user.id {
        return Err((
            StatusCode::BAD_REQUEST,
            "cannot invite yourself".to_string(),
        ));
    }

    let collaborator = sqlx::query_as!(
        CollaboratorResponse,
        "WITH inserted AS (
            INSERT INTO session_collaborators (session_id, user_id, role)
            VALUES ($1, $2, $3)
            RETURNING user_id, role, invited_at
         )
         SELECT inserted.user_id, users.email, users.display_name, inserted.role, inserted.invited_at
         FROM inserted JOIN users ON users.id = inserted.user_id",
        session_id,
        invitee_id,
        body.role,
    )
    .fetch_one(&pool)
    .await
    .map_err(|e| match &e {
        sqlx::Error::Database(db_err) if db_err.kind() == ErrorKind::CheckViolation => (
            StatusCode::BAD_REQUEST,
            "role must be 'viewer' or 'editor'".to_string(),
        ),
        sqlx::Error::Database(db_err) if db_err.kind() == ErrorKind::UniqueViolation => (
            StatusCode::CONFLICT,
            "user is already a collaborator on this session".to_string(),
        ),
        _ => {
            println!("DB error on POST /sessions/:id/collaborators: {}", e);
            (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
        }
    })?;

    Ok((StatusCode::CREATED, Json(collaborator)))
}

async fn patch_session_collaborator(
    State(pool): State<sqlx::PgPool>,
    user: CurrentUser,
    axum::extract::Path((session_id, collaborator_user_id)): axum::extract::Path<(
        uuid::Uuid,
        uuid::Uuid,
    )>,
    Json(body): Json<PatchCollaboratorRequest>,
) -> Result<Json<CollaboratorResponse>, (StatusCode, String)> {
    require_session_access(&pool, session_id, user.id, AccessLevel::Owner).await?;

    let collaborator = sqlx::query_as!(
        CollaboratorResponse,
        "WITH updated AS (
            UPDATE session_collaborators SET role = $3
            WHERE session_id = $1 AND user_id = $2
            RETURNING user_id, role, invited_at
         )
         SELECT updated.user_id, users.email, users.display_name, updated.role, updated.invited_at
         FROM updated JOIN users ON users.id = updated.user_id",
        session_id,
        collaborator_user_id,
        body.role,
    )
    .fetch_optional(&pool)
    .await
    .map_err(|e| match &e {
        sqlx::Error::Database(db_err) if db_err.kind() == ErrorKind::CheckViolation => (
            StatusCode::BAD_REQUEST,
            "role must be 'viewer' or 'editor'".to_string(),
        ),
        _ => {
            println!(
                "DB error on PATCH /sessions/:id/collaborators/:user_id: {}",
                e
            );
            (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
        }
    })?
    .ok_or((StatusCode::NOT_FOUND, "collaborator not found".to_string()))?;

    Ok(Json(collaborator))
}

async fn delete_session_collaborator(
    State(pool): State<sqlx::PgPool>,
    user: CurrentUser,
    axum::extract::Path((session_id, collaborator_user_id)): axum::extract::Path<(
        uuid::Uuid,
        uuid::Uuid,
    )>,
) -> Result<StatusCode, (StatusCode, String)> {
    require_session_access(&pool, session_id, user.id, AccessLevel::Owner).await?;

    let result = sqlx::query!(
        "DELETE FROM session_collaborators WHERE session_id = $1 AND user_id = $2",
        session_id,
        collaborator_user_id
    )
    .execute(&pool)
    .await
    .map_err(|e| {
        println!(
            "DB error on DELETE /sessions/:id/collaborators/:user_id: {}",
            e
        );
        (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
    })?;

    if result.rows_affected() == 0 {
        return Err((StatusCode::NOT_FOUND, "collaborator not found".to_string()));
    }

    Ok(StatusCode::NO_CONTENT)
}

async fn list_template_collaborators(
    State(pool): State<sqlx::PgPool>,
    user: CurrentUser,
    axum::extract::Path(template_id): axum::extract::Path<uuid::Uuid>,
) -> Result<Json<Vec<CollaboratorResponse>>, (StatusCode, String)> {
    require_template_access(&pool, template_id, user.id, AccessLevel::Owner).await?;

    let collaborators = sqlx::query_as!(
        CollaboratorResponse,
        "SELECT users.id AS user_id, users.email, users.display_name,
                template_collaborators.role, template_collaborators.invited_at
         FROM template_collaborators
         JOIN users ON users.id = template_collaborators.user_id
         WHERE template_collaborators.template_id = $1
         ORDER BY template_collaborators.invited_at",
        template_id
    )
    .fetch_all(&pool)
    .await
    .map_err(|e| {
        println!(
            "DB error on GET /session-templates/:id/collaborators: {}",
            e
        );
        (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
    })?;

    Ok(Json(collaborators))
}

async fn create_template_collaborator(
    State(pool): State<sqlx::PgPool>,
    user: CurrentUser,
    axum::extract::Path(template_id): axum::extract::Path<uuid::Uuid>,
    Json(body): Json<CreateCollaboratorRequest>,
) -> Result<(StatusCode, Json<CollaboratorResponse>), (StatusCode, String)> {
    require_template_access(&pool, template_id, user.id, AccessLevel::Owner).await?;

    let invitee_id = find_user_by_email(&pool, &body.email)
        .await
        .map_err(|e| {
            println!("DB error looking up user by email: {}", e);
            (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
        })?
        .ok_or((StatusCode::NOT_FOUND, "no user with that email".to_string()))?;

    if invitee_id == user.id {
        return Err((
            StatusCode::BAD_REQUEST,
            "cannot invite yourself".to_string(),
        ));
    }

    let collaborator = sqlx::query_as!(
        CollaboratorResponse,
        "WITH inserted AS (
            INSERT INTO template_collaborators (template_id, user_id, role)
            VALUES ($1, $2, $3)
            RETURNING user_id, role, invited_at
         )
         SELECT inserted.user_id, users.email, users.display_name, inserted.role, inserted.invited_at
         FROM inserted JOIN users ON users.id = inserted.user_id",
        template_id,
        invitee_id,
        body.role,
    )
    .fetch_one(&pool)
    .await
    .map_err(|e| match &e {
        sqlx::Error::Database(db_err) if db_err.kind() == ErrorKind::CheckViolation => (
            StatusCode::BAD_REQUEST,
            "role must be 'viewer' or 'editor'".to_string(),
        ),
        sqlx::Error::Database(db_err) if db_err.kind() == ErrorKind::UniqueViolation => (
            StatusCode::CONFLICT,
            "user is already a collaborator on this template".to_string(),
        ),
        _ => {
            println!("DB error on POST /session-templates/:id/collaborators: {}", e);
            (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
        }
    })?;

    Ok((StatusCode::CREATED, Json(collaborator)))
}

async fn patch_template_collaborator(
    State(pool): State<sqlx::PgPool>,
    user: CurrentUser,
    axum::extract::Path((template_id, collaborator_user_id)): axum::extract::Path<(
        uuid::Uuid,
        uuid::Uuid,
    )>,
    Json(body): Json<PatchCollaboratorRequest>,
) -> Result<Json<CollaboratorResponse>, (StatusCode, String)> {
    require_template_access(&pool, template_id, user.id, AccessLevel::Owner).await?;

    let collaborator = sqlx::query_as!(
        CollaboratorResponse,
        "WITH updated AS (
            UPDATE template_collaborators SET role = $3
            WHERE template_id = $1 AND user_id = $2
            RETURNING user_id, role, invited_at
         )
         SELECT updated.user_id, users.email, users.display_name, updated.role, updated.invited_at
         FROM updated JOIN users ON users.id = updated.user_id",
        template_id,
        collaborator_user_id,
        body.role,
    )
    .fetch_optional(&pool)
    .await
    .map_err(|e| match &e {
        sqlx::Error::Database(db_err) if db_err.kind() == ErrorKind::CheckViolation => (
            StatusCode::BAD_REQUEST,
            "role must be 'viewer' or 'editor'".to_string(),
        ),
        _ => {
            println!(
                "DB error on PATCH /session-templates/:id/collaborators/:user_id: {}",
                e
            );
            (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
        }
    })?
    .ok_or((StatusCode::NOT_FOUND, "collaborator not found".to_string()))?;

    Ok(Json(collaborator))
}

async fn delete_template_collaborator(
    State(pool): State<sqlx::PgPool>,
    user: CurrentUser,
    axum::extract::Path((template_id, collaborator_user_id)): axum::extract::Path<(
        uuid::Uuid,
        uuid::Uuid,
    )>,
) -> Result<StatusCode, (StatusCode, String)> {
    require_template_access(&pool, template_id, user.id, AccessLevel::Owner).await?;

    let result = sqlx::query!(
        "DELETE FROM template_collaborators WHERE template_id = $1 AND user_id = $2",
        template_id,
        collaborator_user_id
    )
    .execute(&pool)
    .await
    .map_err(|e| {
        println!(
            "DB error on DELETE /session-templates/:id/collaborators/:user_id: {}",
            e
        );
        (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
    })?;

    if result.rows_affected() == 0 {
        return Err((StatusCode::NOT_FOUND, "collaborator not found".to_string()));
    }

    Ok(StatusCode::NO_CONTENT)
}

async fn require_cardio_session_access(
    pool: &sqlx::PgPool,
    session_id: uuid::Uuid,
    user_id: uuid::Uuid,
    minimum: AccessLevel,
) -> Result<(), (StatusCode, String)> {
    require_session_access(pool, session_id, user_id, minimum).await?;

    let row = sqlx::query!("SELECT kind FROM workout_sessions WHERE id = $1", session_id)
        .fetch_one(pool)
        .await
        .map_err(|e| {
            println!("DB error checking session kind: {}", e);
            (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
        })?;

    if row.kind != "cardio" {
        return Err((
            StatusCode::BAD_REQUEST,
            "session is not a cardio session".to_string(),
        ));
    }

    Ok(())
}

#[derive(serde::Serialize)]
struct CardioDetailResponse {
    session_id: uuid::Uuid,
    calories: Option<i32>,
    gps_enabled: bool,
}

async fn get_cardio_detail(
    State(pool): State<sqlx::PgPool>,
    user: CurrentUser,
    axum::extract::Path(session_id): axum::extract::Path<uuid::Uuid>,
) -> Result<Json<CardioDetailResponse>, (StatusCode, String)> {
    require_cardio_session_access(&pool, session_id, user.id, AccessLevel::Viewer).await?;

    let detail = sqlx::query_as!(
        CardioDetailResponse,
        "SELECT session_id, calories, gps_enabled
         FROM cardio_sessions WHERE session_id = $1",
        session_id
    )
    .fetch_one(&pool)
    .await
    .map_err(|e| {
        println!("DB error on GET /sessions/:id/cardio: {}", e);
        (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
    })?;

    Ok(Json(detail))
}

#[derive(serde::Deserialize)]
struct PatchCardioRequest {
    calories: Option<i32>,
}

async fn patch_cardio_detail(
    State(pool): State<sqlx::PgPool>,
    user: CurrentUser,
    axum::extract::Path(session_id): axum::extract::Path<uuid::Uuid>,
    Json(body): Json<PatchCardioRequest>,
) -> Result<Json<CardioDetailResponse>, (StatusCode, String)> {
    require_cardio_session_access(&pool, session_id, user.id, AccessLevel::Editor).await?;

    let detail = sqlx::query_as!(
        CardioDetailResponse,
        "UPDATE cardio_sessions
         SET calories = COALESCE($2, calories)
         WHERE session_id = $1
         RETURNING session_id, calories, gps_enabled",
        session_id,
        body.calories,
    )
    .fetch_one(&pool)
    .await
    .map_err(|e| {
        println!("DB error on PATCH /sessions/:id/cardio: {}", e);
        (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
    })?;

    Ok(Json(detail))
}

#[derive(serde::Deserialize)]
struct GpsPointInput {
    #[serde(with = "time::serde::rfc3339")]
    recorded_at: time::OffsetDateTime,
    latitude: f64,
    longitude: f64,
    elevation_meters: Option<f64>,
    accuracy_meters: Option<f64>,
}

#[derive(serde::Deserialize)]
struct CreateGpsPointsRequest {
    points: Vec<GpsPointInput>,
}

#[derive(serde::Serialize)]
struct GpsPointResponse {
    id: uuid::Uuid,
    #[serde(with = "time::serde::rfc3339")]
    recorded_at: time::OffsetDateTime,
    latitude: f64,
    longitude: f64,
    elevation_meters: Option<f64>,
    accuracy_meters: Option<f64>,
}

async fn list_gps_points(
    State(pool): State<sqlx::PgPool>,
    user: CurrentUser,
    axum::extract::Path(session_id): axum::extract::Path<uuid::Uuid>,
) -> Result<Json<Vec<GpsPointResponse>>, (StatusCode, String)> {
    require_cardio_session_access(&pool, session_id, user.id, AccessLevel::Viewer).await?;

    let points = sqlx::query_as!(
        GpsPointResponse,
        "SELECT id, recorded_at, latitude, longitude, elevation_meters, accuracy_meters
         FROM gps_points WHERE session_id = $1 ORDER BY recorded_at",
        session_id
    )
    .fetch_all(&pool)
    .await
    .map_err(|e| {
        println!("DB error on GET /sessions/:id/gps-points: {}", e);
        (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
    })?;

    Ok(Json(points))
}

async fn create_gps_points(
    State(pool): State<sqlx::PgPool>,
    user: CurrentUser,
    axum::extract::Path(session_id): axum::extract::Path<uuid::Uuid>,
    Json(body): Json<CreateGpsPointsRequest>,
) -> Result<(StatusCode, Json<Vec<GpsPointResponse>>), (StatusCode, String)> {
    require_cardio_session_access(&pool, session_id, user.id, AccessLevel::Editor).await?;

    if body.points.is_empty() {
        return Err((StatusCode::BAD_REQUEST, "points must not be empty".to_string()));
    }

    let recorded_ats: Vec<time::OffsetDateTime> =
        body.points.iter().map(|p| p.recorded_at).collect();
    let latitudes: Vec<f64> = body.points.iter().map(|p| p.latitude).collect();
    let longitudes: Vec<f64> = body.points.iter().map(|p| p.longitude).collect();
    let elevations: Vec<Option<f64>> = body.points.iter().map(|p| p.elevation_meters).collect();
    let accuracies: Vec<Option<f64>> = body.points.iter().map(|p| p.accuracy_meters).collect();

    let mut tx = pool.begin().await.map_err(|e| {
        println!("DB error starting transaction on POST /sessions/:id/gps-points: {}", e);
        (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
    })?;

    let points = sqlx::query_as!(
        GpsPointResponse,
        "WITH inserted AS (
            INSERT INTO gps_points (session_id, recorded_at, latitude, longitude, elevation_meters, accuracy_meters)
            SELECT $1, t.recorded_at, t.latitude, t.longitude, t.elevation_meters, t.accuracy_meters
            FROM UNNEST($2::timestamptz[], $3::float8[], $4::float8[], $5::float8[], $6::float8[])
                AS t(recorded_at, latitude, longitude, elevation_meters, accuracy_meters)
            RETURNING id, recorded_at, latitude, longitude, elevation_meters, accuracy_meters
         )
         SELECT id, recorded_at, latitude, longitude, elevation_meters, accuracy_meters
         FROM inserted ORDER BY recorded_at",
        session_id,
        &recorded_ats,
        &latitudes,
        &longitudes,
        &elevations as &[Option<f64>],
        &accuracies as &[Option<f64>],
    )
    .fetch_all(&mut *tx)
    .await
    .map_err(|e| {
        println!("DB error on POST /sessions/:id/gps-points: {}", e);
        (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
    })?;

    sqlx::query!(
        "UPDATE cardio_sessions SET gps_enabled = true WHERE session_id = $1",
        session_id
    )
    .execute(&mut *tx)
    .await
    .map_err(|e| {
        println!("DB error setting gps_enabled: {}", e);
        (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
    })?;

    tx.commit().await.map_err(|e| {
        println!("DB error committing transaction on POST /sessions/:id/gps-points: {}", e);
        (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
    })?;

    Ok((StatusCode::CREATED, Json(points)))
}

#[derive(serde::Deserialize)]
struct HeartRateSampleInput {
    #[serde(with = "time::serde::rfc3339")]
    recorded_at: time::OffsetDateTime,
    bpm: i32,
}

#[derive(serde::Deserialize)]
struct CreateHeartRateSamplesRequest {
    samples: Vec<HeartRateSampleInput>,
}

#[derive(serde::Serialize)]
struct HeartRateSampleResponse {
    id: uuid::Uuid,
    #[serde(with = "time::serde::rfc3339")]
    recorded_at: time::OffsetDateTime,
    bpm: i32,
}

async fn list_heart_rate_samples(
    State(pool): State<sqlx::PgPool>,
    user: CurrentUser,
    axum::extract::Path(session_id): axum::extract::Path<uuid::Uuid>,
) -> Result<Json<Vec<HeartRateSampleResponse>>, (StatusCode, String)> {
    // Heart rate capture isn't cardio-specific - a strength session can be
    // worn through a BLE HRM too, so this only needs plain session access,
    // not require_cardio_session_access (heart_rate_samples FKs straight to
    // workout_sessions, not cardio_sessions).
    require_session_access(&pool, session_id, user.id, AccessLevel::Viewer).await?;

    let samples = sqlx::query_as!(
        HeartRateSampleResponse,
        "SELECT id, recorded_at, bpm
         FROM heart_rate_samples WHERE session_id = $1 ORDER BY recorded_at",
        session_id
    )
    .fetch_all(&pool)
    .await
    .map_err(|e| {
        println!("DB error on GET /sessions/:id/heart-rate-samples: {}", e);
        (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
    })?;

    Ok(Json(samples))
}

async fn create_heart_rate_samples(
    State(pool): State<sqlx::PgPool>,
    user: CurrentUser,
    axum::extract::Path(session_id): axum::extract::Path<uuid::Uuid>,
    Json(body): Json<CreateHeartRateSamplesRequest>,
) -> Result<(StatusCode, Json<Vec<HeartRateSampleResponse>>), (StatusCode, String)> {
    require_session_access(&pool, session_id, user.id, AccessLevel::Editor).await?;

    if body.samples.is_empty() {
        return Err((StatusCode::BAD_REQUEST, "samples must not be empty".to_string()));
    }

    let recorded_ats: Vec<time::OffsetDateTime> =
        body.samples.iter().map(|s| s.recorded_at).collect();
    let bpms: Vec<i32> = body.samples.iter().map(|s| s.bpm).collect();

    let samples = sqlx::query_as!(
        HeartRateSampleResponse,
        "WITH inserted AS (
            INSERT INTO heart_rate_samples (session_id, recorded_at, bpm)
            SELECT $1, t.recorded_at, t.bpm
            FROM UNNEST($2::timestamptz[], $3::int4[]) AS t(recorded_at, bpm)
            RETURNING id, recorded_at, bpm
         )
         SELECT id, recorded_at, bpm FROM inserted ORDER BY recorded_at",
        session_id,
        &recorded_ats,
        &bpms,
    )
    .fetch_all(&pool)
    .await
    .map_err(|e| {
        println!("DB error on POST /sessions/:id/heart-rate-samples: {}", e);
        (StatusCode::INTERNAL_SERVER_ERROR, "DB error".to_string())
    })?;

    Ok((StatusCode::CREATED, Json(samples)))
}
