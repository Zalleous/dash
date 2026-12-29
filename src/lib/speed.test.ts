import { afterEach, expect, test, vi } from 'vitest';
import { Limited, speed } from './speed.ts';

afterEach(() => vi.unstubAllGlobals());

/* A server that answers the nth download with `nth(n)`, and everything else at once. */
const server = (nth: (n: number) => Response, headers = {}) => {
	let n = 0;
	vi.stubGlobal('fetch', async (url: string) => (url === '/down?25000000' ? nth(n++) : new Response('', { headers })));
	return speed('/down?', '/up', 1_000_000);
};

test('one refused download fails the test, with the time to wait for', async () => {
	const at = Date.now();
	const e = await server((n) => (n === 2 ? new Response('', { status: 429, headers: { 'retry-after': '60' } }) : new Response('x'))).catch((e) => e);
	expect(e).toBeInstanceOf(Limited);
	expect(e.until - at).toBeGreaterThanOrEqual(60_000);
	expect(e.until - at).toBeLessThan(65_000);
});

test('another failed download leaves the result of the rest', async () => {
	expect((await server((n) => (n === 2 ? new Response('', { status: 502 }) : new Response('x')))).down).toBeGreaterThan(0);
});

test("ping leaves out the server's own time", async () => {
	const { ping } = await server(() => new Response('x'), { 'server-timing': 'cfSpeedEdge;dur=100, cfSpeedWorker;dur=900, cfL4;desc="?rtt=5"' });
	expect(ping).toBeLessThan(-900);
});
