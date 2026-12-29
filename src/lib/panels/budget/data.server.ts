import { parse } from '#lib/panels/budget/parse.ts';
import { db } from '#lib/server/db.ts';
import { isoDay } from '#lib/time.ts';

/* Amounts are whole cents. A limit counts this month's spending, a goal everything ever put towards it. */
export async function budget() {
	const month = isoDay().slice(0, 7);
	const rows = db
		.prepare('SELECT b.name, b.goal, b.amount, COALESCE(SUM(s.cents), 0) AS done FROM budget b LEFT JOIN spending s ON s.name = b.name AND (b.goal OR s.day >= ?) GROUP BY b.name ORDER BY b.rowid')
		.all(month) as { name: string; goal: number; amount: number; done: number }[];
	const entries = db.prepare('SELECT * FROM spending WHERE day >= ? ORDER BY id DESC').all(month) as { id: number; day: string; cents: number; name: string; note: string }[];
	return { month, limits: rows.filter((r) => !r.goal), goals: rows.filter((r) => r.goal), entries };
}

export async function budgetAction(body: Record<string, unknown>) {
	if (body.op === 'drop') {
		db.prepare('DELETE FROM spending WHERE id = ?').run(Number(body.id));
		return budget();
	}
	const line = parse(String(body.text ?? '').slice(0, 200));
	if (!line) throw new Error('try 12.50 food lunch, limit food 200 or goal wheels 2000');
	const { op, name, cents, note } = line;
	if (op === 'spend') {
		/* An unknown name is most likely a typo. */
		if (!db.prepare('SELECT 1 FROM budget WHERE name = ?').get(name)) throw new Error(`no ${name} yet: add it with limit ${name} 200 or goal ${name} 2000`);
		db.prepare('INSERT INTO spending (day, cents, name, note) VALUES (?, ?, ?, ?)').run(isoDay(), cents, name, note);
		return budget();
	}
	/* Removing a limit or a goal keeps its entries: setting it again brings them back. */
	const goal = Number(op === 'goal');
	const { changes } = cents
		? db.prepare('INSERT INTO budget VALUES (?, ?, ?) ON CONFLICT (name) DO UPDATE SET amount = excluded.amount WHERE goal = excluded.goal').run(name, goal, cents)
		: db.prepare('DELETE FROM budget WHERE name = ? AND goal = ?').run(name, goal);
	if (!changes) throw new Error(cents ? `${name} is already a ${goal ? 'limit' : 'goal'}` : `no ${op} named ${name}`);
	return budget();
}

export const sources = { budget };
export const actions = { budget: budgetAction };
