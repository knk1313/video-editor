// エンドツーエンドのテスト。開発用のサーバーを起動し、インストール済みの Google Chrome で操作する。
// 実行：npm run e2e（Google Chrome が必要。初回は npx playwright install chrome でも入る）
import assert from 'node:assert/strict'
import http from 'node:http'
import { chromium, devices, webkit } from 'playwright'
import { createServer } from 'vite'

const MB = '/node_modules/mediabunny/dist/bundles/mediabunny.mjs'
const results = []
const step = async (name, fn) => {
  const t0 = Date.now()
  try {
    await fn()
    results.push(`✓ ${name}（${((Date.now() - t0) / 1000).toFixed(1)}秒）`)
  } catch (e) {
    results.push(`✗ ${name}\n    ${String(e?.message ?? e).split('\n').slice(0, 6).join('\n    ')}`)
    process.exitCode = 1
  }
}

const server = await createServer({ server: { port: 0, strictPort: false }, logLevel: 'error' })
await server.listen()
const URL = server.resolvedUrls.local[0]
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--autoplay-policy=no-user-gesture-required'] })

// ---- テスト用の動画：12秒、1280×720、30fps。フレームの番号を灰色の濃さで、秒ごとに周波数の違う音を入れる ----
async function makeSource(page) {
  return page.evaluate(async (MB) => {
    const M = await import(MB)
    const W = 1280, H = 720, FPS = 30, SEC = 12, SR = 48000
    const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H
    const ctx = canvas.getContext('2d')
    const output = new M.Output({ format: new M.Mp4OutputFormat({ fastStart: 'in-memory' }), target: new M.BufferTarget() })
    const vs = new M.CanvasSource(canvas, { codec: 'avc', quality: M.QUALITY_VERY_HIGH })
    const as = new M.AudioBufferSource({ codec: 'aac', quality: M.QUALITY_HIGH })
    output.addVideoTrack(vs, { frameRate: FPS }); output.addAudioTrack(as)
    await output.start()
    const audio = async () => {
      for (let s = 0; s < SEC; s++) {
        const ab = new AudioBuffer({ length: SR, numberOfChannels: 2, sampleRate: SR })
        for (let c = 0; c < 2; c++) { const d = ab.getChannelData(c); for (let i = 0; i < SR; i++) d[i] = 0.4 * Math.sin((2 * Math.PI * (440 + s * 50) * (s * SR + i)) / SR) }
        await as.add(ab)
      }
      as.close()
    }
    const video = async () => {
      for (let n = 0; n < SEC * FPS; n++) {
        const s = Math.floor(n / FPS), f = n % FPS
        ctx.fillStyle = `hsl(${(n / FPS) * 30}, 50%, 30%)`; ctx.fillRect(0, 0, W, H)
        ctx.fillStyle = `rgb(${s * 20},${s * 20},${s * 20})`; ctx.fillRect(480, 280, 140, 160)
        ctx.fillStyle = `rgb(${f * 8},${f * 8},${f * 8})`; ctx.fillRect(660, 280, 140, 160)
        await vs.add(n / FPS, 1 / FPS)
      }
      vs.close()
    }
    await Promise.all([audio(), video()])
    await output.finalize()
    const bytes = new Uint8Array(output.target.buffer); let bin = ''
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
    return btoa(bin)
  }, MB)
}

/** 書き出した MP4 を読み直し、各時刻のフレームが元の動画の何秒かと、音の周波数を返す */
async function inspect(page, b64, times, audioTimes) {
  return page.evaluate(async ({ MB, b64, times, audioTimes }) => {
    const M = await import(MB)
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
    const input = new M.Input({ source: new M.BufferSource(bytes.buffer), formats: M.ALL_FORMATS })
    const vt = await input.getPrimaryVideoTrack(); const at = await input.getPrimaryAudioTrack()
    const sink = new M.CanvasSink(vt)
    const src = []
    for (const t of times) {
      const { canvas } = await sink.getCanvas(t + 0.5 / 30)
      const c = canvas.getContext('2d', { willReadFrequently: true })
      src.push(Math.round(c.getImageData(560, 360, 1, 1).data[0] / 20) + Math.round(c.getImageData(720, 360, 1, 1).data[0] / 8) / 30)
    }
    const hz = []
    const asink = new M.AudioBufferSink(at)
    for (const t of audioTimes) {
      let z = 0, n = 0, sr = 48000, prev = 0
      for await (const { buffer } of asink.buffers(t, t + 0.3)) {
        const d = buffer.getChannelData(0); sr = buffer.sampleRate
        for (let i = 0; i < d.length; i++) { if (prev < 0 && d[i] >= 0) z++; prev = d[i] }
        n += d.length
      }
      hz.push(Math.round((z * sr) / n))
    }
    return { duration: await input.computeDuration(), frames: (await vt.computePacketStats()).packetCount, w: vt.displayWidth, h: vt.displayHeight, vcodec: await vt.getCodec(), acodec: at && (await at.getCodec()), src, hz }
  }, { MB, b64, times, audioTimes })
}

