import { postDirectory } from './navigation-data.mjs';

// One record per post, scoped to the published site's base path on shared Pages origins.
export function readerLibrary(window, home, title) {
	const base = new URL(home).pathname.replace(/\/?$/, '/');
	const prefix = 'layall:feldspar:v1:' + base + ':';
	const path = postDirectory(window.location.pathname);
	const key = prefix + path;
	function read(storageKey = key) {
		const raw = window.localStorage.getItem(storageKey);
		if (!raw) return null;
		let entry;
		try {
			entry = JSON.parse(raw);
		} catch {
			return null;
		}
		if (typeof entry?.title !== 'string' || !Array.isArray(entry.groups)) return null;
		return {
			title: entry.title,
			bookmark: entry.bookmark === true,
			groups: entry.groups.filter((name) => typeof name === 'string' && name.length > 0),
		};
	}
	function change(name = '', add = false) {
		const entry = read(key) || { bookmark: false, groups: [] };
		entry.title = title;
		if (!name) entry.bookmark = !entry.bookmark;
		else if (entry.groups.includes(name)) {
			if (!add) entry.groups = entry.groups.filter((item) => item !== name);
		} else entry.groups.push(name);
		if (entry.bookmark || entry.groups.length) window.localStorage.setItem(key, JSON.stringify(entry));
		else window.localStorage.removeItem(key);
		return entry;
	}
	return { base, prefix, read, change };
}
