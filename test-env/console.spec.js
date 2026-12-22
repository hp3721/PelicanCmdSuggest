import { execFileSync } from 'node:child_process';
import { test, expect } from '@playwright/test';

test('Wings console and live Brigadier completion', async ({ page }) => {
    test.setTimeout(150_000);
    const id = process.env.PCS_SERVER;
    if (!/^[a-f0-9]{8}$/.test(id ?? '')) throw new Error('Set PCS_SERVER to the test server short UUID');
    const url = `http://localhost:8088/server/${id}/console`;
    const commands = [];
    let authenticated = false;
    let listedPlayers = false;
    page.on('websocket', socket => {
        if (!socket.url().includes('/ws')) return;
        socket.on('framesent', ({ payload }) => {
            const { event, args } = JSON.parse(payload);
            if (event === 'send command') commands.push(args[0]);
        });
        socket.on('framereceived', ({ payload }) => {
            const { event, args } = JSON.parse(payload);
            if (event === 'auth success') authenticated = true;
            if (event === 'console output' && commands.includes('list') && /players online/i.test(args[0])) {
                listedPlayers = true;
            }
        });
    });

    const probes = [];
    page.on('response', response => {
        if (response.url().endsWith('/command-suggestions') && response.request().method() === 'POST'
            && response.request().postDataJSON().value === 'ti') probes.push(response.status());
    });
    await page.goto(url);
    await page.locator('input[id$=".login"]').fill('admin@example.test');
    await page.locator('input[type=password]').fill('pelican-test-password');
    await page.locator('input[type=password]').press('Enter');
    await page.waitForURL(u => !u.pathname.includes('login'), { timeout: 20_000 });
    if (page.url() !== url) await page.goto(url);

    const input = page.locator('#send-command');
    await expect.poll(() => authenticated, { timeout: 30_000 }).toBe(true);
    await expect(input).toBeEditable({ timeout: 30_000 });
    async function complete(value, expected) {
        const response = page.waitForResponse(r =>
            r.url().endsWith('/command-suggestions') && r.request().method() === 'POST'
            && r.request().postDataJSON().value === value);
        await input.fill(value);
        const result = await response;
        expect(result.status()).toBe(200);
        if (value === 'tim') {
            const bad = await page.request.post(result.url(), {
                headers: { 'X-CSRF-TOKEN': result.request().headers()['x-csrf-token'], Accept: 'application/json' },
                data: { value, cursor: 3, requestId: 'invalid', command: 'list' },
            });
            expect(bad.status()).toBe(422);
        }
        const data = await result.json();
        console.log('Suggestion HTTP round trip', value, Math.round(result.request().timing().responseEnd), 'ms');
        expect(data.suggestions.map(s => s.text)).toContain(expected);
        await expect(page.getByRole('option', { name: expected, exact: true })).toBeVisible();
    }
    const identity = action => execFileSync('docker', ['exec', 'pcs-e2e-panel-1', 'php', '/tmp/fixture.php', action],
        { encoding: 'utf8' }).trim();
    if (process.env.PCS_LOADER === 'fabric') {
        await input.fill('tim');
        await expect.poll(() => probes.length, { timeout: 15_000 }).toBeGreaterThan(0);
        expect(probes).not.toContain(200);
        await expect(page.locator('.pelican-cmd-suggest-list, .pelican-cmd-suggest-inline')).toHaveCount(0);
        await input.fill('');
        identity('restart');
        await input.focus();
        await expect.poll(() => probes.includes(200), { timeout: 75_000 }).toBe(true);
    }
    await complete('tim', 'time');
    const dropdown = page.getByRole('listbox');
    const selected = dropdown.getByRole('option', { selected: true });
    await expect(selected).toHaveText('time');
    const suffix = page.locator('.pelican-cmd-suggest-inline-suffix');
    await expect(suffix).toBeVisible();
    await expect(suffix).toHaveText('e');
    const gap = await dropdown.evaluate(list =>
        document.querySelector('#send-command').getBoundingClientRect().top - list.getBoundingClientRect().bottom);
    expect(Math.abs(gap - 4)).toBeLessThan(1);
    expect(identity('identity')).toBe('-1');
    expect(identity('session')).toBe('-1');
    const original = identity('fingerprint');
    expect(original).toMatch(/^[a-f0-9]{64}$/);
    await input.press('Tab');
    await expect(input).toHaveValue('time');
    await complete('time ', 'set');
    const options = dropdown.getByRole('option');
    await expect(options.nth(1)).toBeVisible();
    await expect(options.first()).toHaveAttribute('aria-selected', 'true');
    await input.press('ArrowDown');
    await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true');
    await expect(selected).toHaveCount(1);
    await expect(input).toHaveValue('time ');
    await input.press('ArrowUp');
    await expect(options.first()).toHaveAttribute('aria-selected', 'true');
    await expect(input).toHaveValue('time ');
    await input.press('Escape');
    await expect(dropdown).toBeHidden();
    await complete('gamemode c', 'creative');
    await input.press('Tab');
    await expect(input).toHaveValue('gamemode creative');
    expect(identity('rotate')).toBe(original);
    await complete('/tim', 'time');
    expect(identity('fingerprint')).not.toBe(original);
    expect(identity('identity')).toBe('-1');
    await input.press('Tab');
    await expect(input).toHaveValue('/time');
    expect(commands).toEqual([]);

    await input.fill('list');
    await input.press('Enter');
    await expect.poll(() => commands).toEqual(['list']);
    await expect.poll(() => listedPlayers, { timeout: 15_000 }).toBe(true);
    await expect(input).toHaveValue('');
    await expect(dropdown).toBeHidden();
    await input.press('ArrowUp');
    await expect(input).toHaveValue('list');
    await input.press('ArrowDown');
    await expect(input).toHaveValue('');
    expect(commands).toEqual(['list']);
    // The admin switch changes only this server and never sends a console command.
    await page.goto(`http://localhost:8088/admin/servers/${process.env.PCS_SERVER_ID}`);
    const settings = page.getByRole('button', { name: 'Command Suggestions', exact: true });
    await expect(settings).toHaveCount(0);
    await page.goto(page.url() + '/edit');
    await expect(settings).toBeHidden();
    await page.getByRole('tab', { name: 'Actions', exact: true }).click();
    await expect(settings).toBeVisible();
    for (const on of [true, false]) {
        await settings.click();
        const toggle = page.getByRole('switch', { name: 'Enable console command suggestions' });
        await expect(toggle).toHaveAttribute('aria-checked', String(on));
        const version = page.getByRole('textbox', { name: 'Minecraft version', exact: true });
        if (on) await expect(version).toHaveValue(process.env.PCS_VERSION);
        await toggle.click();
        if (!on) await expect(version).toHaveValue(process.env.PCS_VERSION);
        await expect(toggle).toHaveAttribute('aria-checked', String(!on));
        await page.getByRole('button', { name: 'Submit', exact: true }).click();
        await expect(toggle).toBeHidden();
        if (on) expect(identity('session')).toBe('-2');
        await expect(page.getByText(on ? /Suggestions disabled/ : /Suggestions enabled/).first()).toBeVisible();
    }

    await page.goto('http://localhost:8088/admin/nodes/' + identity('node'));
    const strategy = page.locator('select[id$=".strategy"]');
    for (const [previous, next] of [['default', 'custom'], ['custom', 'docker'], ['docker', 'default']]) {
        await page.getByText('Command Suggestions', { exact: true }).first().click();
        await expect(strategy).toHaveValue(previous);
        const host = page.getByLabel('Hostname or IP address');
        if (previous === 'custom') await expect(host).toHaveValue('backend.internal');
        await strategy.selectOption(next);
        if (next === 'custom') await host.fill('backend.internal');
        else await expect(host).toBeHidden();
        await page.getByRole('button', { name: 'Submit', exact: true }).click();
        await expect(strategy).toBeHidden();
    }
});