const shift = async (page, n) => { for (let i = 0; i < n; i++) await page.keyboard.press('Shift+ArrowRight') }
const clipRanges = (page) => page.$$eval('[role=option]', (els) => els.map((e) => e.getAttribute('aria-label').replace(/^.*元の動画の /, '')))

// ---------------------------------------------------------------------------
const desk = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true })
const page = await desk.newPage()
const pageErrors = []
page.on('pageerror', (e) => pageErrors.push(e.message))
await page.goto(URL)
const source = Buffer.from(await makeSource(page), 'base64')

await step('開けないファイルを開くと、エラーを表示する', async () => {
  await page.setInputFiles('input[type=file]', { name: 'broken.mp4', mimeType: 'video/mp4', buffer: Buffer.from('not a video'.repeat(100)) })
  const alert = await page.waitForSelector('[role=alert]', { timeout: 10000 })
  assert.match(await alert.textContent(), /開けない形式/)
  await page.click('button[aria-label="エラーを閉じる"]')
})

await step('続けて2つのファイルを開くと、後に選んだほうを開く', async () => {
  const p = await desk.newPage()
  await p.goto(URL)
  await p.evaluate(async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
    const input = document.querySelector('input[type=file]')
    for (const name of ['first.mp4', 'second.mp4']) {
      const dt = new DataTransfer()
      dt.items.add(new File([bytes], name, { type: 'video/mp4' }))
      input.files = dt.files
      input.dispatchEvent(new Event('change', { bubbles: true }))
    }
  }, source.toString('base64'))
  await p.waitForSelector('section[aria-label="タイムライン"]')
  await p.waitForTimeout(500)
  assert.match(await p.textContent('header'), /second\.mp4/)
  await p.close()
})

await step('動画を開き、情報とタイムラインを表示する', async () => {
  await page.setInputFiles('input[type=file]', { name: 'source.mp4', mimeType: 'video/mp4', buffer: source })
  await page.waitForSelector('section[aria-label="タイムライン"]')
  const header = await page.textContent('header')
  assert.match(header, /1280×720、30 fps、H\.264、AAC/)
  assert.deepEqual(await clipRanges(page), ['00:00.00〜00:12.00'])
})

await step('表示倍率のボタンや End キーで、再生位置が画面の外へ消えない。「全体を表示する」で、始まりから見える', async () => {
  const inView = () => page.evaluate(() => {
    const box = document.querySelector('.tl-scroll').getBoundingClientRect(), x = document.querySelector('.tl-playhead').getBoundingClientRect().left
    return x >= box.left && x <= box.right
  })
  await page.keyboard.press('Home'); await shift(page, 9)
  for (let i = 0; i < 3; i++) await page.click('button[aria-label="タイムラインを拡大する"]')
  await page.waitForTimeout(100)
  assert.ok(await inView(), '拡大すると、再生位置が見えなくなる')
  for (const key of ['Home', 'End']) {
    await page.keyboard.press(key); await page.waitForTimeout(100)
    assert.ok(await inView(), `${key} キーを押すと、再生位置が見えなくなる`)
  }
  await page.click('button[aria-label="タイムラインの全体を表示する"]'); await page.waitForTimeout(100)
  assert.equal(await page.evaluate(() => document.querySelector('.tl-scroll').scrollLeft), 0)
  await page.evaluate(() => document.activeElement.blur())
})

