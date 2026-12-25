import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'

const publicFiles = ['/manifest.webmanifest', '/mark.svg', '/icon-192.png', '/icon-512.png']

export function offlineShell() {
  return {
    name: 'krikbuzz-offline-shell',
    apply: 'build',
    enforce: 'post',
    async generateBundle(_options, bundle) {
      const template = await readFile(new URL('./serviceWorker.js', import.meta.url), 'utf8')
      const assets = Object.keys(bundle).filter(name => name.startsWith('assets/')).sort()
      const files = ['/index.html', ...publicFiles, ...assets.map(name => '/' + name)]
      const hash = createHash('sha256').update(template).update(JSON.stringify(files))
      hash.update(await readFile(new URL('../index.html', import.meta.url)))
      for (const path of publicFiles) {
        hash.update(await readFile(new URL('../public' + path, import.meta.url)))
      }
      const version = hash.digest('hex').slice(0, 16)
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: 'const version = ' + JSON.stringify(version) +
          '\nconst shellFiles = ' + JSON.stringify(files) + '\n' + template,
      })
    },
  }
}
