import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';

test('typing /w keeps the same options before and after the server replies', async ({ page }) => {
    const resources = new URL('../pelican-cmd-suggest/resources/', import.meta.url);
    let unblock;
    const pending = new Promise(resolve => { unblock = resolve; });
    await page.route('http://console.test/**', async route => {
        const path = new URL(route.request().url()).pathname;
        if (path === '/') {
            return route.fulfill({ contentType: 'text/html', body: `
                <meta name="pelican-command-suggestions" content="/suggest">
                <link rel="stylesheet" href="/css/command-suggestions.css">
                <input id="send-command">
                <script type="module" src="/js/command-suggestions.js"></script>` });
        }
        if (path !== '/suggest') {
            return route.fulfill({ path: fileURLToPath(new URL(path.slice(1), resources)) });
        }
        const { requestId, value } = route.request().postDataJSON();
        if (value === '/w') await pending;
        const words = value === '/' ? ['time', 'w', 'weather', 'whitelist']
            : value === '/w' ? ['weather', 'whitelist'] : ['time'];
        return route.fulfill({ json: {
            requestId, start: 1, length: value.length - 1, suggestions: words.map(text => ({ text })),
        } });
    });

    await page.goto('http://console.test/');
    const input = page.locator('#send-command');
    const options = page.getByRole('option');
    await input.fill('/');
    await expect(options).toHaveText(['time', 'w', 'weather', 'whitelist']);

    await input.press('w');
    await input.press('Backspace');
    await expect(options).toHaveText(['time', 'w', 'weather', 'whitelist']);

    const reply = page.waitForResponse(r => r.url().endsWith('/suggest') && r.request().postDataJSON().value === '/w');
    await input.press('w');
    const preview = await options.allTextContents();
    unblock();
    await reply;
    await expect(options).toHaveText(['weather', 'whitelist']);
    expect(preview).toEqual(['weather', 'whitelist']);
});
