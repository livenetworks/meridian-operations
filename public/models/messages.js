// The IIFE distribution exposes fill() but not buildDict(). Leave the HTML in
// its owning region so a replaced route always supplies its current messages.
export function message(root, key, tokens = {}) {
	const item = root.querySelector('[data-meridian-dict="' + key + '"]');
	return (item?.textContent || '').trim().replace(/\{(\w+)\}/g, (match, name) =>
		Object.hasOwn(tokens, name) ? String(tokens[name] ?? '') : match);
}
