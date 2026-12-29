<script lang="ts">
	import { now } from '#lib/now.svelte.ts';
	import { msg } from '#lib/msg.ts';
	import Panel from '#lib/Panel.svelte';
	import { poll, post, type Data } from '#lib/poll.svelte.ts';
	import { speed, type Speed } from '#lib/speed.ts';
	import Status from '#lib/Status.svelte';
	import { dur, hm } from '#lib/time.ts';
	import type { speedtest } from '#lib/panels/speedtest/data.server.ts';

	let { id }: { id: string } = $props();
	const net = poll<Data<typeof speedtest>>('/api/speedtest', 60_000);
	const last = $derived(net.data?.last);
	const failed = $derived(!!last && last.down === null);

	let error = $state('');
	let busy = $state(false);
	let testing = $state(false);
	let device = $state<Speed>();

	async function run() {
		busy = true;
		error = '';
		await post('speedtest', {}).then(net.reload, (e) => (error = msg(e)));
		busy = false;
	}

	/* The link between this browser and dash (routes/api/speed), so Wi-Fi or WireGuard, not the internet line. */
	async function test() {
		testing = true;
		device = undefined;
		error = '';
		await speed('/api/speed?bytes=', '/api/speed', 500_000).then((r) => (device = r), (e) => (error = msg(e)));
		testing = false;
	}

	/* A column chart in characters, like the gauges: # is a full cell, : half a cell, . no test, x a failed one. Down
	   and up each have their own scale, from 0 to the week's best. */
	const ROWS = 4;
	const charts = $derived(
		(['down', 'up'] as const).map((key) => {
			const week = net.data?.week ?? [];
			const all = week.map((s) => s[key]).filter((v) => v !== null);
			const top = Math.max(...all);
			const range = all.length ? `${[...new Set([Math.min(...all), top].map(Math.round))].join('–')} Mbps` : 'no result yet';
			const cols = week.map((s) => {
				const half = Math.max(1, Math.round(((s[key] ?? 0) / top) * ROWS * 2));
				const text = s.failed ? 'x' : s[key] === null ? '.' : `${half % 2 ? ':\n' : ''}${'#\n'.repeat(half >> 1)}`.trimEnd();
				const value = s.failed ? 'a test failed' : s[key] === null ? 'no test' : `${Math.round(s[key])} Mbps`;
				return { from: s.from, text, failed: s.failed, none: !s.failed && s[key] === null, tip: `${day(s.from)} ${hm(s.from)}, ${key}: ${value}` };
			});
			return { key, range, cols };
		})
	);
	const dayFormat = new Intl.DateTimeFormat('en-CA', { weekday: 'short' });
	const day = (t: number) => dayFormat.format(t).replace('.', '').toLowerCase();
</script>

<Panel {id} attention={failed} facts={[['down', last?.down], ['up', last?.up], ['ping', last?.ping && `${Math.round(last.ping)}ms`]]}>
	{#if error}<div class="err">{error}</div>{/if}
	{#if net.data}
		<div class="line">
			<span class:bad={failed}>{last ? `${failed ? 'failed' : 'tested'} ${dur(now() - last.ts)} ago` : 'no test yet'}</span>
			<button onclick={run} disabled={busy || net.data.running}>{busy || net.data.running ? 'testing…' : 'run'}</button>
		</div>

		{#each charts as c (c.key)}
			<div class="label"><span>{c.key}</span><span>{c.range}</span></div>
			<div class="chart" role="img" aria-label="{c.key}, the past 7 days: {c.range}">
				{#each c.cols as s (s.from)}<i class:none={s.none} class:bad={s.failed} title={s.tip}>{s.text}</i>{/each}
			</div>
		{/each}
		<div class="axis"><span>-7d</span><span>now</span></div>

		<div class="line device">
			<span>this device{#if device}<b>{Math.round(device.down)} down {Math.round(device.up)} up {Math.round(device.ping)}ms</b>{/if}</span>
			<button onclick={test} disabled={testing} title="This device to dash, up to 120 MB">{testing ? 'testing…' : 'test'}</button>
		</div>
	{:else}
		<Status p={net} />
	{/if}
</Panel>

<style>
	.line,
	.label,
	.axis {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 0.6rem;
		font-family: var(--font-data);
		font-size: 0.75rem;
		color: var(--mute);
	}

	.line button {
		padding: 0.05rem 0.5rem;
		font: inherit;
		color: var(--ink);
	}

	.label {
		margin: 0.6rem 0 0.1rem;
	}

	/* Every column is as tall as the chart, so its tooltip opens over the empty part too. */
	.chart {
		display: flex;
		font-family: var(--font-data);
		font-size: 0.75rem;
		line-height: 0.95;
		animation: wipe 0.7s cubic-bezier(0.65, 0, 0.35, 1) backwards;
	}

	.chart i {
		display: flex;
		flex: 1;
		flex-direction: column;
		justify-content: flex-end;
		align-items: center;
		height: 4lh;
		font-style: normal;
		white-space: pre;
		color: var(--live);
	}

	.chart i.none {
		color: var(--mute);
	}

	.chart i.bad,
	.line .bad {
		color: var(--signal);
	}

	.axis {
		font-size: 0.7rem;
	}

	.device {
		margin-top: 0.8rem;
		padding-top: 0.6rem;
		border-top: 1px solid var(--track);
	}

	.device b {
		margin-left: 0.6rem;
		font-weight: normal;
		color: var(--ink);
	}
</style>