await step('範囲の削除、分割、ドラッグでの並べ替え、拡大、元に戻す', async () => {
  await page.keyboard.press('Home'); await shift(page, 2); await page.keyboard.press('i'); await shift(page, 2); await page.keyboard.press('o')
  await page.keyboard.press('Delete')
  await page.keyboard.press('Home'); await shift(page, 5); await page.keyboard.press('s')
  assert.deepEqual(await clipRanges(page), ['00:00.00〜00:02.00', '00:04.00〜00:07.00', '00:07.00〜00:12.00'])
  const clips = page.locator('[role=option]')
  const b3 = await clips.nth(2).boundingBox(), b2 = await clips.nth(1).boundingBox()
  await page.mouse.move(b3.x + b3.width / 2, b3.y + 40); await page.mouse.down()
  await page.mouse.move(b3.x + b3.width / 2 - 30, b3.y + 40, { steps: 5 }); await page.mouse.move(b2.x + 10, b3.y + 40, { steps: 10 }); await page.mouse.up()
  assert.deepEqual(await clipRanges(page), ['00:00.00〜00:02.00', '00:07.00〜00:12.00', '00:04.00〜00:07.00'])
  await clips.nth(1).click({ position: { x: 40, y: 40 } })
  await page.locator('aside').getByRole('radio', { name: '200%' }).check()
  // ラジオボタンを押した直後でも、⌘Z で元に戻せる
  await page.keyboard.press('Meta+z')
  assert.doesNotMatch(await clips.nth(1).textContent(), /200%/)
  await page.keyboard.press('Meta+Shift+z')
  assert.match(await clips.nth(1).textContent(), /200%/)
  await page.evaluate(() => document.activeElement.blur())
})

await step('範囲の端を、反対の端を越えてドラッグしても、反対の端は動かない', async () => {
  await page.keyboard.press('Home'); await shift(page, 2); await page.keyboard.press('i'); await shift(page, 2); await page.keyboard.press('o')
  const start = page.locator('.tl-handle').first()
  const sb = await start.boundingBox(), eb = await page.locator('.tl-handle').last().boundingBox()
  await page.mouse.move(sb.x + sb.width / 2, sb.y + sb.height / 2); await page.mouse.down()
  await page.mouse.move(eb.x + 120, sb.y + sb.height / 2, { steps: 12 }); await page.mouse.up()
  const label = await page.locator('section[aria-label="編集の操作"] p').first().textContent()
  assert.match(label, /範囲 00:04\.00〜/, label)
  await page.keyboard.press('Escape')
})

await step('クリップの境目をまたいで、途切れずに再生する', async () => {
  await page.keyboard.press('Home'); await shift(page, 1)
  await page.keyboard.press('Space')
  const samples = await page.evaluate(async () => {
    const out = []; const t0 = performance.now()
    while (performance.now() - t0 < 2000) {
      out.push([performance.now() - t0, document.querySelector('[aria-label="再生位置"] span').textContent])
      await new Promise((r) => setTimeout(r, 40))
    }
    return out
  })
  await page.keyboard.press('Space')
  let stall = 0, last = null, since = 0
  for (const [ms, ph] of samples) if (ph !== last) { stall = Math.max(stall, ms - since); last = ph; since = ms }
  assert.ok(stall < 300, `再生位置が ${Math.round(stall)}ms 止まった`)
  assert.ok(samples.at(-1)[1] > '00:02.50', `2秒の境目を越えていない：${samples.at(-1)[1]}`)
})

await step('書き出しを途中で中止できる', async () => {
  await page.locator('header button:has-text("書き出す")').click()
  await page.locator('dialog label', { hasText: '書き出した後にダウンロードする' }).click()
  await page.getByRole('dialog').getByRole('button', { name: '書き出す', exact: true }).click()
  await page.waitForSelector('dialog[open] progress')
  await page.getByRole('button', { name: '書き出しを中止する' }).click()
  await page.waitForSelector('text=書き出しを中止しました', { timeout: 10000 })
})

