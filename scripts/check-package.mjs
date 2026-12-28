import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const workspace = await mkdtemp(join(tmpdir(), 'carousel-package-'))
const npm = process.env.npm_execpath
const tsc = fileURLToPath(import.meta.resolve('typescript/bin/tsc'))

function run(args, cwd = workspace) {
  try {
    return execFileSync(process.execPath, args, { cwd, encoding: 'utf8' })
  } catch (error) {
    process.stderr.write(error.stdout ?? '')
    process.stderr.write(error.stderr ?? '')
    throw error
  }
}

try {
  assert.ok(npm, 'Run the package check with npm run test:package')
  const [pack] = JSON.parse(run([npm, 'pack', '--json', '--pack-destination', workspace], root))
  const paths = pack.files.map(({ path }) => path)
  for (const required of ['dist/src/index.js', 'dist/src/index.d.ts', 'dist/styles/carousel.css', 'LICENSE']) {
    assert.ok(paths.includes(required), `${required} is missing from the archive`)
  }
  assert.ok(paths.every(path => path.startsWith('dist/')
    || ['package.json', 'README.md', 'README.ru.md', 'LICENSE'].includes(path)))

  await writeFile(join(workspace, 'package.json'), JSON.stringify({ private: true, type: 'module' }))
  run([npm, 'install', '--ignore-scripts', '--no-audit', '--no-fund', join(workspace, pack.filename)])
  run(['--input-type=module', '-e', `
    import assert from 'node:assert/strict'
    import { readFileSync } from 'node:fs'
    import { Carousel, carouselStylesUrl, createAutoScroll, createSurfacePageTurn } from '@shelamkoff/carousel'
    assert.equal(typeof globalThis.document, 'undefined')
    assert.equal(typeof Carousel, 'function')
    assert.equal(typeof createAutoScroll, 'function')
    assert.equal(typeof createSurfacePageTurn, 'function')
    assert.equal(carouselStylesUrl, import.meta.resolve('@shelamkoff/carousel/styles.css'))
    assert.match(readFileSync(new URL(carouselStylesUrl), 'utf8'), /\\.carousel__viewport/)
    const manifest = JSON.parse(readFileSync(new URL(import.meta.resolve('@shelamkoff/carousel/package.json')), 'utf8'))
    assert.equal(manifest.version, ${JSON.stringify(pack.version)})
  `])

  const fixtures = join(root, 'type-tests')
  const consumers = (await readdir(fixtures)).filter(name => name.endsWith('.types.mts'))
  assert.ok(consumers.length, 'Public TypeScript fixtures are missing')
  for (const name of consumers) {
    const source = await readFile(join(fixtures, name), 'utf8')
    await writeFile(join(workspace, name), source.replaceAll('../src/index.js', '@shelamkoff/carousel'))
  }
  for (const [module, resolution] of [['NodeNext', 'NodeNext'], ['ESNext', 'Bundler']]) {
    run([tsc, '--noEmit', '--strict', '--noUncheckedSideEffectImports', '--module', module, '--moduleResolution', resolution,
      '--target', 'ES2022', '--lib', 'ES2022,DOM', ...consumers])
  }
  console.log(`Verified ${pack.filename} (${paths.length} files), installed ESM, CSS, NodeNext and Bundler types`)
} finally {
  await rm(workspace, { recursive: true, force: true })
}
