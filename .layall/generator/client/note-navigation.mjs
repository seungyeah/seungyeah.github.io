import { mountBrumalBookmark, mountBrumalRelated } from './brumal-reader.mjs';
import { mountComfreyReader } from './comfrey-reader.mjs';
import { mountFeldsparReader } from './feldspar-reader.mjs';
import { listeners } from './lifecycle.mjs';
import { bookNeighbors } from './navigation-data.mjs';
import { mountPageList } from './page-list.mjs';
import { mountQuadratReader } from './quadrat-reader.mjs';
import { mountReadingBar } from './reading-bar.mjs';
import { mountSiroccoReader } from './sirocco-reader.mjs';
import { mountPortolanReader } from './portolan-reader.mjs';
import { mountWoadReader } from './woad-reader.mjs';
export { bookNeighbors } from './navigation-data.mjs';

// Re-evaluate every heading's current position; an intersection-only cursor can
// retain a later heading when scrolling backwards through a long section.
export function readingHeading(headings, offset) {
	let current = headings[0];
	for (const heading of headings) {
		if (heading.getBoundingClientRect().top > offset) break;
		current = heading;
	}
	return current;
}

export function mountNoteToc(scope, { document, window }) {
	const body = scope.querySelector('.article-body');
	if (!body) return { refresh() {}, dispose() {} };
	const strip = scope.querySelector('[data-note-toc-strip]');
	const summary = scope.querySelector('[data-reading-summary]');
	const pill = strip || summary;
	const toggle = strip?.querySelector('[data-note-toc-toggle]');
	const dropdown = strip?.querySelector('[data-note-toc-dropdown]');
	const marker = strip?.querySelector('[data-note-toc-marker]');
	const label = strip?.querySelector('[data-note-toc-label]');
	const items = [...(dropdown?.querySelectorAll('[data-toc-target]') || [])];
	const headings = [...body.querySelectorAll('h1[id], h2[id], h3[id], h4[id], h5[id], h6[id]')];
	const header = document.querySelector('.site-header');
	const root = document.documentElement;
	const events = listeners();
	const anchor = strip || body;
	const readingBar = mountReadingBar(anchor, toggle, { document, window });
	let mountedTheme, themeReader;
	let bottomReader = false;
	const setBottomReader = (enabled) => {
		if (bottomReader === enabled) return;
		bottomReader = enabled;
		readingBar.reset();
		if (!pill) return;
		pill.classList.toggle('reading-pill', enabled);
		if (enabled) body.after(pill);
		else {
			body.before(pill);
			pill.style.removeProperty('--reading-progress');
			toggle?.removeAttribute('aria-description');
		}
		if (summary) summary.hidden = !enabled;
	};
	let suspended = false;
	let scrolled = false;
	let frame = 0,
		disposed = false,
		hashTarget;
	const select = (heading) => {
		if (!heading) return;
		for (const item of items) {
			const active = item.dataset.tocTarget === heading.id;
			item.classList.toggle('active', active);
			const link = item.querySelector('a');
			if (active) {
				link.setAttribute('aria-current', 'location');
				label.textContent = item.querySelector('.note-toc-item-title').textContent;
				marker.textContent = /^H[12]$/.test(heading.tagName) ? '§' : '•';
			} else link.removeAttribute('aria-current');
		}
	};
	const close = (restore = false) => {
		if (!dropdown || dropdown.hidden) return;
		const hadFocus = dropdown.contains(document.activeElement);
		dropdown.hidden = true;
		toggle.setAttribute('aria-expanded', 'false');
		toggle.setAttribute('aria-label', '목차 열기');
		if (restore || hadFocus) toggle.focus({ preventScroll: true });
	};
	const refresh = () => {
		if (disposed || suspended || frame) return;
		frame = window.requestAnimationFrame(() => {
			frame = 0;
			if (disposed || suspended) return;
			const theme = root.dataset.theme;
			if (theme !== mountedTheme) {
				themeReader?.dispose();
				themeReader = null;
				mountedTheme = theme;
				setBottomReader(theme === 'static-site-search');
				const platform = { document, window };
				if (theme === 'feldspar') themeReader = mountFeldsparReader(scope, body, strip, platform);
				else if (theme === 'quadrat') themeReader = mountQuadratReader(scope, platform);
				else if (theme === 'woad-markets') themeReader = mountWoadReader(scope, body, platform);
				else if (theme === 'comfrey') themeReader = mountComfreyReader(scope, body, platform);
				else if (theme === 'sirocco') themeReader = mountSiroccoReader(scope, body, platform);
				else if (theme === 'portolan-quarterly') themeReader = mountPortolanReader(scope, body, platform);
				else if (theme === 'brumal') themeReader = { dispose: mountBrumalBookmark(scope, platform) };
				if (themeReader && theme !== 'brumal') readingBar.reset();
			}
			const feldspar = theme === 'feldspar' && themeReader;
			const scroller = document.scrollingElement || root;
			const offset = bottomReader || (themeReader && theme !== 'brumal')
				? (header?.getBoundingClientRect().height || 0) + 16
				: readingBar.refresh(scrolled);
			scrolled = false;
			scope.style.setProperty('--note-heading-offset', `${offset}px`);
			const maxScroll = scroller.scrollHeight - scroller.clientHeight;
			const atBottom =
				maxScroll > 0 && scroller.scrollTop > 0 && maxScroll - scroller.scrollTop <= 2;
			select(
				hashTarget || (atBottom ? headings.at(-1) : readingHeading(headings, offset + 1))
			);
			const progressBar = feldspar?.actions || (bottomReader && pill);
			if (progressBar) {
				const unread =
					body.getBoundingClientRect().bottom - progressBar.getBoundingClientRect().top;
				const scroll = Math.max(0, scroller.scrollTop);
				const percent =
					unread <= 0 || atBottom ? 100 : Math.round((100 * scroll) / (scroll + unread));
				if (feldspar) feldspar.progress(percent);
				else {
					pill.style.setProperty('--reading-progress', percent + '%');
					if (summary) summary.setAttribute('aria-valuenow', String(percent));
					else toggle?.setAttribute('aria-description', label.textContent + ' · ' + percent + '%');
				}
			}
			hashTarget = undefined;
		});
	};
	const fromHash = () => {
		try {
			const id = decodeURIComponent(window.location.hash.slice(1));
			hashTarget = headings.find((heading) => heading.id === id);
		} catch {
			hashTarget = undefined;
		}
		refresh();
	};
	events.on(toggle, 'click', () => {
		const open = dropdown.hidden;
		if (!open) return close(true);
		dropdown.hidden = false;
		toggle.setAttribute('aria-expanded', 'true');
		toggle.setAttribute('aria-label', '목차 닫기');
		(dropdown.querySelector('[aria-current="location"]') || dropdown.querySelector('a'))?.focus(
			{ preventScroll: true }
		);
	});
	for (const item of items)
		events.on(item.querySelector('a'), 'click', () => {
			close();
			const heading = headings.find((entry) => entry.id === item.dataset.tocTarget);
			if (heading) {
				heading.setAttribute('tabindex', '-1');
				heading.focus({ preventScroll: true });
				hashTarget = heading;
				refresh();
			}
		});
	events.on(document, 'click', (event) => {
		if (!strip?.contains(event.target)) close();
	});
	events.on(document, 'keydown', (event) => {
		if (event.key === 'Escape' && dropdown && !dropdown.hidden) {
			event.preventDefault();
			close(true);
		}
	});
	events.on(
		window,
		'scroll',
		() => {
			scrolled = true;
			refresh();
		},
		{ passive: true }
	);
	events.on(window, 'resize', refresh);
	events.on(window, 'hashchange', fromHash);
	events.on(window, 'pagehide', () => {
		suspended = true;
		scrolled = false;
		close();
		readingBar.reset();
	});
	events.on(window, 'pageshow', () => {
		suspended = false;
		refresh();
	});
	events.on(body, 'load', refresh, true);
	const observer =
		typeof window.ResizeObserver === 'function' ? new window.ResizeObserver(refresh) : null;
	[
		header,
		toggle,
		body,
		scope,
		anchor.closest?.('.article')?.querySelector('.article-bottom-nav'),
	]
		.filter(Boolean)
		.forEach((node) => observer?.observe(node));
	const appearance =
		typeof window.MutationObserver === 'function'
			? new window.MutationObserver(() => {
					close();
					refresh();
				})
			: null;
	appearance?.observe(root, { attributes: true, attributeFilter: ['data-theme'] });
	document.fonts?.ready.then(refresh);
	fromHash();
	return {
		refresh,
		dispose() {
			disposed = true;
			events.dispose();
			observer?.disconnect();
			appearance?.disconnect();
			if (frame) window.cancelAnimationFrame(frame);
			close();
			themeReader?.dispose();
			setBottomReader(false);
			readingBar.dispose();
			scope.style.removeProperty('--note-heading-offset');
		},
	};
}