await step('書き出した MP4 が、編集のとおりの順番、拡大、音声になっている', async () => {
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 120000 }), page.getByRole('dialog').getByRole('button', { name: '書き出す', exact: true }).click()])
  const path = await dl.path()
  const b64 = (await import('node:fs')).readFileSync(path).toString('base64')
  const r = await inspect(page, b64, [0.5, 1.0, 2.5, 3.0, 6.5, 7.2, 8.0, 9.9], [1.5, 3.5, 8.5])
  assert.equal(r.frames, 300)
  assert.equal(`${r.w}x${r.h} ${r.vcodec} ${r.acodec}`, '1280x720 avc aac')
  assert.deepEqual(r.src.map((v) => +v.toFixed(2)), [0.5, 1, 7.5, 8, 11.5, 4.2, 5, 6.9])
  for (const [got, want] of r.hz.map((h, i) => [h, [490, 840, 690][i]])) assert.ok(Math.abs(got - want) < 15, `音の周波数 ${got}Hz（期待 ${want}Hz）`)
  await page.getByRole('dialog').getByRole('button', { name: '閉じる', exact: true }).last().click()
})

await step('削除した後、トーストの「元に戻す」で戻せる', async () => {
  const before = await clipRanges(page)
  await page.locator('[role=option]').nth(1).click({ position: { x: 40, y: 40 } })
  await page.keyboard.press('Delete')
  assert.equal((await clipRanges(page)).length, before.length - 1)
  await page.getByRole('button', { name: '元に戻す' }).last().click()
  assert.deepEqual(await clipRanges(page), before)
})

await step('キーボードでクリップを選んで動かせる', async () => {
  await page.locator('[role=option]').first().focus()
  await page.keyboard.press('ArrowRight'); await page.waitForTimeout(100)
  await page.keyboard.press('Alt+ArrowLeft'); await page.waitForTimeout(100)
  assert.deepEqual((await clipRanges(page)).slice(0, 2), ['00:07.00〜00:12.00', '00:00.00〜00:02.00'])
  // マウスで選んだクリップも、同じキーで動かせる
  await page.evaluate(() => document.activeElement.blur())
  await page.locator('[role=option]').first().click({ position: { x: 40, y: 40 } })
  await page.keyboard.press('Alt+ArrowRight'); await page.waitForTimeout(100)
  assert.deepEqual((await clipRanges(page)).slice(0, 2), ['00:00.00〜00:02.00', '00:07.00〜00:12.00'])
})
await desk.close()

// ---------------------------------------------------------------------------
await step('スマートフォン：はみ出さず、指でスクロール、選択、長押しの並べ替え、2本指の拡大ができる', async () => {
  const ctx = await browser.newContext({ ...devices['Pixel 7'] })
  const p = await ctx.newPage()
  p.on('pageerror', (e) => pageErrors.push(e.message))
  await p.goto(URL)
  await p.setInputFiles('input[type=file]', { name: 'source.mp4', mimeType: 'video/mp4', buffer: source })
  await p.waitForSelector('section[aria-label="タイムライン"]'); await p.waitForTimeout(500)
  const [sw, iw] = await p.evaluate(() => [document.documentElement.scrollWidth, innerWidth])
  assert.equal(sw, iw)
  await p.keyboard.press('Home'); await shift(p, 4); await p.keyboard.press('s'); await shift(p, 4); await p.keyboard.press('s')
  const cdp = await ctx.newCDPSession(p)
  const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts })
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const y = (await p.locator('[role=option]').first().boundingBox()).y + 40
  const width0 = (await p.locator('[role=option]').first().boundingBox()).width
  // 2本指で広げる
  await touch('touchStart', [{ x: 130, y, id: 0 }, { x: 170, y, id: 1 }])
  for (let d = 25; d <= 45; d += 5) { await touch('touchMove', [{ x: 150 - d, y, id: 0 }, { x: 150 + d, y, id: 1 }]); await sleep(16) }
  await touch('touchEnd', [])
  await sleep(200)
  assert.ok((await p.locator('[role=option]').first().boundingBox()).width > width0 * 1.5, '2本指で広げても拡大しない')
  // なぞるとスクロールする
  await p.evaluate(() => (document.querySelector('.tl-scroll').scrollLeft = 0))
  await touch('touchStart', [{ x: 300, y }])
  for (let k = 1; k <= 8; k++) { await touch('touchMove', [{ x: 300 - k * 25, y }]); await sleep(16) }
  await touch('touchEnd', []); await sleep(400)
  assert.ok((await p.evaluate(() => document.querySelector('.tl-scroll').scrollLeft)) > 50, 'なぞってもスクロールしない')
  // 軽く押すと選ぶ、長押しして動かすと並べ替える
  await p.evaluate(() => (document.querySelector('.tl-scroll').scrollLeft = 0)); await sleep(100)
  const c1 = await p.locator('[role=option]').nth(1).boundingBox()
  await touch('touchStart', [{ x: c1.x + 80, y }]); await sleep(80); await touch('touchEnd', []); await sleep(200)
  assert.equal(await p.locator('[role=option]').nth(1).getAttribute('aria-selected'), 'true')
  await touch('touchStart', [{ x: c1.x + 80, y }]); await sleep(500)
  for (let k = 1; k <= 14; k++) { await touch('touchMove', [{ x: c1.x + 80 - k * 25, y }]); await sleep(16) }
  await touch('touchEnd', []); await sleep(300)
  assert.equal((await clipRanges(p))[0], '00:04.00〜00:08.00')
  await ctx.close()
})

