# NFVS CRM — TallyPrime Windows Connector

Standalone zero-dependency Node.js connector that bridges a local Windows TallyPrime XML/HTTP server (default port `9000`) to a **single company's** NFVS CRM Accounts panel.

## Setup (Per Company)

1. Open **Accounts → Tally Integration** in the NFVS CRM while logged into the target company (NFVS Studio or Naree Foundation).
2. Configure the Tally host/port (`http://127.0.0.1:9000`), backup folder path, and retention policy.
3. Click **Generate / Rotate Token** and copy the `tly_...` token (shown only once).
4. Copy `config.example.json` to `config.json` and paste your `crmBaseUrl`, `connectorToken`, and local Tally `backupFolderPath`.
5. Ensure TallyPrime has **F1 → Settings → Connectivity → Client/Server Configuration** enabled on port `9000`.
6. Run `start-connector.bat` (or `node connector.mjs --once` for a single diagnostic cycle).

## What It Does Automatically
- Detects open TallyPrime companies and pushes metadata to CRM.
- Imports ledgers and balances into **Accounts → Ledger & Master Sync**.
- Pulls queued approved vouchers from **Accounts → Voucher Management** and posts Tally XML envelopes (idempotent via `REMOTEID`).
- Watches `backupFolderPath` for `.tbk`, `.900`, `.zip`, `.xml`, `.bak`, `.tar`, `.gz` backups, computes SHA-256 checksums, and uploads verified backup versions to **Accounts → Backup Manager**.
