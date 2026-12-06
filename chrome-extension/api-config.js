/**
 * Single source of truth for API base URLs (dev & production).
 *
 * When changing the production address:
 * 1. Update PRODUCTION_API_ORIGIN below
 * 2. Update host_permissions in manifest.json accordingly
 *
 * config.js picks the right origin at runtime based on whether the manifest
 * contains update_url (Chrome Web Store builds do, unpacked loads do not).
 */
;(function initApiConfig() {
  window.API_CONFIG = {
    // ── FastAPI 后端 ──────────────────────────────────────────────────────────
    LOCAL_API_ORIGIN: 'http://localhost:8000',
    PRODUCTION_API_ORIGIN: 'https://api.cheatsheetgen.com',

    // ── Next.js Web App ───────────────────────────────────────────────────────
    LOCAL_WEBAPP_URL: 'http://localhost:3000',
    PRODUCTION_WEBAPP_URL: 'https://cheatsheetgen.com',
  }
})()
