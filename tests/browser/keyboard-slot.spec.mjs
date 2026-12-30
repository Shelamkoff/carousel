import { test, expect } from '@playwright/test'

for (const mode of ['open', 'closed']) {
  test(`document keyboard follows a focused control assigned to a slide slot (${mode})`, async ({ page }) => {
    await page.goto('/tests/browser/lifecycle.html')
    await expect(page.locator('body')).toHaveAttribute('data-status', 'pass')
    await page.evaluate(async mode => {
      const { Carousel, createKeyboard } = await import('/src/index.js')
      const component = document.body.appendChild(document.createElement('div'))
      const shadow = component.attachShadow({ mode })
      const host = shadow.appendChild(document.createElement('section'))
      host.style.width = '500px'
      const slot = document.createElement('slot')
      slot.name = 'slide'
      const outside = shadow.appendChild(document.createElement('slot'))
      outside.name = 'outside'
      for (const [id, tag, name] of [
        ['outside', 'button', 'outside'], ['editor', 'input', 'slide'], ['control', 'button', 'slide'],
      ]) {
        const element = component.appendChild(document.createElement(tag))
        element.id = id
        element.slot = name
      }
      window.slotCarousel = new Carousel(host, [{ content: () => slot }, { content: 'Next' }], {
        transitionDuration: 0, plugins: [createKeyboard({ scope: 'document' })],
      })
    }, mode)
    const index = () => page.evaluate(() => window.slotCarousel.getIndex())
    await page.locator('#outside').press('ArrowRight')
    expect(await index()).toBe(0)
    await page.locator('#editor').fill('abc')
    await page.locator('#editor').press('Home')
    await page.locator('#editor').press('ArrowRight')
    expect(await page.locator('#editor').evaluate(el => el.selectionStart)).toBe(1)
    expect(await index()).toBe(0)
    await page.locator('#control').press('ArrowRight')
    expect(await index()).toBe(1)
    await page.evaluate(() => window.slotCarousel.destroy())
  })
}
