import { mountReaderCollections } from './reader-collections.mjs';
import { listeners } from './lifecycle.mjs';
import { mountReaderShare, readerIcon as icon } from './reader-actions.mjs';

// Only move a standalone image or an image-only gallery. Video elements and the
// article itself stay connected so playback and comment drafts survive theme changes.
function placeCover(body, document) {
	const children = [...body.children];
	const media = '.article-image, .image-gallery';
	const firstTextBlock = children.find((node) => !node.matches('br, ' + media));
	const lead = firstTextBlock?.matches('p') ? firstTextBlock : null;
	const cover = body.dataset.cover || body.closest('.article')?.dataset.feldsparCover;
	let photo = children.find((node) =>
		node.matches(media) && node.querySelector('img') && !node.querySelector('video')
	);
	const placeholder = photo && document.createComment('Article photo');
	if (photo) photo.before(placeholder);
	else if (cover && !body.querySelector('img:not(.map-place-map img), video')) {
		photo = document.createElement('figure');
		photo.className = 'article-image';
		const image = document.createElement('img');
		image.src = cover;
		image.alt = '';
		photo.append(image);
	}
	lead?.classList.add('feldspar-lede');
	if (photo) {
		photo.classList.add('feldspar-hero');
		if (lead) lead.after(photo);
		else body.prepend(photo);
	}
	return () => {
		lead?.classList.remove('feldspar-lede');
		photo?.classList.remove('feldspar-hero');
		if (placeholder) placeholder.replaceWith(photo);
		else photo?.remove();
	};
}

export function mountFeldsparReader(scope, body, strip, { document, window }) {
	const events = listeners();
	const siteBar = document.querySelector('.site-header .header-inner');
	const home = siteBar.querySelector('.brand').href;
	const folder = scope.querySelector('.article-meta a');
	const title = scope.querySelector('h1').textContent;
	const publicTitle = scope.hasAttribute('data-protected-post') ? '보호된 글' : title;
	const head = document.createElement('div');
	head.className = 'feldspar-reader-head';
	head.innerHTML = `<div class="feldspar-track" role="progressbar" aria-label="읽기 진행률" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"></div>
		<a class="feldspar-back" aria-label="글 목록으로" title="글 목록으로">${icon('back')}</a>
		<div class="feldspar-head-copy"><strong></strong><small></small></div>`;
	head.querySelector('a').href = folder?.href || home;
	head.querySelector('strong').textContent = title;
	const estimate = scope.querySelector('.reading-estimate')?.textContent;
	head.querySelector('small').textContent = [folder?.textContent, estimate].filter(Boolean).join(' · ');
	siteBar.prepend(head);
	const track = head.querySelector('[role=progressbar]');
	const restoreCover = placeCover(body, document);

	const actions = document.createElement('div');
	actions.className = 'feldspar-actions';
	actions.setAttribute('role', 'group');
	actions.setAttribute('aria-label', '글 도구');
	const button = (name, label) => {
		const control = document.createElement('button');
		control.type = 'button';
		control.title = label;
		control.setAttribute('aria-label', label);
		control.innerHTML = icon(name);
		actions.append(control);
		return control;
	};
	const bookmark = button('bookmark', '북마크');
	bookmark.className = 'feldspar-bookmark';
	bookmark.setAttribute('aria-pressed', 'false');
	const share = button('share', '글 공유');
	const video = body.querySelector('video');
	if (video) {
		const play = button('video', '본문 영상 보기');
		events.on(play, 'click', () => {
			video.scrollIntoView({ block: 'center' });
			video.focus({ preventScroll: true });
			if (video.currentSrc || video.getAttribute('src')) void video.play().catch(() => {});
		});
	}
	const collections = button('collection', '컬렉션에 추가');
	collections.setAttribute('aria-haspopup', 'dialog');
	const status = document.createElement('span');
	status.className = 'feldspar-status';
	status.setAttribute('role', 'status');
	actions.append(status);
	body.after(actions);
	if (strip) actions.after(strip);

	let timer, disposed = false;
	const notify = (message) => {
		if (disposed) return;
		window.clearTimeout(timer);
		status.textContent = message;
		timer = window.setTimeout(() => {
			status.textContent = '';
		}, 3000);
	};
	const closeLibrary = mountReaderCollections({
		document, window, host: scope, home, title: publicTitle, bookmark, collections, notify,
	});
	const closeShare = mountReaderShare(share, window, publicTitle, notify);
	return {
		actions,
		progress(percent) {
			track.style.setProperty('--feldspar-progress', percent + '%');
			track.setAttribute('aria-valuenow', String(percent));
		},
		dispose() {
			disposed = true;
			window.clearTimeout(timer);
			events.dispose();
			closeShare();
			closeLibrary();
			restoreCover();
			if (strip) body.before(strip);
			actions.remove();
			head.remove();
		},
	};
}
