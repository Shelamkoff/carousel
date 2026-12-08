import { test, expect } from '@playwright/test'

test('built-in navigation remains interactive under strict Trusted Types CSP', async ({ page }) => {
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/__trusted_carousel_controls__', route => route.fulfill({
    contentType: 'text/html',
    headers: { 'Content-Security-Policy': "require-trusted-types-for 'script'; trusted-types 'none'" },
    body: `<!doctype html><html><head>
      <link rel="stylesheet" href="/styles/carousel.css">
      <script type="importmap">{"imports":{"@shelamkoff/event-bus":"/node_modules/@shelamkoff/event-bus/dist/index.js"}}</script>
      </head><body><main id="host" style="width:600px"></main></body></html>`,
  }))
  await page.goto('/__trusted_carousel_controls__')
  await page.evaluate(async () => {
    // Verify that the document actually enforces Trusted Types.
    let rejected = false
    try { document.createElement('div').innerHTML = '<b>test</b>' }
    catch (error) { rejected = error instanceof TypeError }
    if (!rejected) throw new Error('Trusted Types fixture is not enforced')
    const { Carousel, createArrows, createDots, createThumbnails } = await import('/src/index.js')
    const slides = Array.from({ length: 3 }, (_, index) => ({
      id: String(index),
      content: () => {
        const element = document.createElement('article')
        element.textContent = 'Slide ' + (index + 1)
        element.style.height = '100px'
        return element
      },
    }))
    window.trustedCarousel = new Carousel(document.querySelector('#host'), slides, {
      transitionDuration: 0,
      loop: false,
      plugins: [createArrows(), createDots(), createThumbnails()],
    })
  })
  const host = page.locator('#host')
  try {
    await expect(host.locator('.carousel__arrow svg')).toHaveCount(2)
    await expect(host.locator('.carousel__dot')).toHaveCount(3)
    await expect(host.locator('.carousel__thumb')).toHaveCount(3)
    await host.getByRole('button', { name: 'Next slide', exact: true }).click()
    await expect.poll(() => page.evaluate(() => window.trustedCarousel.getIndex())).toBe(1)
    await page.evaluate(() => window.trustedCarousel.refresh())
    await host.getByRole('button', { name: 'Go to slide 3', exact: true }).click()
    await expect.poll(() => page.evaluate(() => window.trustedCarousel.getIndex())).toBe(2)
    await host.getByRole('button', { name: 'Go to page 1', exact: true }).click()
    await expect.poll(() => page.evaluate(() => window.trustedCarousel.getIndex())).toBe(0)
    expect(errors).toEqual([])
  } finally {
    await page.evaluate(() => window.trustedCarousel.destroy())
  }
  await expect(host.locator('.carousel__arrow,.carousel__dot,.carousel__thumb')).toHaveCount(0)
})
