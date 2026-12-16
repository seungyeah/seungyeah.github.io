import { listeners } from './lifecycle.mjs';
import { navigationPath, postDirectory } from './navigation-data.mjs';
import { mountReaderBookmark } from './reader-bookmark.mjs';

export function mountBrumalBookmark(scope, { document, window }) {
	const button = scope.querySelector('[data-brumal-bookmark]');
	if (!button) return () => {};
	const home = document.querySelector('.site-header .brand').href;
	const title = scope.hasAttribute('data-protected-post')
		? '보호된 글'
		: scope.querySelector('h1').textContent;
	return mountReaderBookmark(button, scope.querySelector('.brumal-status'), window, home, title);
}

// The book index is published independently so removing a post also removes its recommendation.
export function mountBrumalRelated(article, config, { document, window }) {
	const host = article?.querySelector('[data-brumal-related]');
	if (!host) return null;
	let active = false;
	let rendered = false;
	let generation = 0;
	let observer, controller;
	const fallback = host.querySelector('a');
	const fill = async (request) => {
		let entries;
		try {
			controller = new AbortController();
			const response = await window.fetch(host.dataset.brumalRelated, {
				mode: 'same-origin',
				credentials: 'omit',
				redirect: 'error',
				cache: 'no-cache',
				signal: controller.signal,
			});
			if (!response.ok) return;
			entries = await response.json();
		} catch {
			return; // The server-rendered book link stays usable.
		}
		if (request !== generation || !active || !Array.isArray(entries)) return;
		const rows = [];
		const current = postDirectory(window.location.pathname);
		const index = entries.findIndex((entry) => entry?.href === current);
		for (let offset = 1; offset <= entries.length; offset++) {
			const entry = entries[(index + offset) % entries.length];
			if (!entry || entry.href === current || typeof entry.title !== 'string') continue;
			const link = document.createElement('a');
			try {
				link.href = navigationPath(entry.href, config.postPrefix, window.location.origin);
			} catch {
				continue;
			}
			link.className = 'brumal-row';
			const thumbnail = document.createElement('span');
			thumbnail.className = 'brumal-thumb';
			if (typeof entry.thumbnail === 'string' && entry.thumbnail.startsWith(config.homeUrl + 'assets/posts/')) {
				const image = document.createElement('img');
				image.alt = '';
				image.loading = 'lazy';
				image.src = entry.thumbnail;
				thumbnail.append(image);
			}
			const copy = document.createElement('span');
			const title = document.createElement('strong');
			title.textContent = entry.title;
			copy.append(title);
			if (typeof entry.excerpt === 'string' && entry.excerpt) {
				const excerpt = document.createElement('small');
				excerpt.textContent = entry.excerpt;
				copy.append(excerpt);
			}
			link.append(thumbnail, copy);
			rows.push(link);
			if (rows.length === 3) break;
		}
		host.replaceChildren(...rows);
		host.hidden = !rows.length;
		rendered = true;
	};
	const dispose = () => {
		generation++;
		controller?.abort();
		observer?.disconnect();
		observer = null;
		active = false;
	};
	return {
		refresh() {
			const enabled = document.documentElement.dataset.theme === 'brumal';
			if (enabled === active) return;
			if (!enabled) return dispose();
			active = true;
			if (rendered) return;
			const request = ++generation;
			if (!window.IntersectionObserver) {
				void fill(request);
			} else {
				observer = new window.IntersectionObserver((entries) => {
					if (request !== generation || !entries.some((entry) => entry.isIntersecting)) return;
					observer.disconnect();
					void fill(request);
				}, { rootMargin: '320px' });
				observer.observe(host);
			}
		},
		dispose() {
			dispose();
			host.replaceChildren(fallback);
			host.hidden = false;
		},
	};
}
