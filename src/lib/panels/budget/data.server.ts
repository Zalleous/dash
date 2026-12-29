import { activities, parse, shop } from '#lib/panels/budget/parse.ts';
import { index, saved, split } from '#lib/panels/budget/plan.ts';
import { db, tx } from '#lib/server/db.ts';
import { isoDay } from '#lib/time.ts';

const sum = (rows: { cents: number }[]) => rows.reduce((n, r) => n + r.cents, 0);

/* The last uploaded month, and the transfers for the one after it. Amounts are whole cents. A shop's kind is
   income, move (between the user's own accounts, so neither spent nor earned) or the name of a limit or a bill. */
export async function budget() {
	const limits = db.prepare('SELECT name, amount FROM limits ORDER BY rowid').all() as { name: string; amount: number }[];
	const yearly = db.prepare('SELECT name, amount, due, since FROM bills ORDER BY rowid').all() as { name: string; amount: number; due: number; since: number | null }[];
	const total = limits.reduce((n, l) => n + l.amount, 0);
	/* What a month is expected to cost: the limits, and a twelfth of each yearly bill. */
	const need = total + Math.round(yearly.reduce((n, y) => n + y.amount, 0) / 12);
	/* A goal below 0 counts months of that, so it follows the limits. There is none until a limit or a bill is set. */
	const shares = (db.prepare('SELECT name, pct, goal FROM shares ORDER BY rowid').all() as { name: string; pct: number; goal: number | null }[])
		.map((s) => (s.goal !== null && s.goal < 0 ? { ...s, goal: -s.goal * need || null, times: -s.goal } : { ...s, times: 0 }));
	const kinds = new Set(['income', 'move', ...limits.map((l) => l.name), ...yearly.map((y) => y.name)]);
	const all = (db.prepare('SELECT r.account, r.month, r.day, r.text, r.shop, r.cents, k.kind FROM transactions r LEFT JOIN shops k USING (shop) ORDER BY r.day, r.rowid').all() as { account: string; month: string; day: string; text: string; shop: string; cents: number; kind: string | null }[])
		.map((r) => ({ ...r, kind: r.kind && kinds.has(r.kind) ? r.kind : null }));
	/* An account with a share is money set aside: only its balance counts. */
	const rows = all.filter((r) => !shares.some((s) => s.name === r.account));

	const months = [...new Set(all.map((r) => r.month))].reverse().slice(0, 12).map((month) => {
		const its = rows.filter((r) => r.month === month);
		return { month, in: sum(its.filter((r) => r.kind === 'income')), out: -sum(its.filter((r) => r.kind !== 'income' && r.kind !== 'move' && (r.kind || r.cents < 0))) };
	});
	const month = months[0]?.month ?? null;

	/* The export has no balances. An account starts at $0 before its first row, or from what was typed: kept as what it
	   held when that month began, so that rows which come in late still count. */
	const typed = db.prepare('SELECT account, month, cents FROM balances ORDER BY month').all() as { account: string; month: string; cents: number }[];
	const accounts = [...new Set([...all, ...typed].map((r) => r.account))].map((name) => {
		const its = all.filter((r) => r.account === name);
		const values = typed.filter((t) => t.account === name);
		const at = (month: string) => {
			const from = values.findLast((t) => t.month <= month) ?? values[0] ?? { month: '', cents: 0 };
			return { month, balance: from.cents + sum(its.filter((r) => r.month >= from.month && r.month <= month)) - sum(its.filter((r) => r.month < from.month && r.month > month)) };
		};
		const [last, ...past] = (its.length ? months.map((m) => m.month).filter((m) => m >= its[0].month) : values.map((t) => t.month).reverse().slice(0, 12)).map(at);
		return { name, ...last, typed: !its.length, past, rows: its.filter((r) => r.month === month).map(({ day, text, cents }) => ({ day, text, cents })), short: !values.length && [last, ...past].some((m) => m.balance < 0) };
	});
	const balance = (name: string) => accounts.find((a) => a.name === name)?.balance ?? 0;
	const spent = (name: string, among: string[]) => -sum(rows.filter((r) => r.kind === name && among.includes(r.month)));
	const last3 = months.slice(0, 3).map((m) => m.month);
	/* What a limit usually takes is only known once its months are sorted. */
	const usual = last3.length === 3 && !rows.some((r) => !r.kind && last3.includes(r.month));

	const shops = Object.entries(Object.groupBy(rows.filter((r) => r.month === month), (r) => r.shop))
		.map(([name, its = []]) => ({ name, kind: its[0].kind, cents: sum(its), rows: its.map(({ day, cents }) => ({ day, cents })) }))
		.sort((a, b) => Number(!!a.kind) - Number(!!b.kind) || Math.abs(b.cents) - Math.abs(a.cents));
	const order = ['main', 'spending', ...shares.map((s) => s.name)];
	const place = (name: string) => order.indexOf(name) + 1 || Infinity;
	const bills = yearly.map(({ since, ...y }) => {
		if (!month || since === null) return { ...y, saved: 0, add: 0 };
		const paid = rows.filter((r) => r.kind === y.name && r.cents < 0).map((r) => index(r.month));
		const of = (at: number) => saved({ ...y, since, paid: paid.length ? Math.max(...paid) : null }, at);
		const now = of(index(month));
		return { ...y, saved: now, add: of(index(month) + 1) - now };
	});
	const held = bills.reduce((n, y) => n + y.saved, 0);
	const add = bills.reduce((n, y) => n + y.add, 0);
	/* Money in that is not sorted yet could be income, and money out a bill that is due: no transfers before that is known. */
	const due = bills.some((y) => y.saved === y.amount);
	/* Nor before every balance is known: one below $0 held money before its first row. */
	const known = !accounts.some((a) => a.short) && !shops.some((s) => !s.kind && (due || s.rows.some((r) => r.cents > 0)));
	return {
		month,
		months,
		shops,
		limits: limits.map((l) => ({ ...l, done: month ? spent(l.name, [month]) : 0, usual: usual ? Math.round(spent(l.name, last3) / 3) : null })),
		bills,
		need,
		shares,
		accounts: accounts.toSorted((a, b) => (place(a.name) === place(b.name) ? 0 : place(a.name) - place(b.name))),
		missing: ['main', 'spending', ...shares.filter((s) => s.goal !== null).map((s) => s.name)].filter((name) => !accounts.some((a) => a.name === name && a.month === month && (a.typed || a.rows.length))),
		plan: month && known ? split(months[0].in, total + add, balance('spending') - held, shares.map((s) => ({ ...s, balance: balance(s.name) }))) : null
	};
}