await step('claude.ai のページの中（iframe）では、ページの保存の機能で保存する', async () => {
  const host = http.createServer((_, res) => {
    res.setHeader('content-type', 'text/html')
    res.end(`<!doctype html><body style="margin:0"><iframe src="${URL}" sandbox="allow-scripts allow-same-origin" style="border:0;width:100vw;height:100vh"></iframe></body>`)
  })
  await new Promise((r) => host.listen(0, r))
  const ctx = await browser.newContext({ ...devices['Pixel 7'] })
  await ctx.addInitScript(() => {
    if (window.self === window.top) return
    window.__saved = []
    window.claude = { use: async (n) => (n === 'downloads' ? { save: async ({ filename, data }) => (window.__saved.push({ filename, size: data.size }), { status: 'saved' }) } : null) }
  })
  const p = await ctx.newPage()
  p.on('download', () => pageErrors.push('iframe の中で、ブラウザーのダウンロードが始まった'))
  await p.goto(`http://localhost:${host.address().port}/`)
  const f = p.frameLocator('iframe')
  await f.locator('input[type=file]').setInputFiles({ name: 'source.mp4', mimeType: 'video/mp4', buffer: source })
  await f.locator('section[aria-label="タイムライン"]').waitFor()
  await f.locator('header button:has-text("書き出す")').click()
  assert.equal(await f.locator('text=保存先を選んでから書き出す').count(), 0)
  await f.getByRole('dialog').getByRole('button', { name: '書き出す', exact: true }).click()
  await f.getByRole('button', { name: '動画を保存する' }).click()
  await f.locator('text=動画を保存しました。').waitFor({ timeout: 60000 })
  const saved = await p.frames().find((fr) => fr.url().startsWith(URL)).evaluate(() => window.__saved)
  assert.equal(saved.length, 1)
  assert.equal(saved[0].filename, 'source_edited.mp4')
  await ctx.close()
  host.close()
})

// WebKit（iPhone の Safari と同じエンジン）。入っていなければ飛ばす（npx playwright install webkit で入る）
let wk = null
try {
  wk = await webkit.launch()
} catch {
  results.push('- WebKit が入っていないので、WebKit のテストを飛ばした')
}
if (wk) {
  await step('WebKit（iPhone の画面）：開いて、書き出せる', async () => {
    const ctx = await wk.newContext({ ...devices['iPhone 15'], acceptDownloads: true })
    const p = await ctx.newPage()
    p.on('pageerror', (e) => pageErrors.push(`[WebKit] ${e.message}`))
    await p.goto(URL)
    await p.setInputFiles('input[type=file]', { name: 'source.mp4', mimeType: 'video/mp4', buffer: source })
    await p.waitForSelector('section[aria-label="タイムライン"]', { timeout: 30000 })
    await p.locator('header button:has-text("書き出す")').click()
    const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 120000 }), p.getByRole('dialog').getByRole('button', { name: '書き出す', exact: true }).click()])
    const b64 = (await import('node:fs')).readFileSync(await dl.path()).toString('base64')
    // 読み直しは Chrome で行う
    const checker = await browser.newPage()
    await checker.goto(URL)
    const r = await inspect(checker, b64, [0.5, 5, 11.5], [1.5])
    await checker.close()
    assert.equal(r.frames, 360)
    assert.deepEqual(r.src.map((v) => +v.toFixed(2)), [0.5, 5, 11.5])
    await ctx.close()
  })
  await wk.close()
}

await step('ページでエラーが起きていない', async () => {
  assert.deepEqual(pageErrors, [])
})

await browser.close()
await server.close()
console.log(results.join('\n'))
