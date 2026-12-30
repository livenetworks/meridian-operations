/**
 * Shared event-driven rollup runner for Meridian domain rollup coordinators.
 * Keeps store draining, serialized micro-batching, reset skipping, and abortable
 * lifecycle cleanup in one place while each coordinator keeps its own §9.5 contract.
 */
import { isTempId, storeIdFor } from '../models/persistence-model.js';

export function createRollupRunner(host, { selector, prop, entities, shouldSkip, compute }) {
	const { createBatcher, dispatch } = window.Ashlar;
	const { dom } = host;
	const ac = new AbortController();
	let pending = false, chain = Promise.resolve();

	const alive = () => !ac.signal.aborted && (!dom[prop] || dom[prop] === host);
	const isResetting = () => Boolean(dom.closest('[data-meridian-demo-reset-busy]'));
	const drainStores = async () => {
		const jobs = Array.from(dom.querySelectorAll('[data-ashlar-data-store]'), (el) => el.ashlarDataStore?.settled).filter(Boolean);
		if (jobs.length) await Promise.all(jobs);
	};
	const enqueue = () => {
		const run = async () => {
			pending = false;
			if (!alive() || isResetting()) return;
			await drainStores();
			if (!alive() || isResetting()) return;
			const stores = entities.map((entity) => dom.querySelector('#' + storeIdFor(entity))?.ashlarDataStore);
			if (stores.some((s) => !s)) return;
			const results = await Promise.all(stores.map((s) => s.getAll({})));
			if (!alive() || isResetting()) return;
			const datasets = Object.fromEntries(entities.map((entity, i) => [entity, results[i].data]));
			for (const [entity, patches] of Object.entries(compute(datasets))) {
				const coord = patches?.length && dom.querySelector('[data-ashlar-data-coordinator="' + entity + '"]');
				if (coord) for (const patch of patches) dispatch(coord, 'ashlar-data-coordinator:request-update', patch);
			}
			await drainStores();
		};
		chain = chain.then(run, run);
	};
	const schedule = createBatcher(() => { if (alive()) enqueue(); });
	const onChange = (e) => {
		if (!alive() || isResetting() || e.target?.closest?.('[' + selector + ']') !== dom) return;
		const detail = e.detail || {};
		if ((detail.record && isTempId(detail.record.id)) || shouldSkip?.(detail)) return;
		pending = true; schedule();
	};
	for (const ev of ['created', 'updated', 'deleted']) dom.addEventListener('ashlar-data-store:' + ev, onChange, { signal: ac.signal });

	return {
		async settled() {
			for (let guard = 0; guard < 10; guard++) {
				if (pending) await new Promise((r) => queueMicrotask(r));
				await drainStores(); await chain;
				if (!pending) break;
			}
			await drainStores();
		},
		destroy() {
			if (!ac.signal.aborted) { ac.abort(); delete dom[prop]; }
		}
	};
}
