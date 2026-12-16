import { mountEssayToolbar } from './essay-toolbar.mjs';
import { mountArticleSpeech } from './article-speech.mjs';
import { mountReaderShare, readerIcon } from './reader-actions.mjs';
import { mountReaderCollections } from './reader-collections.mjs';

export function mountSiroccoReader(scope, body, { document, window }) {
	const toolbar = mountEssayToolbar(scope, document, 'sirocco');
	const { tools, home } = toolbar;
	const protectedPost = scope.hasAttribute('data-protected-post');
	const title = protectedPost ? '보호된 글' : scope.querySelector('h1').textContent;
	const shelf = document.createElement('div');
	shelf.className = 'sirocco-shelf-actions';
	shelf.setAttribute('role', 'group');
	shelf.setAttribute('aria-label', '읽기 목록');
	body.after(shelf);
	const button = (host, name, label) => {
		const element = document.createElement('button');
		element.type = 'button';
		element.title = label;
		element.setAttribute('aria-label', label);
		element.innerHTML = readerIcon(name);
		host.append(element);
		return element;
	};
	const listen = button(tools, 'listen', '본문 듣기');
	const share = button(tools, 'share', '글 공유');
	const bookmark = button(tools, 'bookmark', '북마크');
	bookmark.setAttribute('aria-pressed', 'false');
	const removeBookmark = button(shelf, 'remove', '북마크에서 제거');
	removeBookmark.hidden = true;
	const collections = button(shelf, 'archive', '컬렉션 열기');
	collections.setAttribute('aria-haspopup', 'dialog');
	const status = document.createElement('span');
	status.setAttribute('role', 'status');
	shelf.append(status);
	let timer;
	const notify = (message) => {
		window.clearTimeout(timer);
		status.textContent = message;
		timer = window.setTimeout(() => { status.textContent = ''; }, 3000);
	};
	const closeLibrary = mountReaderCollections({
		document, window, host: scope, home, title, bookmark, collections, removeBookmark, notify,
	});
	const closeShare = mountReaderShare(share, window, title, notify);
	const closeSpeech = mountArticleSpeech(listen, body, { document, window }, protectedPost, notify);
	return {
		dispose() {
			closeSpeech();
			closeShare();
			closeLibrary();
			window.clearTimeout(timer);
			shelf.remove();
			toolbar.dispose();
		},
	};
}