const lastMonth = () => (db.prepare('SELECT MAX(month) AS month FROM transactions').get() as { month: string | null }).month;
/* The month the next transfers are for. */
const upcoming = () => {
	const month = lastMonth();
	return month ? index(month) + 1 : null;
};

/* An export replaces every day from its first row to its last, in all accounts, so the same one twice counts once. */
function upload(csv: string) {
	const { rows: read, left } = activities(csv);
	/* Made on the 1st, it holds the first rows of a month that has just begun: that one counts from the 15th. */
	const today = isoDay();
	const rows = read.filter((r) => Number(today.slice(8)) >= 15 || !r.day.startsWith(today.slice(0, 7)));
	const days = rows.map((r) => r.day).sort();
	const [first, last] = [days[0], days.at(-1)!];
	if (!first) throw new Error('no completed row to count in there');
	const has = db.prepare('SELECT MIN(day) AS first, MAX(day) AS last FROM transactions').get() as { first: string | null; last: string };
	/* The balances are sums, so a day in between that nobody uploaded would make them wrong. */
	if (has.first && (first > has.last || last < has.first)) throw new Error(`this has ${first} to ${last} and dash has ${has.first} to ${has.last}: export a period that touches it`);
	tx(() => {
		db.prepare('DELETE FROM transactions WHERE day BETWEEN ? AND ?').run(first, last);
		const add = db.prepare('INSERT INTO transactions (account, month, day, text, shop, cents) VALUES (?, ?, ?, ?, ?, ?)');
		for (const r of rows) add.run(r.account, r.day.slice(0, 7), r.day, r.text, shop(r.text), r.cents);
		/* A bill typed before the first upload is saved for from the first transfer on. */
		db.prepare('UPDATE bills SET since = ? WHERE since IS NULL').run(upcoming());
	});
	return left;
}

function type(text: string) {
	const line = parse(text);
	if (!line) throw new Error('try limit food 300, bill insurance 600 june, share project 40, goal emergency 5000 (or 6x a month) or value investments 1250');
	const { op, name, amount } = line;
	if (op === 'limit' || op === 'bill') {
		const other = db.prepare(`SELECT 1 FROM ${op === 'limit' ? 'bills' : 'limits'} WHERE name = ?`).get(name);
		if (name === 'income' || name === 'move' || other) throw new Error(`${name} is taken`);
	}
	if (op === 'bill') {
		if (amount) db.prepare('INSERT INTO bills VALUES (?, ?, ?, ?) ON CONFLICT (name) DO UPDATE SET amount = excluded.amount, due = excluded.due').run(name, amount, line.due!, upcoming());
		else db.prepare('DELETE FROM bills WHERE name = ?').run(name);
	} else if (op === 'limit') {
		if (amount) db.prepare('INSERT INTO limits VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET amount = excluded.amount').run(name, amount);
		else db.prepare('DELETE FROM limits WHERE name = ?').run(name);
	} else if (op === 'share') {
		if (name === 'main') throw new Error('main keeps what the others leave');
		if (name === 'spending') throw new Error('spending gets its limits');
		const { others } = db.prepare('SELECT COALESCE(SUM(pct), 0) AS others FROM shares WHERE name <> ?').get(name) as { others: number };
		if (others + amount > 100) throw new Error(`only ${100 - others}% is free`);
		if (amount) db.prepare('INSERT INTO shares (name, pct) VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET pct = excluded.pct').run(name, amount);
		else db.prepare('DELETE FROM shares WHERE name = ?').run(name);
	} else if (op === 'value') {
		const month = lastMonth();
		if (!month) throw new Error('upload an export first: a value goes with its last month');
		const { rows, cents } = db.prepare('SELECT COUNT(*) AS rows, COALESCE(SUM((month = ?) * cents), 0) AS cents FROM transactions WHERE account = ?').get(month, name) as { rows: number; cents: number };
		if (amount || rows) db.prepare('INSERT OR REPLACE INTO balances VALUES (?, ?, ?)').run(name, month, amount - cents);
		else db.prepare('DELETE FROM balances WHERE account = ?').run(name);
	} else if (!db.prepare('UPDATE shares SET goal = ? WHERE name = ?').run(amount || null, name).changes) {
		throw new Error(`no share for ${name} yet: add it with share ${name} 20`);
	}
}

export async function budgetAction(body: Record<string, unknown>) {
	const csv = typeof body.csv === 'string';
	const left = csv ? upload(String(body.csv)) : 0;
	if (body.shop) db.prepare('INSERT OR REPLACE INTO shops VALUES (?, ?)').run(String(body.shop), String(body.kind));
	else if (!csv) type(String(body.text ?? '').slice(0, 200));
	return { ...(await budget()), left };
}

export const sources = { budget };
export const actions = { budget: budgetAction };
