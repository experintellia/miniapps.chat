#!/bin/sh
# Writes the bot's config file from environment variables (README.md) and starts it.
set -eu

# TOML literal strings have no escapes, so a value can't contain ' or a line break
quoted() {
  eval "value=\${$1:-}"
  [ -n "$value" ] || { echo "$1 is not set" >&2; exit 1; }
  case $value in *"'"* | *"
"*) echo "$1 must not contain ' or line breaks" >&2; exit 1 ;; esac
  printf "'%s'" "$value"
}

: "${LOGINBOT_CLIENT_ID:=store}"
: "${LOGINBOT_LOG_LEVEL:=warn}"
: "${LOGINBOT_SITE_NAME:=$(printf '%s' "${LOGINBOT_REDIRECT_URI:-}" | cut -d/ -f3)}"
: "${LOGINBOT_FORGET_AFTER_DAYS:=30}"
case $LOGINBOT_FORGET_AFTER_DAYS in 0* | *[!0-9]*) echo "LOGINBOT_FORGET_AFTER_DAYS must be a number from 1" >&2; exit 1 ;; esac
email=$(quoted LOGINBOT_EMAIL)
password=$(quoted LOGINBOT_PASSWORD)
client_id=$(quoted LOGINBOT_CLIENT_ID)
client_secret=$(quoted LOGINBOT_CLIENT_SECRET)
redirect_uri=$(quoted LOGINBOT_REDIRECT_URI)
log_level=$(quoted LOGINBOT_LOG_LEVEL)
site_name=$(quoted LOGINBOT_SITE_NAME)
quoted LOGINBOT_PUBLIC_URL >/dev/null
login_host=$(printf '%s' "$LOGINBOT_PUBLIC_URL" | sed -E 's#^https?://##; s#/.*##')

umask 077
# shadow_domain only ends up in made-up email addresses, which the store ignores. ".invalid" can never exist.
cat > /tmp/config.toml <<END
email = $email
password = $password
deltachat_db = "/data/deltachat.sqlite"
oauth_db = "/data/oauth.sled"
listen_addr = "0.0.0.0:8080"
shadow_domain = "loginbot.invalid"
static_dir = "/static"
log_level = $log_level
site_name = $site_name
login_host = '$login_host'
forget_after_days = $LOGINBOT_FORGET_AFTER_DAYS

[oauth]
client_id = $client_id
client_secret = $client_secret
redirect_uri = $redirect_uri
END
unset LOGINBOT_PASSWORD LOGINBOT_CLIENT_SECRET
exec deltachat-loginbot /tmp/config.toml
