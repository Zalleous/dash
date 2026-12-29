<script lang="ts">
	import Empty from '#lib/Empty.svelte';
	import Gauge from '#lib/Gauge.svelte';
	import { commands } from '#lib/commands.svelte.ts';
	import { msg } from '#lib/msg.ts';
	import Panel from '#lib/Panel.svelte';
	import { poll, post, type Data } from '#lib/poll.svelte.ts';
	import Status from '#lib/Status.svelte';
	import { parse } from '#lib/panels/budget/parse.ts';
	import type { budget } from '#lib/panels/budget/data.server.ts';

	let { id }: { id: string } = $props();
	const data = poll<Data<typeof budget>>('/api/budget', 60_000);
	const limits = $derived(data.data?.limits ?? []);
	const goals = $derived(data.data?.goals ?? []);
	const entries = $derived(data.data?.entries ?? []);
	const none = $derived(!limits.length && !goals.length);

	/* Whole dollars for the bars, cut toward zero so that `left` never promises more than there is. */
	const usd = (cents: number) => `${cents <= -100 ? '-' : ''}$${Math.abs(Math.trunc(cents / 100))}`;
	const exact = (cents: number) => `${cents < 0 ? '-' : ''}$${(Math.abs(cents) / 100).toFixed(2)}`;
	const share = (r: { done: number; amount: number }) => Math.min(100, Math.max(0, (100 * r.done) / r.amount));

	const monthFormat = new Intl.DateTimeFormat('en-US', { month: 'short' });
	const month = $derived(data.data && monthFormat.format(new Date(`${data.data.month}-01T00:00`)).toLowerCase());
	const total = $derived(limits.reduce((sum, r) => sum + r.amount, 0));
	const left = $derived(total - limits.reduce((sum, r) => sum + r.done, 0));

	let text = $state('');
	let error = $state('');
	let more = $state(false);
	const send = (body: object) => post('budget', body).then(data.reload);
	const run = (body: object, then: string) => send(body).then(() => ((text = then), (error = '')), (e) => (error = msg(e)));

	/* Ctrl+K takes the same lines. Spending shows up only for a name that exists, so `3 eggs` stays a todo. */
	commands((q) => {
		const line = parse(q);
		if (!line || (line.op === 'spend' && ![...limits, ...goals].some((r) => r.name === line.name))) return [];
		return [{ label: `budget: ${q}`, hint: line.op, run: () => send({ text: q }) }];
	});

	/* The empty state's drawing (Empty.svelte). */
	const DRAWING = String.raw`
   ___====___
  /          \__
 |  o         __|
 |           |
  \__________/
   ||      ||
`;
</script>

<Panel {id} attention={limits.some((r) => r.done > r.amount)} facts={[['left', limits.length ? `${usd(left)} / ${usd(total).slice(1)}` : null], ['month', month]]}>
	{#if data.data}
		{#if none}<Empty drawing={DRAWING} text="type limit food 200, or goal wheels 2000" />{/if}

		<div class="rows">
			{#each limits as r (r.name)}
				{@const over = r.done - r.amount}
				<div class="row" class:bad={over > 0} title="{exact(r.done)} of {exact(r.amount)} spent">
					<span class="name">{#if over > 0}<span aria-hidden="true">✱&nbsp;</span>{/if}{r.name}</span>
					<Gauge value={share(r)} />
					<span>{over > 0 ? `${exact(over)} over` : `${usd(-over)} left`}</span>
				</div>
			{/each}
			{#if goals.length}<div class="label">goals</div>{/if}
			{#each goals as r (r.name)}
				<div class="row" title="{exact(r.done)} of {exact(r.amount)} saved">
					<span class="name">{r.name}</span>
					<Gauge value={share(r)} />
					<span>{usd(r.done)} / {usd(r.amount).slice(1)}</span>
				</div>
			{/each}
		</div>

		<form onsubmit={(e) => (e.preventDefault(), run({ text }, ''))}>
			<span aria-hidden="true">+</span>
			<input bind:value={text} placeholder={none ? 'limit food 200' : '12.50 food lunch'} aria-label="Add spending, a limit or a goal" title="12.50 food lunch, limit food 200, goal wheels 2000. An amount of 0 removes a limit or a goal." maxlength="200" autocomplete="off" autocapitalize="off" enterkeyhint="done" />
		</form>
		{#if error}<div class="err">{error}</div>{/if}

		<ul>
			{#each more ? entries : entries.slice(0, 5) as e (e.id)}
				{@const line = `${(e.cents / 100).toFixed(2)} ${e.name} ${e.note}`.trim()}
				<li>
					<span class="day">{e.day.slice(8)}</span>
					<span class="amount">{exact(e.cents)}</span>
					<span class="note">{e.name} <span class="muted">{e.note}</span></span>
					<!-- Takes the line back into the field, to fix and enter again, or to leave out. -->
					<button onclick={() => run({ op: 'drop', id: e.id }, line)} aria-label="Take back {line}" title="Take back">×</button>
				</li>
			{/each}
		</ul>
		{#if entries.length > 5}<button class="more" onclick={() => (more = !more)}>{more ? 'less' : `+${entries.length - 5} more`}</button>{/if}
	{:else}
		<Status p={data} />
	{/if}
</Panel>

<style>
	.rows,
	ul,
	form,
	.more {
		font-family: var(--font-data);
		font-size: 0.75rem;
	}

	.rows {
		display: grid;
		grid-template-columns: fit-content(7rem) minmax(0, 1fr) auto;
		gap: 0.25rem 0.6rem;
	}

	.row {
		display: grid;
		grid-column: 1 / -1;
		grid-template-columns: subgrid;
		align-items: center;
	}

	.row > :last-child {
		text-align: right;
	}

	.row.bad {
		--gauge: var(--signal);
		color: var(--signal);
	}

	.name,
	.note {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.label {
		grid-column: 1 / -1;
		margin-top: 0.4rem;
		color: var(--mute);
	}

	form {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		margin: 0.8rem 0 0.5rem;
	}

	input {
		flex: 1;
		min-width: 0;
		font: inherit;
	}

	ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	li {
		display: flex;
		align-items: baseline;
		gap: 0.6rem;
		padding: 0.15rem 0;
		border-bottom: 1px solid var(--track);
	}

	.day {
		color: var(--mute);
	}

	.amount {
		min-width: 7ch;
		text-align: right;
	}

	.note {
		flex: 1;
	}

	li button {
		padding: 0 0.4rem;
		border-color: transparent;
	}

	.more {
		margin-top: 0.4rem;
		padding: 0.05rem 0.5rem;
	}
</style>
