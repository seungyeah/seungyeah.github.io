import { postDirectory } from './navigation-data.mjs';

const symbols = {
	headphones: '<path d="M3 14v-2a9 9 0 0 1 18 0v2"/><rect x="2" y="12" width="5" height="9" rx="2.5"/><rect x="17" y="12" width="5" height="9" rx="2.5"/>',
	pause: '<path fill="currentColor" stroke="none" d="M6 4h4v16H6zm8 0h4v16h-4z"/>',
	close: '<path d="m5 5 14 14M19 5 5 19"/>',
	arrowBack: '<path d="M20 12H4m7-7-7 7 7 7"/>',
	previous: '<path d="m15 3-9 9 9 9"/>',
	listen: '<path d="m5 3 15 9-15 9z"/>',
	stop: '<rect x="5" y="5" width="14" height="14" rx="1"/>',
	more: '<g fill="currentColor" stroke="none"><circle cx="3" cy="12" r="2.25"/><circle cx="12" cy="12" r="2.25"/><circle cx="21" cy="12" r="2.25"/></g>',
	remove: '<path d="M3 6h18M9 6V3h6v3M5 7l1 14h12l1-14M10 10v7m4-7v7"/>',
	archive: '<rect x="3" y="3" width="18" height="5" rx="1"/><path d="M5 8v12h14V8M9 12h6"/>',
	back: '<path d="m5 9 7 7 7-7"/>',
	comment: '<path d="M21 11.3c0 4.7-4 8.3-9 8.3a10 10 0 0 1-3.4-.6L3 21l1.5-5A7.8 7.8 0 0 1 3 11.3C3 6.7 7 3 12 3s9 3.7 9 8.3Z"/>',
	reaction: '<path d="m4 13 3.3 2.8-3.6-6.3a1.3 1.3 0 0 1 2.2-1.4l3.6 5.3-3.8-7a1.3 1.3 0 0 1 2.3-1.3l4.3 6.8-2.9-6.4a1.3 1.3 0 0 1 2.3-1.1l4.5 8.1.2-3.6a1.4 1.4 0 0 1 2.8.2l-.1 5a7 7 0 0 1-11.3 5.3l-5.3-4.6A1.3 1.3 0 0 1 4 13Z"/><path d="m16 2 1-1m2 4 2-1"/>',
	bookmark: '<path d="M6 3.5h12v17l-6-4-6 4z"/>',
	link: '<path d="m9 15 6-6m-3-2 2-2a4.3 4.3 0 0 1 6.1 6.1l-3.5 3.5a4.3 4.3 0 0 1-6.1 0m1.5 2.4-2 2a4.3 4.3 0 0 1-6.1-6.1l3.5-3.5a4.3 4.3 0 0 1 6.1 0"/>',
	muted: '<path d="M3 9h4l5-4v14l-5-4H3zM16 9l5 6m0-6-5 6"/>',
	sound: '<path d="M3 9h4l5-4v14l-5-4H3zM16 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/>',
	share: '<path d="M12 15V3m-5 5 5-5 5 5M4.5 14v5a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-5"/>',
	video: '<rect x="3" y="5" width="18" height="14" rx="3"/><path fill="currentColor" stroke="none" d="m10 9 5 3-5 3z"/>',
	collection: '<rect x="3.5" y="3.5" width="7" height="7" rx="2"/><rect x="13.5" y="3.5" width="7" height="7" rx="2"/><rect x="3.5" y="13.5" width="7" height="7" rx="2"/><path d="M17 14v6m-3-3h6"/>',
};
export const readerIcon = (name) => `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${symbols[name]}</svg>`;

export function articleDiscussion(scope) {
	const section = scope.querySelector('.discussion-thread');
	return section?.querySelector('.giscus, iframe.giscus-frame') ? section : null;
}

export function focusArticleDiscussion(section) {
	const frame = section.querySelector('iframe.giscus-frame');
	if (!frame) section.tabIndex = -1;
	section.scrollIntoView({ block: 'start' });
	(frame || section).focus({ preventScroll: true });
}

export function mountReaderShare(button, window, title, notify, copyButton) {
	let disposed = false;
	const url = window.location.origin + postDirectory(window.location.pathname);
	const english = /^en\b/i.test(window.document?.documentElement.lang);
	const copyLink = async () => {
		try {
			await window.navigator.clipboard.writeText(url);
			if (!disposed) notify(english ? 'Link copied.' : '글 주소를 복사했습니다.');
		} catch {
			if (!disposed) window.prompt(english ? 'Article link' : '공유할 글 주소', url);
		}
	};
	const share = async () => {
		if (window.navigator.share) {
			try {
				await window.navigator.share({ title, url });
				return;
			} catch (error) {
				if (disposed || error.name === 'AbortError') return;
			}
		}
		await copyLink();
	};
	copyButton?.addEventListener('click', copyLink);
	button.addEventListener('click', share);
	return () => {
		disposed = true;
		copyButton?.removeEventListener('click', copyLink);
		button.removeEventListener('click', share);
	};
}
