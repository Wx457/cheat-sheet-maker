// Clerk config for the service worker (src/background.js imports it at runtime; not bundled).
//
// Picked the same way as config.js: Chrome Web Store installs have update_url → production instance;
// unpacked loads don't → development instance. Publishable keys are public by design.
// The syncHost origin (and the Clerk Frontend API host) must be in manifest host_permissions.
const IS_STORE_BUILD = 'update_url' in chrome.runtime.getManifest()

const DEVELOPMENT = {
  publishableKey: 'pk_test_...',
  syncHost: 'http://localhost:3000',
}

const PRODUCTION = {
  publishableKey: 'pk_live_Y2xlcmsuY2hlYXRzaGVldGdlbi5jb20k', // Frontend API: clerk.cheatsheetgen.com
  syncHost: 'https://clerk.cheatsheetgen.com', // production: the Frontend API domain (holds the __client cookie)
}

const active = IS_STORE_BUILD ? PRODUCTION : DEVELOPMENT

export const CLERK_PUBLISHABLE_KEY = active.publishableKey
export const CLERK_SYNC_HOST = active.syncHost
