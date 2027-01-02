use anyhow::Result;
use std::sync::Arc;
use xdcstore::{AppState, config, db, downloads, router};

#[tokio::main]
async fn main() -> Result<()> {
    // `xdcstore healthcheck`: for the container's HEALTHCHECK, which has no curl to call /healthz with
    if std::env::args().nth(1).as_deref() == Some("healthcheck") {
        return healthcheck().await;
    }
    // `xdcstore reset-passkeys <identity>`: for whoever runs the server, when somebody lost every way in
    if std::env::args().nth(1).as_deref() == Some("reset-passkeys") {
        return reset_passkeys(std::env::args().nth(2).as_deref().unwrap_or_default());
    }
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()),
        )
        .init();
    let cfg = config::Config::from_env()?;
    let forge = config::forge_from_env()?;
    std::fs::create_dir_all(&cfg.data_dir)?;
    // files that were arriving when the service stopped
    let _ = std::fs::remove_dir_all(xdcstore::submit::fetch_dir(&cfg.data_dir));
    let db = db::Db::open(&cfg.data_dir.join("xdcstore.sqlite"))?;
    let demoted = db.apply_config_roles(|i| cfg.configured_role(i))?;
    if demoted > 0 {
        tracing::info!("{demoted} role(s) changed to follow XDCSTORE_REVIEWERS / _MODERATORS");
    }
    let listen = cfg.listen.clone();
    tracing::info!("forge: {}, data: {}", forge.name(), cfg.data_dir.display());
    let state = Arc::new(AppState::new(cfg, db, forge));
    tokio::spawn(xdcstore::export::run(state.clone()));
    tokio::spawn(xdcstore::auth::delete_unused_accounts(state.clone()));
    tokio::spawn(xdcstore::waiting::tidy_daily(state.clone()));
    tokio::spawn(xdcstore::login::handoff::forget_expired(state.clone()));
    tokio::spawn(xdcstore::developer::watch_store(state.clone()));
    tokio::spawn(downloads::forget_clients(state.clone()));
    let live = state.live.clone();
    let listener = tokio::net::TcpListener::bind(&listen).await?;
    tracing::info!("listening on http://{listen}");
    axum::serve(
        listener,
        router(state).into_make_service_with_connect_info::<std::net::SocketAddr>(),
    )
    .with_graceful_shutdown(async move {
        shutdown().await;
        live.stop();
    })
    .await?;
    Ok(())
}

/// Ctrl-C, or SIGTERM from a container runtime (Docker, Dokku) or systemd: stop taking new connections and
/// let running requests finish. SQLite writes are transactions, so nothing is left half-written.
async fn shutdown() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };
    #[cfg(unix)]
    let term = async {
        match tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            Ok(mut s) => {
                s.recv().await;
            }
            Err(_) => std::future::pending::<()>().await,
        }
    };
    #[cfg(not(unix))]
    let term = std::future::pending::<()>();
    tokio::select! { _ = ctrl_c => {}, _ = term => {} }
    tracing::info!("shutting down");
}

fn reset_passkeys(who: &str) -> Result<()> {
    let id = config::normalize_identity(who).ok_or_else(|| {
        anyhow::anyhow!(
            "usage: xdcstore reset-passkeys <identity>, with the identity as in XDCSTORE_REVIEWERS"
        )
    })?;
    let file = config::Config::from_env()?.data_dir.join("xdcstore.sqlite");
    anyhow::ensure!(file.exists(), "no database at {}", file.display());
    match db::Db::open(&file)?.reset_passkeys(&id)? {
        Some(n) => println!(
            "Removed {n} passkey(s) and the backup code of {id}, and signed it out everywhere. It can add a new passkey after signing in."
        ),
        None => anyhow::bail!("no account {id}"),
    }
    Ok(())
}

async fn healthcheck() -> Result<()> {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let listen = std::env::var("XDCSTORE_LISTEN").unwrap_or_else(|_| "127.0.0.1:8080".into());
    let port = listen.rsplit(':').next().unwrap_or("8080");
    let mut s = tokio::time::timeout(
        std::time::Duration::from_secs(2),
        tokio::net::TcpStream::connect(format!("127.0.0.1:{port}")),
    )
    .await??;
    s.write_all(b"GET /healthz HTTP/1.0\r\nHost: localhost\r\n\r\n")
        .await?;
    let mut head = [0u8; 12];
    s.read_exact(&mut head).await?;
    anyhow::ensure!(head.ends_with(b" 200"), "/healthz did not answer 200");
    Ok(())
}
