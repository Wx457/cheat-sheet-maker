// Build the Chrome Web Store package: npm run package:store → store/ + cheat-sheet-maker-<version>.zip
//
// The repo manifest stays dev-friendly (fixed `key` → stable unpacked ID, localhost and dev Clerk
// permissions). The store copy drops all of that: the store assigns its own ID, and reviewers flag
// permissions the published build never uses. In the store build clerk-config.js picks the
// production Clerk instance on its own (store installs have update_url).

import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const out = join(root, 'store')

// Files the extension loads at runtime (popup.html scripts, content script, icons, config)
const RUNTIME_FILES = [
  'popup.html', 'popup.js', 'formPersistence.js', 'api-config.js', 'config.js', 'content.js',
  'clerk-config.js', 'icon16.png', 'icon32.png', 'icon48.png', 'icon128.png',
]

// Only production hosts survive (https, not the dev Clerk instance)
// <all_urls>：扫描时给插件安装 / 更新前打开的标签页补注入 content.js（chrome.scripting 需要页面访问权限）
const keepHost = (p) => p === '<all_urls>' || (p.startsWith('https://') && !p.includes('.clerk.accounts.dev'))

function fail(msg) {
  console.error(`✗ ${msg}`)
  process.exit(1)
}

if (!existsSync(join(root, 'clerk-config.js'))) {
  fail('clerk-config.js is missing: cp clerk-config.example.js clerk-config.js')
}
if (!readFileSync(join(root, 'clerk-config.js'), 'utf8').includes('pk_live_')) {
  fail('clerk-config.js has no pk_live_ key: the store build would have no production Clerk instance')
}

rmSync(out, { recursive: true, force: true })
mkdirSync(join(out, 'dist'), { recursive: true })

// 1. Service worker, minified (same flags as npm run build)
execFileSync(
  join(root, 'node_modules', '.bin', 'esbuild'),
  [
    'src/background.js', '--bundle', '--format=esm', '--target=chrome120', '--minify',
    '--external:/clerk-config.js', `--outfile=${join(out, 'dist', 'background.js')}`,
  ],
  { cwd: root, stdio: 'inherit' },
)

// 2. Runtime files
for (const f of RUNTIME_FILES) cpSync(join(root, f), join(out, f))

// 3. Clean manifest
const manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'))
delete manifest.key
const dropped = manifest.host_permissions.filter((p) => !keepHost(p))
manifest.host_permissions = manifest.host_permissions.filter(keepHost)
// 只让生产 webapp 给插件发消息（courses:changed），去掉开发用的 localhost
if (manifest.externally_connectable?.matches) {
  manifest.externally_connectable.matches = manifest.externally_connectable.matches.filter((m) => m.startsWith('https://'))
}
writeFileSync(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n')

// 4. Zip (python3's zipfile: no extra dependency; files at the zip root as the store expects)
const zipName = `cheat-sheet-maker-${manifest.version}.zip`
rmSync(join(root, zipName), { force: true })
execFileSync(
  'python3',
  ['-c', `
import os, sys, zipfile
src, dst = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(dst, 'w', zipfile.ZIP_DEFLATED) as z:
    for base, _, files in os.walk(src):
        for f in sorted(files):
            p = os.path.join(base, f)
            z.write(p, os.path.relpath(p, src))
`, out, join(root, zipName)],
  { stdio: 'inherit' },
)

console.log(`✓ ${zipName} (version ${manifest.version})`)
console.log(`  host_permissions: ${manifest.host_permissions.join(', ')}`)
console.log(`  dropped: key, ${dropped.join(', ')}`)
