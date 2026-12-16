import { mountEssayToolbar } from './essay-toolbar.mjs';
import { mountReaderShare, readerIcon } from './reader-actions.mjs';
import { mountReaderBookmark } from './reader-bookmark.mjs';

export function mountQuadratReader(scope, { document, window }) {
	const toolbar = mountEssayToolbar(scope, document, 'quadrat');
	const english = /^en\b/i.test(document.documentElement.lang);
	toolbar.back.append(english ? 'Back' : '뒤로');
	const title = scope.hasAttribute('data-protected-post')
		? (english ? 'Protected article' : '보호된 글')
		: scope.querySelector('h1').textContent;

	const button = (name, label) => {
		const control = document.createElement('button');
		control.type = 'button';
		control.setAttribute('aria-label', label);
		control.title = label;
		control.innerHTML = readerIcon(name);
		toolbar.tools.append(control);
		return control;
	};
	const bookmark = button('bookmark', english ? 'Save for later' : '북마크');
	const share = button('share', english ? 'Share' : '공유');
	const status = document.createElement('span');
	status.setAttribute('role', 'status');
	toolbar.tools.append(status);
	const stopBookmark = mountReaderBookmark(bookmark, status, window, toolbar.home, title);
	const stopShare = mountReaderShare(share, window, title, (message) => { status.textContent = message; });
	return {
		dispose() {
			stopBookmark();
			stopShare();
			toolbar.dispose();
		},
	};
}
