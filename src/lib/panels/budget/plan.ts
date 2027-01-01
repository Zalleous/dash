export type Share = { name: string; pct: number; goal: number | null; balance: number };

/* The transfers out of Main, in cents, from what it holds: made once, they leave nothing to move a second time. Spending
   comes first, back up to its limits, or as far as Main reaches: `short` is what is still missing then. The rest is split
   by percent; an account that reaches its goal takes only what it misses, and the others share what it leaves in their own
   proportion. Main keeps what remains. */
export function split(main: number, limits: number, left: number, shares: Share[]) {
	const need = Math.max(0, limits - left);
	const spending = Math.min(need, Math.max(0, main));
	const got = new Map<string, number>();
	let open = shares.map((s) => ({ ...s, missing: s.goal === null ? Infinity : Math.max(0, s.goal - s.balance) }));
	const pct = () => open.reduce((sum, s) => sum + s.pct, 0);
	let pool = Math.round((Math.max(0, main - spending) * pct()) / 100);
	for (let full = open; full.length; ) {
		const sum = pct();
		full = open.filter((s) => (pool * s.pct) / sum >= s.missing);
		for (const s of open) got.set(s.name, full.includes(s) ? s.missing : Math.floor((pool * s.pct) / sum));
		pool -= full.reduce((n, s) => n + s.missing, 0);
		open = open.filter((s) => !full.includes(s));
	}
	const parts = shares.map((s) => ({ ...s, cents: got.get(s.name) ?? 0 }));
	return { limits, left, spending, short: need - spending, parts, stays: main - spending - parts.reduce((n, p) => n + p.cents, 0) };
}

/* A YYYY-MM as a number, so that months can be counted. */
export const index = (month: string) => Number(month.slice(0, 4)) * 12 + Number(month.slice(5)) - 1;

export type Bill = { amount: number; due: number; since: number; paid: number | null };

/* What Spending holds for a yearly bill in a month, in cents: the same part each month until it is due, then
   all of it until it is paid. A payment counts for the due month nearest to it, so an early or a late one starts the next year. */
export function saved({ amount, due, since, paid }: Bill, at: number) {
	const from = Math.max(since, (paid ?? -Infinity) + 1);
	const first = Math.max(since, (paid ?? -Infinity) + 6);
	const end = first + ((due - (first % 12) + 12) % 12);
	return Math.round(amount * Math.min(1, Math.max(0, (at - from + 1) / (end - from + 1))));
}
