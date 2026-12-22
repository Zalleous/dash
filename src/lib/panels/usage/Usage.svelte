<script lang="ts">
	import Empty from '#lib/Empty.svelte';
	import Panel from '#lib/Panel.svelte';
	import { poll } from '#lib/poll.svelte.ts';
	import Status from '#lib/Status.svelte';
	import { hm, hms } from '#lib/time.ts';
	import type { Crew, Milestone } from '#lib/server/sources/crew.ts';

	let { id }: { id: string } = $props();
	const s = poll<Crew>('/api/crew', 5_000);
	/* Nothing while the feed is down: old rows would read as live. */
	const d = $derived(s.error ? null : s.data);

	const usd = (n: number | null) => (n === null ? '–' : `$${n.toFixed(2)}`);
	const sum = (stones: Milestone[]) => stones.reduce((n, m) => n + (m.cost ?? 0), 0);
	/* hh:mm, up to the feed's own clock while it runs. */
	const time = (from: number | null, to: number | null) => (from ? hms(((to ?? d!.at) - from) * 1000).slice(0, -3) : '–');

	const coin = `
   _____
  /  |  \\
 |  (|   |
 |   |)  |
  \\__|__/
`;
</script>

<Panel {id} facts={[['total', d && usd(sum(d.runs.flatMap((r) => r.milestones)))]]}>
	{#if !d}
		<Status p={s} />
	{:else}
		{#if d.limit}<div class="limit">usage limit: paused until {hm(d.limit * 1000)}</div>{/if}
		{#if d.runs.length}
			<table class="data">
				<thead><tr><th scope="col">milestone</th><th scope="col">hh:mm</th><th scope="col">cost</th></tr></thead>
				{#each d.runs as run (run.id)}
					<tbody>
						{#each run.milestones as m (m.id)}
							<tr><th scope="row" title={m.title}>{m.id}</th><td>{time(m.started, m.finished)}</td><td>{usd(m.cost)}</td></tr>
						{/each}
						<tr class="sum"><th scope="row" title={run.name}>{run.name}</th><td>{time(run.started, run.finished)}</td><td>{usd(sum(run.milestones))}</td></tr>
					</tbody>
				{/each}
			</table>
			<div class="muted note">list price, not what the plan bills</div>
		{:else}
			<Empty drawing={coin} text="no run yet" />
		{/if}
	{/if}
</Panel>

<style>
	.limit {
		margin-bottom: 0.4rem;
		color: var(--live);
	}

	table {
		width: 100%;
		border-collapse: collapse;
		table-layout: fixed;
	}

	th,
	td {
		padding: 0.12rem 0;
		font-weight: normal;
		text-align: right;
	}

	th:first-child {
		width: 50%;
		overflow: hidden;
		text-align: left;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	thead th {
		color: var(--mute);
	}

	.sum > * {
		padding-bottom: 0.5rem;
		border-top: 1px solid var(--rule);
	}

	.note {
		font-size: 0.75rem;
	}
</style>
