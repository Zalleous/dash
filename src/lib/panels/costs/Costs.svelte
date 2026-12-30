<script lang="ts">
	import Empty from '#lib/Empty.svelte';
	import Gauge from '#lib/Gauge.svelte';
	import { msg } from '#lib/msg.ts';
	import Panel from '#lib/Panel.svelte';
	import { poll, post, type Data } from '#lib/poll.svelte.ts';
	import Status from '#lib/Status.svelte';
	import type { Item } from '#lib/panels/costs/costs.ts';
	import type { costs } from '#lib/panels/costs/data.server.ts';

	let { id }: { id: string } = $props();
	const data = poll<Data<typeof costs>>('/api/costs', 60_000);

	const STATE = { ' ': { word: 'to buy', mark: '', next: 'ordered' }, '/': { word: 'ordered', mark: 'hatch', next: 'received' }, x: { word: 'received', mark: 'fill', next: 'to buy' } };

	const got = (items: Item[]) => items.filter((i) => i.state === 'x').length;
	const money = new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' });
	const usd = (cents: number) => money.format(cents / 100);
	/* A + after a total says that an item in it has no price yet. */
	const total = (items: Item[]) => usd(items.reduce((n, i) => n + i.count * (i.cents ?? 0), 0)) + (items.some((i) => i.cents === null) ? '+' : '');

	/* Each project with its stages, and the stage it is at: the first one not fully received. */
	const projects = $derived(
		(data.data ?? []).map((p) => {
			const stages = [...new Set(p.items.map((i) => i.stage))].map((name) => ({ name, items: p.items.filter((i) => i.stage === name) }));
			return { ...p, stages, at: stages.find((s) => got(s.items) < s.items.length) };
		})
	);

	/* The project that shows its items: the first one until another is clicked. */
	let picked = $state<string>();
	const open = $derived(picked ?? projects[0]?.name);

	/* One change at a time: the next one needs the note as this one leaves it. */
	let busy = $state<Item>();
	let error = $state('');
	async function step(project: string, item: Item) {
		busy = item;
		error = '';
		try {
			await post('costs', { project, stage: item.stage, raw: item.raw });
		} catch (e) {
			error = msg(e);
		}
		await data.reload();
		busy = undefined;
	}

	/* The empty state's drawing (Empty.svelte). */
	const DRAWING = String.raw`
 ____
 \   \____________
     \  |  |  |  |
      \_|__|__|__|
       \_________
        (_)   (_)
`;
</script>

<Panel {id} facts={[['to buy', data.data && total(data.data.flatMap((p) => p.items.filter((i) => i.state === ' ')))]]}>
	{#if error}<div class="err" role="alert">{error}</div>{/if}
	{#if !data.data}
		<Status p={data} />
	{:else}
		{#each projects as p (p.name)}
			<div class="project">
				<button class="head" aria-expanded={open === p.name} onclick={() => (picked = open === p.name ? '' : p.name)}>
					<span class="line">
						<span class="name">{p.name}</span>
						<span class="bar"><Gauge value={(100 * got(p.items)) / p.items.length} /></span>
						<span title="items received">{got(p.items)}/{p.items.length}</span>
					</span>
					<span class="line muted">
						<span class="name">{p.at ? p.at.name || 'items' : 'all received'}</span>
						<span>{#if p.at && p.stages.length > 1}{total(p.at.items)} /&nbsp;{/if}<span class="total">{total(p.items)}</span></span>
					</span>
				</button>
				{#if open === p.name}
					{#each p.stages as s (s.name)}
						{#if s.name}<div class="line stage muted"><span class="name">{s.name}</span><span>{got(s.items)}/{s.items.length}</span><span class="price">{total(s.items)}</span></div>{/if}
						<ul>
							{#each s.items as i, n (n)}
								{@const st = STATE[i.state]}
								<li class="line" class:muted={i.state === 'x'}>
									<button class="state" aria-label="{i.name}: {st.word}, change to {st.next}" title="change to {st.next}" disabled={!!busy} onclick={() => step(p.name, i)}><span class="mk {st.mark}" class:live={busy === i}></span>{st.word}</button>
									<span class="name" title={i.name}>{#if i.href}<a href={i.href} target="_blank" rel="noreferrer">{i.name}</a>{:else}{i.name}{/if}</span>
									{#if i.count > 1}<span title="{i.count} x {i.cents === null ? '?' : usd(i.cents)}">x{i.count}</span>{/if}
									<span class="price">{i.cents === null ? '?' : usd(i.count * i.cents)}</span>
								</li>
							{/each}
						</ul>
					{/each}
				{/if}
			</div>
		{:else}
			<Empty drawing={DRAWING} text="no project note has a Costs section" />
		{/each}
	{/if}
</Panel>

<style>
	.project {
		font-family: var(--font-data);
		font-size: 0.75rem;
	}

	.project + .project {
		margin-top: 0.6rem;
		padding-top: 0.6rem;
		border-top: 1px solid var(--rule);
	}

	.line {
		display: flex;
		align-items: center;
		gap: 0.6rem;
	}

	.head {
		display: block;
		width: 100%;
		padding: 0;
		border: 0;
		text-align: left;
	}

	.head .line:first-child .name {
		flex: 0 1 auto;
	}

	.bar {
		flex: 1;
		min-width: 0;
	}

	.total {
		color: var(--ink);
	}

	.head:active .total {
		color: inherit;
	}

	.name {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.stage {
		margin-top: 0.6rem;
	}

	ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	li {
		padding: 0.2rem 0;
		border-bottom: 1px solid var(--track);
	}

	.state {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		flex: none;
		width: 12ch;
		padding: 0.05rem 0.4rem;
	}

	.price {
		min-width: 9ch;
		text-align: right;
	}
</style>
