import { listeners } from './lifecycle.mjs';
import { readerLibrary } from './reader-library.mjs';

export function mountReaderBookmark(button, status, window, home, title) {
	const library = readerLibrary(window, home, title);
	const events = listeners();
	const sync = (toggle = false) => {
		try {
			const entry = toggle ? library.change() : library.read();
			button.setAttribute('aria-pressed', String(!!entry?.bookmark));
			status.textContent = '';
		} catch {
			if (toggle) status.textContent = '북마크를 저장할 수 없습니다.';
		}
	};
	button.hidden = false;
	sync();
	events.on(button, 'click', () => sync(true));
	events.on(window, 'storage', (event) => {
		if (event.key === null || event.key.startsWith(library.prefix)) sync();
	});
	events.on(window, 'pageshow', () => sync());
	return () => {
		events.dispose();
		button.hidden = true;
		status.textContent = '';
	};
}
