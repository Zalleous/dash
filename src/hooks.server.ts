import type { Handle } from '@sveltejs/kit/hooks';
import { startSpeedtest } from '#lib/panels/speedtest/data.server.ts';
import { startUptime } from '#lib/server/uptime.ts';

startUptime();
startSpeedtest();

export const handle: Handle = ({ event, resolve }) =>
	resolve(event, { preload: (f) => (f.type === 'font' ? f.filename.includes('-latin-wght-') : f.type !== 'asset') });
