use anyhow::Result;
use std::sync::Arc;
use xdcstore::{AppState, catalog, config, db, downloads, router};

#[tokio::main]
async fn main() -> Result<()> {
    // `xdcstore healthcheck`: for the container's HEALTHCHECK, which has no curl to call /healthz with
    if std::env::args().nth(1).as_deref() == Some("healthcheck") {
        return healthcheck().await;
    }
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()),
        )
        .init();
    let cfg = config::Config::from_env()?;
    if cfg.reviewer_token.as_ref().is_some_and(|t| t.len() < 32) {
        tracing::warn!(
            "XDCSTORE_REVIEWER_TOKEN is short; failed logins are only limited per client, so use a long random token (openssl rand -hex 24)"
        );
    }
    let forge = config::forge_from_env()?;
    std::fs::create_dir_all(&cfg.data_dir)?;
    let db = db::Db::open(&cfg.data_dir.join("xdcstore.sqlite"))?;
    let listen = cfg.listen.clone();
    tracing::info!("forge: {}, data: {}", forge.name(), cfg.data_dir.display());
    let state = Arc::new(AppState {
        catalog: catalog::Catalog::new(cfg.apps_source.clone()),
        counted: Default::default(),
        cfg,
        db,
        forge,
        caps: Default::default(),
        limits: Default::default(),
    });
    tokio::spawn(downloads::forget_clients(state.clone()));
    let listener = tokio::net::TcpListener::bind(&listen).await?;
    tracing::info!("listening on http://{listen}");
    axum::serve(
        listener,
        router(state).into_make_service_with_connect_info::<std::net::SocketAddr>(),
    )
    .with_graceful_shutdown(shutdown())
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
