import { hm } from '#lib/time.ts';

export type Speed = { down: number; up: number; ping: number };

/* The server wants no more tests until `until`. Cloudflare does this for an hour after a few in a row from one address. */
export class Limited extends Error {
	until: number;
	constructor(until: number) {
		super(`too many tests, try again after ${hm(until)}`);
		this.until = until;
	}
}

/* Mbit/s of 4 workers together, up to the last byte counted, so one that stalls or fails doesn't drag the result
   down. Cut after 8 s. */
async function rate(work: (count: (bytes: number) => void, signal: AbortSignal) => Promise<void>) {
	const signal = AbortSignal.timeout(8000);
	const start = performance.now();
	let last = start;
	let bytes = 0;
	const count = (n: number) => {
		bytes += n;
		last = performance.now();
	};
	const out = await Promise.allSettled(Array.from({ length: 4 }, () => work(count, signal)));
	const errors = out.filter((r) => r.status === 'rejected').map((r) => r.reason);
	const limited = errors.find((e) => e instanceof Limited);
	if (limited || !bytes) throw limited ?? errors[0] ?? new Error('no answer');
	return (bytes * 8) / 1000 / (last - start);
}

async function get(url: string, init: RequestInit) {
	const res = await fetch(url, { cache: 'no-store', ...init });
	if (res.status === 429) throw new Limited(Date.now() + (Number(res.headers.get('retry-after')) || 3600) * 1000);
	if (!res.ok) throw new Error(`HTTP ${res.status}`);
	return res;
}

/* The link between this program (Node or a browser) and a server: `from` + a byte count downloads that many bytes, and
   `to` takes posts of `size` bytes. It moves at most 100 MB down and 20 MB up.
   shortcut: a link too slow for one post in 8 s counts as failed (4 Mbit/s up at 1 MB), post less if yours is. */
export async function speed(from: string, to: string, size: number): Promise<Speed> {
	const times: number[] = [];
	for (let i = 0; i < 6; i++) {
		const t = performance.now();
		const res = await get(from + 0, { signal: AbortSignal.timeout(8000) });
		await res.arrayBuffer();
		/* Without the time Cloudflare's own server took, which it names: 20 to 300 ms that are not the line's. */
		const own = (res.headers.get('server-timing') ?? '').matchAll(/cfSpeed\w+;dur=([\d.]+)/g);
		times.push(performance.now() - t - [...own].reduce((sum, m) => sum + Number(m[1]), 0));
	}
	const down = await rate(async (count, signal) => {
		const body = (await get(from + 25_000_000, { signal })).body!.getReader();
		for (let c; !(c = await body.read()).done; ) count(c.value.length);
	});
	/* A Blob, since Chromium sends a bare byte array at 60 Mbit/s at most. */
	const body = new Blob([new Uint8Array(size)]);
	let posts = 20_000_000 / size;
	const up = await rate(async (count, signal) => {
		while (posts-- > 0) {
			await (await get(to, { method: 'POST', body, headers: { 'Content-Type': 'application/octet-stream' }, signal })).arrayBuffer();
			count(size);
		}
	});
	/* The median latency, without the first request, which also opens the connection. */
	return { down, up, ping: times.slice(1).sort((a, b) => a - b)[2] };
}
