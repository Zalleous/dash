export type Share = { name: string; pct: number; goal: number | null; balance: number };

/* The transfers for next month, in cents. Spending gets what brings it back up to its limits. The rest is split by
   percent; an account that reaches its goal takes only what it misses, and the others share what it leaves in their own
   proportion. Main keeps what remains, negative when it has to add to the month's income. */
export function split(income: number, limits: number, left: number, shares: Share[]) {
	const spending = Math.max(0, limits - left);
	const got = new Map<string, number>();
	let open = shares.map((s) => ({ ...s, missing: s.goal === null ? Infinity : Math.max(0, s.goal - s.balance) }));
	const pct = () => open.reduce((sum, s) => sum + s.pct, 0);
	let pool = Math.round((Math.max(0, income - spending) * pct()) / 100);
	for (let full = open; full.length; ) {
		const sum = pct();
		full = open.filter((s) => (pool * s.pct) / sum >= s.missing);
		for (const s of open) got.set(s.name, full.includes(s) ? s.missing : Math.floor((pool * s.pct) / sum));
		pool -= full.reduce((n, s) => n + s.missing, 0);
		open = open.filter((s) => !full.includes(s));
	}
	const parts = shares.map((s) => ({ ...s, cents: got.get(s.name) ?? 0 }));
	return { income, limits, left, spending, parts, stays: income - spending - parts.reduce((n, p) => n + p.cents, 0) };
}
