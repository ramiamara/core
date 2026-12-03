# Integrations

No external integrations are connected yet. Each new integration requires a Security review and CEO approval.

- `finance-imports/` — drop exported financial records here (CSV, PDF, XLSX). Finance works only from these files.
- `credentials/` — never used for plaintext secrets and never readable by agents. Credentials belong in environment variables or the OS keychain of the machine running the server.
