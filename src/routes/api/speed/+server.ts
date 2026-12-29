import type { RequestHandler } from './$types';

/* The far end of the speedtest panel's device test (speed.ts): GET sends ?bytes= random bytes, POST takes some. */
const BLOCK = crypto.getRandomValues(new Uint8Array(65_536));

export const GET: RequestHandler = ({ url }) => {
	let left = Math.min(25_000_000, Number(url.searchParams.get('bytes')) || 0);
	const body = new ReadableStream({
		pull(c) {
			if (left <= 0) return c.close();
			c.enqueue(BLOCK.slice(0, left));
			left -= BLOCK.length;
		}
	});
	return new Response(body, { headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' } });
};

export const POST: RequestHandler = async ({ request }) => {
	await request.arrayBuffer();
	return new Response(null, { status: 204 });
};
