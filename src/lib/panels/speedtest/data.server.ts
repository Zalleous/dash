import { db } from '#lib/server/db.ts';
import { Limited, speed, type Speed } from '#lib/speed.ts';

/* One test per 6-hour slot of the clock (UTC), so a restart never adds one. */
const SLOT = 6 * 3_600_000;
const WEEK = 28;
const slot = (t: number) => Math.floor(t / SLOT);

type Row = { ts: number } & (Speed | { down: null; up: null; ping: null });
const latest = () => db.prepare('SELECT * FROM speedtest ORDER BY ts DESC LIMIT 1').get() as Row | undefined;

let limited: Limited | null = null;
const waiting = () => limited !== null && Date.now() < limited.until;

/* A failed test is a row without numbers: the line was down, or Cloudflare was. One that Cloudflare refuses says
   nothing about the line, so it leaves no row, and none starts before the time it gives. */
async function measure() {
	if (waiting()) throw limited;
	const ts = Date.now();
	const r = await speed('https://speed.cloudflare.com/__down?bytes=', 'https://speed.cloudflare.com/__up', 1_000_000).catch((e) => {
		if (e instanceof Limited) throw (limited = e);
		console.error('speedtest:', e);
	});
	db.prepare('INSERT INTO speedtest VALUES (?, ?, ?, ?)').run(ts, r?.down ?? null, r?.up ?? null, r?.ping ?? null);
}

/* One test at a time: a second caller gets the one that runs. */
let running: Promise<void> | null = null;
const test = () => (running ??= measure().finally(() => (running = null)));

export function startSpeedtest() {
	const g = globalThis as { speedtestTimer?: ReturnType<typeof setInterval> };
	const due = () => {
		if (!waiting() && slot(latest()?.ts ?? 0) !== slot(Date.now())) test().catch((e) => console.error('speedtest:', e));
	};
	clearInterval(g.speedtestTimer);
	g.speedtestTimer = setInterval(due, 60_000).unref();
	due();
}

/* The last test, and the past week slot by slot: the lowest numbers of each, and whether a test in it failed. */
export async function speedtest() {
	const first = slot(Date.now()) - WEEK + 1;
	const rows = db
		.prepare('SELECT CAST(ts / ? AS INTEGER) AS slot, MIN(down) AS down, MIN(up) AS up, MAX(down IS NULL) AS failed FROM speedtest WHERE ts >= ? GROUP BY 1')
		.all(SLOT, first * SLOT) as { slot: number; down: number | null; up: number | null; failed: number }[];
	return {
		last: latest() ?? null,
		running: running !== null,
		week: Array.from({ length: WEEK }, (_, i) => {
			const r = rows.find((r) => r.slot === first + i);
			return { from: (first + i) * SLOT, down: r?.down ?? null, up: r?.up ?? null, failed: !!r?.failed };
		})
	};
}

export const sources = { speedtest };
export const actions = { speedtest: async () => (await test(), speedtest()) };
