import assert from 'node:assert/strict';
import { waitForDataLayerReady } from './headless-helpers.mjs';

export async function waitForModalForm(page, id, name) {
	const mode = id ? 'edit' : 'new';
	await page.waitForFunction((expectedId, expectedName, expectedMode) => {
		const modal = document.getElementById('customer-modal');
		const form = modal?.querySelector(':scope > #customer-form');
		return Boolean(
			modal?.open &&
			modal.dataset.ashlarModalMode === expectedMode &&
			form &&
			form.elements.id.value === expectedId &&
			form.elements.company_name.value === expectedName
		);
	}, {}, id, name, mode);
	const state = await page.evaluate(() => {
		const modal = document.getElementById('customer-modal');
		const form = modal?.querySelector(':scope > #customer-form');
		return {
			id: form?.elements.id.value,
			name: form?.elements.company_name.value,
			mode: modal?.dataset.ashlarModalMode,
			sameForm: Boolean(form && modal.firstElementChild === form),
			focusInModal: Boolean(modal && modal.contains(document.activeElement))
		};
	});
	assert.deepEqual(state, { id, name, mode, sameForm: true, focusInModal: true });
}

export async function tableGeometry(page, scroll) {
	const result = await page.$eval('#customers-table', async (table, scroll) => {
		const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
		await Promise.all(document.getAnimations({ subtree: true }).map(a => a.finished.catch(() => {})));
		await frame();
		const footer = table.querySelector(':scope > footer');
		const toolbar = table.querySelector(':scope > header');
		const heading = table.querySelector(':scope > table > thead');
		const positions = [];
		for (const y of scroll ? [0, 500, table.scrollHeight] : [0]) {
			table.scrollTop = y;
			await frame();
			const box = footer.getBoundingClientRect();
			positions.push({
				scrolled: table.scrollTop,
				bottom: box.bottom,
				bar: toolbar.getBoundingClientRect().height,
				barTop: toolbar.getBoundingClientRect().top,
				hasColumns: heading.getBoundingClientRect().height > 0,
				head: heading.getBoundingClientRect().top,
				edge: table.getBoundingClientRect().top + table.clientTop + table.clientHeight,
				available: document.getElementById('app-footer').getBoundingClientRect().top
			});
		}
		table.scrollTop = 0;
		await frame();
		return { positions, sticky: getComputedStyle(footer).position };
	}, scroll);
	const [first, second] = result.positions;
	assert.equal(result.sticky, 'sticky');
	if (scroll) assert.ok(second.scrolled > 400, 'The table must own the scroll area');
	for (const sample of result.positions) {
		assert.ok(Math.abs(sample.bottom - sample.edge) <= 2, JSON.stringify(sample));
		assert.ok(Math.abs(sample.bottom - sample.available) <= 3, JSON.stringify(sample));
		assert.ok(Math.abs(sample.bottom - first.bottom) <= 2, JSON.stringify(sample));
		assert.ok(Math.abs(sample.barTop - first.barTop) <= 2, JSON.stringify(sample));
		// In Ashlar's card view the column headings are intentionally hidden.
		if (sample.hasColumns) assert.ok(Math.abs(sample.head - sample.barTop - sample.bar) <= 2, JSON.stringify(sample));
	}
	return first;
}

export async function rejectLinkedDeletes(page) {
	const observed = await page.evaluate(() => {
		const layer = document.getElementById('meridian-data-layer');
		const coordinator = layer.querySelector('[data-ashlar-data-coordinator="customers"]');
		const store = document.getElementById('meridian_customers');
		const rejected = [];
		const listener = e => rejected.push(e.detail);
		layer.addEventListener('meridian-customers:delete-rejected', listener);
		for (const [target, source] of [[coordinator, 'ashlar-data-coordinator'], [store, 'ashlar-data-store']]) {
			window.Ashlar.dispatch(target, source + ':request-delete', { id: 'cus-001' });
			window.Ashlar.dispatch(target, source + ':request-bulk-delete', { ids: ['cus-032', 'cus-001'] });
		}
		layer.removeEventListener('meridian-customers:delete-rejected', listener);
		return rejected;
	});
	const expected = [{ ids: ['cus-001'], reason: 'linked' }, { ids: ['cus-032', 'cus-001'], reason: 'linked' }];
	assert.deepEqual(observed, [...expected, ...expected]);
	await waitForDataLayerReady(page);
	assert.deepEqual(await page.evaluate(async () => {
		const store = document.getElementById('meridian_customers').ashlarDataStore;
		return [await store.count(), !!await store.getById('cus-001'), !!await store.getById('cus-032'),
			await document.getElementById('meridian_orders').ashlarDataStore.count({ customer_id: ['cus-001'] })];
	}), [32, true, true, 14]);
	console.log('  [ok] Direct and mixed bulk customer deletes stop before the first write, including outside Customers');
}