export function mountNoteNavigation(
	{ config, loadBooks },
	{ document, window, location } = globalThis
) {
	const article = document.querySelector('[data-theme-piece="article"]');
	const toc =
		article && !article.querySelector('[data-protected-post]')
			? mountNoteToc(article, { document, window })
			: null;
	const related = mountBrumalRelated(article, config, { document, window });
	const bottom = article?.querySelector('.article-bottom-nav');
	let disposed = false,
		pending,
		loaded;
	const loadBook = () => {
		if (disposed || !bottom) return Promise.reject(new Error('Navigation unavailable'));
		if (loaded) return Promise.resolve(loaded);
		if (pending) return pending;
		pending = Promise.resolve()
			.then(loadBooks)
			.then((books) => {
				if (disposed) return;
				const neighbors = bookNeighbors(
					books,
					location.pathname,
					config.postPrefix,
					location.origin
				);
				if (!neighbors) throw new Error('Book not found');
				for (const direction of ['prev', 'next']) {
					const entry = neighbors[direction];
					const link = bottom.querySelector(`[data-nav-${direction}]`);
					if (!entry || !link) {
						const empty = bottom.querySelector(`[data-nav-${direction}-empty]`);
						empty.setAttribute(
							'aria-label',
							direction === 'prev' ? '이전글 없음' : '다음글 없음'
						);
						continue;
					}
					link.href = entry.href;
					link.querySelector(`[data-nav-${direction}-title]`).textContent = entry.label;
					link.title = `${direction === 'prev' ? '이전 글' : '다음 글'}: ${entry.label}`;
					link.setAttribute('aria-label', link.title);
					link.hidden = false;
					bottom.querySelector(`[data-nav-${direction}-empty]`).hidden = true;
				}
				loaded = neighbors;
				return neighbors;
			})
			.finally(() => {
				pending = null;
			});
		return pending;
	};
	const list = bottom && mountPageList(bottom, { document, window, loadBook });
	const refresh = () => {
		related?.refresh();
		toc?.refresh();
		if (!disposed && bottom) void loadBook().catch(() => {});
	};
	refresh();
	return {
		refresh,
		dispose() {
			disposed = true;
			related?.dispose();
			toc?.dispose();
			list?.dispose();
		},
	};
}
