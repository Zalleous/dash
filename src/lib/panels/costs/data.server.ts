import { cached } from '#lib/server/http.ts';
import { edit, notes, PROJECTS, read } from '#lib/server/sources/vault.ts';
import { parseCosts, step, type Item } from '#lib/panels/costs/costs.ts';

/* Each note's items with the version they were read from, so that a poll only reads the notes that changed. */
const seen = new Map<string, { sha: string; items: Item[] }>();

export const costs = () =>
	cached('vault:costs', 60_000, async () => {
		const all = await Promise.all(
			(await notes()).map(async ({ name, sha }) => {
				let note = seen.get(name);
				if (note?.sha !== sha) {
					note = { sha, items: parseCosts((await read(`${PROJECTS}/${name}.md`))?.text ?? '') };
					seen.set(name, note);
				}
				return { name, items: note.items };
			})
		);
		return all.filter((p) => p.items.length);
	});

export async function costsAction(body: Record<string, unknown>) {
	const [project, stage, raw] = [body.project, body.stage, body.raw].map((v) => String(v ?? ''));
	/* Only a name from the list becomes a path. */
	if (!(await notes()).some((n) => n.name === project)) throw new Error('no such project');
	return edit(`${PROJECTS}/${project}.md`, `dash: costs of ${project}`, (t) => step(t ?? '', stage, raw));
}

export const sources = { costs };
export const actions = { costs: costsAction };
