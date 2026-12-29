/* An amount as whole cents: 12, 12.5, 12,50, $12.50, or -5 for money back. */
function cents(s: string) {
	const m = s.match(/^(-?)\$?(\d{1,7})(?:[.,](\d{1,2}))?\$?$/);
	return m && (m[1] ? -1 : 1) * (Number(m[2]) * 100 + Number((m[3] ?? '').padEnd(2, '0')));
}

/* A typed line: `12.50 food lunch` spends (or saves, when the name is a goal), `limit food 200` and `goal wheels 2000`
   set an amount, 0 to remove it. Null for anything else. */
export function parse(text: string) {
	const [first, second = '', ...rest] = text.trim().split(/\s+/);
	const op = first.toLowerCase();
	const name = second.toLowerCase();
	if (!name || name.length > 20) return null;
	if (op === 'limit' || op === 'goal') {
		const n = rest.length === 1 ? cents(rest[0]) : null;
		return n === null || n < 0 ? null : { op, name, cents: n, note: '' };
	}
	const n = cents(first);
	return n ? { op: 'spend' as const, name, cents: n, note: rest.join(' ') } : null;
}
