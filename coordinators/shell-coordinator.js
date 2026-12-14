/**
 * Meridian Operations — Shell Navigation Overlay Coordinator (§9.5)
 *
 * 1. Problem solved: `#app-header` and `#main-sidebar` are marked `data-ashlar-route-keep`
 *    so they stay mounted across SPA navigations. Clicking an internal route link inside a
 *    keep-region dropdown (`#shell-quick-nav`), popover (`#operator-profile-popover`), or
 *    the mobile drawer (`#main-sidebar`) swaps `#app-outlet` without a full page reload,
 *    leaving the overlay open unless dismissed; similarly, opening `#system-info-modal`
 *    from `#operator-profile-popover` should dismiss the header overlay cleanly.
 * 2. Why built-ins aren't enough: `ashlar-dropdown` only auto-closes on clicks outside its
 *    wrapper, `ashlar-popover` only auto-destroys popovers whose triggers live inside the
 *    exiting outlet, and `ashlar-toggle` has no built-in route awareness.
 * 3. Events listened: `ashlar-router:navigated` (on `document`, filtered to `#app-outlet`
 *    and non-hydration transitions) and `ashlar-modal:open` (on `document`).
 * 4. Request events dispatched: `ashlar-dropdown:request-close`,
 *    `ashlar-popover:request-close`, and `ashlar-toggle:request-close`.
 * 5. How tested: Headless Puppeteer test clicks internal SPA links inside `#shell-quick-nav`
 *    and `#operator-profile-popover` and asserts URL navigation + overlay closure.
 */
(function () {
	'use strict';

	function _closeHeaderOverlays() {
		var dropdowns = document.querySelectorAll('#app-header [data-ashlar-dropdown]');
		for (var i = 0; i < dropdowns.length; i++) {
			if (dropdowns[i].querySelector('[data-ashlar-toggle="open"]')) {
				dropdowns[i].dispatchEvent(new CustomEvent('ashlar-dropdown:request-close', { bubbles: false }));
			}
		}

		var popovers = document.querySelectorAll('#app-header [data-ashlar-popover="open"]');
		for (var j = 0; j < popovers.length; j++) {
			popovers[j].dispatchEvent(new CustomEvent('ashlar-popover:request-close', { bubbles: false }));
		}
	}

	document.addEventListener('ashlar-router:navigated', function (e) {
		if (!e.detail || e.detail.isHydration) return;
		if (!e.target || e.target.id !== 'app-outlet') return;

		_closeHeaderOverlays();

		if (window.matchMedia && window.matchMedia('(max-width: 767.98px)').matches) {
			var sidebar = document.getElementById('main-sidebar');
			if (sidebar && sidebar.getAttribute('data-ashlar-toggle') === 'open') {
				sidebar.dispatchEvent(new CustomEvent('ashlar-toggle:request-close', { bubbles: false }));
			}
		}
	});

	document.addEventListener('ashlar-modal:open', _closeHeaderOverlays);
})();
