/** Open a blank local page with the same stylesheet and imports as the demo. */
export async function openFixturePage(page, path) {
  await page.route('**' + path, route => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><html><head>
      <link rel="stylesheet" href="/styles/carousel.css">
      <script type="importmap">{"imports":{"@shelamkoff/event-bus":"/demo-assets/event-bus/index.js"}}</script>
      </head><body></body></html>`,
  }))
  await page.goto(path)
}
