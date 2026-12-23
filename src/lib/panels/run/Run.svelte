<script lang="ts">
	import Empty from '#lib/Empty.svelte';
	import Gauge from '#lib/Gauge.svelte';
	import Panel from '#lib/Panel.svelte';
	import { poll } from '#lib/poll.svelte.ts';
	import Status from '#lib/Status.svelte';
	import type { Crew, Milestone, Run, Task } from '#lib/server/sources/crew.ts';

	let { id }: { id: string } = $props();
	const s = poll<Crew>('/api/crew', 5_000);
	/* Nothing while the feed is down: old rows would read as live. */
	const d = $derived(s.error ? null : s.data);

	const over = (m: Milestone) => m.state === 'passed' || m.state === 'accepted';
	const trouble = (m: Milestone) => m.state === 'needs' || m.asks;
	const done = (m: Milestone) => m.tasks.filter((t) => t.state === 'done').length;
	const all = $derived(d?.runs.flatMap((r) => r.milestones) ?? []);

	const MARK: Partial<Record<Task['state'], string>> = { working: 'live', committed: 'hatch', done: 'fill', failed: 'bad' };
	const TIP: Record<Task['state'], string> = { waiting: 'waiting', working: 'working', committed: 'committed, not checked yet', done: 'done, check passed', failed: 'check failed' };

	const paused = (run: Run) => run.status === 'paused' || !!d?.limit;

	/* What a milestone is at. A waiting one names what it waits for; with nothing left to wait for, it is next. */
	function word(m: Milestone, run: Run) {
		if (m.asks) return 'needs you';
		if (m.state === 'needs') return 'needs you';
		if (m.state !== 'waiting') return paused(run) && !over(m) ? 'paused' : m.state;
		const left = m.after.filter((id) => !run.milestones.some((o) => o.id === id && over(o)));
		return left.length ? `waits for ${left.join(', ')}` : 'waiting';
	}

	const flag = `
  |~~~~~~~
  |      /
  |~~~~~~~
  |
 _|_
`;
</script>

<Panel {id} attention={all.some(trouble)} facts={[['done', d && `${all.filter(over).length}/${all.length}`]]}>
	{#if !d}
		<Status p={s} />
	{:else if !d.runs.length && !d.queued.length}
		<Empty drawing={flag} text="no run yet" />
	{:else}
		{#each d.runs as run (run.id)}
			<div class="run">
				<span class="title" title={run.name}>{run.name}</span>
				<span class="side data">{run.project} / {run.status}</span>
			</div>
			{#each run.milestones as m (m.id)}
				<div class="stone" class:wait={m.state === 'waiting'}>
					<div class="line">
						<span class="title" title={m.title}><span class="data">{m.id}</span> {m.title}</span>
						<span class="side data" class:live={!paused(run) && !over(m) && m.state !== 'waiting'} class:bad={trouble(m)}>{word(m, run)}</span>
					</div>
					{#if m.state !== 'waiting'}
						<div class="line">
							<div class="bar"><Gauge value={(100 * done(m)) / (m.tasks.length || 1)} /></div>
							<span class="side data">{done(m)}/{m.tasks.length}</span>
						</div>
					{/if}
					{#if m.why}<p class="why" title={m.why}>{m.why}</p>{/if}
					{#if m.state !== 'waiting' && !over(m)}
						<ul>
							{#each m.tasks as t (t.id)}
								<li>
									<span class="mk {MARK[t.state] ?? ''}" title={TIP[t.state]}></span>
									<span class="title" class:bad={t.state === 'failed'} class:muted={t.state === 'waiting'} title="{t.id} {t.title}: {TIP[t.state]}">{t.title}</span>
									{#if t.guess}<span class="side data" title="matched to its commit by guess, until the check passes">?</span>{/if}
								</li>
							{/each}
						</ul>
					{/if}
				</div>
			{/each}
		{/each}
		{#each d.queued as plan (plan.id)}
			<div class="run wait">
				<span class="title" title={plan.name}>{plan.name}</span>
				<span class="side data">{plan.project} / queued</span>
			</div>
			{#each plan.milestones as m (m.id)}
				<div class="stone wait line">
					<span class="title" title={m.title}><span class="data">{m.id}</span> {m.title}</span>
				</div>
			{/each}
		{/each}
	{/if}
</Panel>

<style>
	.run,
	.line,
	li {
		display: flex;
		align-items: baseline;
		gap: 0.5rem;
	}

	.run {
		padding-bottom: 0.35rem;
		border-bottom: 1px solid var(--rule);
	}

	.stone + .run {
		margin-top: 1rem;
	}

	.stone {
		padding-top: 0.45rem;
	}

	.wait,
	.side {
		color: var(--mute);
	}

	.title {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.side {
		flex: none;
		font-size: 0.75rem;
	}

	.live {
		color: var(--live);
	}

	.bad {
		color: var(--signal);
	}

	.bar {
		flex: 1;
		min-width: 0;
		font-size: 0.75rem;
	}

	/* A verdict can be long; past three lines it would push the milestones below out of the tile. */
	.why {
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 3;
		line-clamp: 3;
		margin: 0.1rem 0 0;
		overflow: hidden;
		font-size: 0.8rem;
		color: var(--mute);
	}

	ul {
		margin: 0.15rem 0 0;
		padding: 0;
		list-style: none;
	}
</style>
