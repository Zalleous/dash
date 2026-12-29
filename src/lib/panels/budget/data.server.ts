import { parse, shop, statement } from '#lib/panels/budget/parse.ts';
import { index, saved, split } from '#lib/panels/budget/plan.ts';
import { db, tx } from '#lib/server/db.ts';

const sum = (rows: { cents: number }[]) => rows.reduce((n, r) => n + r.cents, 0);

/* The last month with a statement, and the transfers for the one after it. Amounts are whole cents. A shop's kind is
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
	/* The newest statement comes first, and in the same month a typed value (its account starts with !). */
	const statements = db.prepare('SELECT account, name, month, balance FROM statements ORDER BY month DESC, account').all() as { account: string; name: string; month: string; balance: number }[];
	const accounts = Object.values(Object.groupBy(statements, (s) => s.account)).map(([last, ...past] = []) => ({ ...last, past }));
	const balance = (name: string) => accounts.find((a) => a.name === name)?.balance ?? 0;

	const kinds = new Set(['income', 'move', ...limits.map((l) => l.name), ...yearly.map((y) => y.name)]);
	/* An account with a share is money set aside: only its balance counts. */
	const aside = new Set(accounts.filter((a) => shares.some((s) => s.name === a.name)).map((a) => a.account));
	const rows = (db.prepare('SELECT r.account, r.month, r.day, r.shop, r.cents, k.kind FROM transactions r LEFT JOIN shops k USING (shop) ORDER BY r.rowid').all() as { account: string; month: string; day: string; shop: string; cents: number; kind: string | null }[])
		.filter((r) => !aside.has(r.account))
		.map((r) => ({ ...r, kind: r.kind && kinds.has(r.kind) ? r.kind : null }));

	const months = (db.prepare('SELECT DISTINCT month FROM statements ORDER BY month DESC LIMIT 12').all() as { month: string }[]).map(({ month }) => {
		const its = rows.filter((r) => r.month === month);
		return { month, in: sum(its.filter((r) => r.kind === 'income')), out: -sum(its.filter((r) => r.kind !== 'income' && r.kind !== 'move' && (r.kind || r.cents < 0))) };
	});
	const month = months[0]?.month ?? null;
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
	const known = !shops.some((s) => !s.kind && (due || s.rows.some((r) => r.cents > 0)));
	return {
		month,
		months,
		shops,
		limits: limits.map((l) => ({ ...l, done: month ? spent(l.name, [month]) : 0, usual: usual ? Math.round(spent(l.name, last3) / 3) : null })),
		bills,
		need,
		shares,
		accounts: accounts.toSorted((a, b) => (place(a.name) === place(b.name) ? 0 : place(a.name) - place(b.name))).map(({ account, past, ...a }) => ({
			...a,
			typed: account.startsWith('!'),
			past: past.slice(0, 11).map(({ month, balance }) => ({ month, balance })),
			rows: db.prepare('SELECT day, text, cents FROM transactions WHERE account = ? AND month = ? ORDER BY rowid').all(account, a.month) as { day: string; text: string; cents: number }[]
		})),
		missing: ['spending', ...shares.filter((s) => s.goal !== null).map((s) => s.name)].filter((name) => !accounts.some((a) => a.name === name && a.month === month)),
		plan: month && known ? split(months[0].in, total + add, balance('spending') - held, shares.map((s) => ({ ...s, balance: balance(s.name) }))) : null
	};
}

const lastMonth = () => (db.prepare('SELECT MAX(month) AS month FROM statements').get() as { month: string | null }).month;
/* The month the next transfers are for. */
const upcoming = () => {
	const month = lastMonth();
	return month ? index(month) + 1 : null;
};

/* A month's statement replaces the one from before, so the same file twice counts once. */
function upload(files: { name: string; text: string }[]) {
	const all = files.map((f) => statement(String(f.name), String(f.text)));
	tx(() => {
		for (const { account, name, month, rows, balance } of all) {
			/* A month without a row has no balance either: it is still the one from before. */
			const before = db.prepare('SELECT balance FROM statements WHERE account = ? AND month < ? ORDER BY month DESC').get(account, month) as { balance: number } | undefined;
			db.prepare('INSERT OR REPLACE INTO statements (account, month, name, balance) VALUES (?, ?, ?, ?)').run(account, month, name, balance ?? before?.balance ?? 0);
			db.prepare('DELETE FROM transactions WHERE account = ? AND month = ?').run(account, month);
			const add = db.prepare('INSERT INTO transactions (account, month, day, text, shop, cents) VALUES (?, ?, ?, ?, ?, ?)');
			for (const r of rows) add.run(account, month, r.day, r.text, shop(r.text), r.cents);
		}
		/* A bill typed before the first statement is saved for from the first transfer on. */
		db.prepare('UPDATE bills SET since = ? WHERE since IS NULL').run(upcoming());
	});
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
		/* What an account without a readable statement holds, kept as a statement without rows. */
		if (name === 'main' || name === 'spending') throw new Error(`${name} is read from its statement`);
		const month = lastMonth();
		if (!month) throw new Error('upload a statement first: a value goes with its month');
		if (amount) db.prepare('INSERT OR REPLACE INTO statements (account, month, name, balance) VALUES (?, ?, ?, ?)').run(`!${name}`, month, name, amount);
		else db.prepare('DELETE FROM statements WHERE account = ?').run(`!${name}`);
	} else if (!db.prepare('UPDATE shares SET goal = ? WHERE name = ?').run(amount || null, name).changes) {
		throw new Error(`no share for ${name} yet: add it with share ${name} 20`);
	}
}

export async function budgetAction(body: Record<string, unknown>) {
	if (Array.isArray(body.files)) upload(body.files);
	else if (body.shop) db.prepare('INSERT OR REPLACE INTO shops VALUES (?, ?)').run(String(body.shop), String(body.kind));
	else type(String(body.text ?? '').slice(0, 200));
	return budget();
}

export const sources = { budget };
export const actions = { budget: budgetAction };
