import { buildSync } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const source = join(root, 'extension')
const downloads = join(root, 'public', 'downloads')
const baseManifest = JSON.parse(readFileSync(join(source, 'manifest.base.json'), 'utf8'))
const appFiles = ['background.js', 'popup.html', 'popup.css', 'popup.js', 'pause.html', 'pause.css', 'pause.js']

mkdirSync(downloads, { recursive: true })
for (const archive of ['vigil-chrome-brave.zip', 'vigil-firefox.zip']) {
  rmSync(join(downloads, archive), { force: true })
}

const variants = [
  {
    slug: 'vigil-chrome-brave',
    background: { service_worker: 'background.js' },
    manifest: { minimum_chrome_version: '120' },
    archive: 'vigil-chrome-brave.zip',
  },
  {
    slug: 'vigil-firefox',
    background: { scripts: ['background.js'] },
    manifest: {
      browser_specific_settings: {
        gecko: {
          id: 'vigil-focus@vigil.app',
          strict_min_version: '142.0',
          data_collection_permissions: { required: ['authenticationInfo'] },
        },
      },
    },
    archive: 'vigil-firefox.zip',
  },
]

for (const variant of variants) {
  const stage = mkdtempSync(join(tmpdir(), 'vigil-extension-'))
  for (const file of appFiles) cpSync(join(source, file), join(stage, file))
  buildSync({ entryPoints: [join(source, 'letter-entry.js')], bundle: true, format: 'iife', target: 'es2022', outfile: join(stage, 'letter.bundle.js'), legalComments: 'eof' })
  cpSync(join(root, 'shared', 'quill-letter.css'), join(stage, 'letter.css'))
  cpSync(join(root, 'shared', 'fonts'), join(stage, 'fonts'), { recursive: true })
  cpSync(join(root, 'node_modules', 'three', 'LICENSE'), join(stage, 'THREE-LICENSE.txt'))
  cpSync(join(source, 'icons'), join(stage, 'icons'), { recursive: true })
  const manifest = {
    ...baseManifest,
    ...variant.manifest,
    background: variant.background,
  }
  writeFileSync(join(stage, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n')
  const archivePath = join(downloads, variant.archive)
  execFileSync('zip', ['-q', '-r', archivePath, '.'], { cwd: stage })
  rmSync(stage, { recursive: true, force: true })
}

console.log('Packaged Chromium and Firefox extension downloads.')

// Reviewer source contains only build inputs. No Worker configuration, accounts, or local secrets.
const reviewSource = mkdtempSync(join(tmpdir(), 'vigil-review-source-'))
for (const file of ['package.json', 'pnpm-lock.yaml']) cpSync(join(root, file), join(reviewSource, file))
for (const directory of ['extension', 'shared', 'scripts']) cpSync(join(root, directory), join(reviewSource, directory), {recursive: true})
writeFileSync(join(reviewSource, 'BUILD.txt'), 'Install Node.js 24 and pnpm 12. Run pnpm install --frozen-lockfile, then node scripts/package-extensions.mjs. The Chrome/Brave and Firefox ZIPs are written to public/downloads. The letter bundle uses esbuild with the locally installed Three.js package. The font is packaged locally under the included OFL license.\n')
const sourceArchive = join(downloads, 'vigil-extension-source.zip')
rmSync(sourceArchive, {force: true})
execFileSync('zip', ['-q', '-r', sourceArchive, '.'], {cwd: reviewSource})
rmSync(reviewSource, {recursive: true, force: true})
