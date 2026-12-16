import { listeners } from './lifecycle.mjs';
import { articleDiscussion, focusArticleDiscussion, mountReaderShare, readerIcon } from './reader-actions.mjs';
import { mountWoadMedia } from './woad-media.mjs';

const copy = {
	en: {
		tools: 'Article actions', comments: 'View comments', size: 'Text size', copy: 'Copy link',
		share: 'Share article', protected: 'Protected article', play: 'Play', pause: 'Pause',
		playError: 'Unable to play the video.', seek: 'Video position', unmute: 'Unmute', mute: 'Mute',
	},
	ko: {
		tools: '글 도구', comments: '댓글 보기', size: '글자 크기', copy: '주소 복사',
		share: '글 공유', protected: '보호된 글', play: '재생', pause: '일시정지',
		playError: '영상을 재생할 수 없습니다.', seek: '영상 재생 위치', unmute: '소리 켜기', mute: '음소거',
	},
};

function mountTextSize(select, scope, window, home, events) {
	const key = 'layall:woad-text-size:' + home;
	const saved = scope.style.getPropertyValue('--font-scale');
	const apply = (value) => {
		select.value = value;
		if (select.selectedIndex === -1) select.value = '1';
		if (select.value !== '1') scope.style.setProperty('--font-scale', select.value);
		else if (saved) scope.style.setProperty('--font-scale', saved);
		else scope.style.removeProperty('--font-scale');
	};
	try { apply(window.localStorage.getItem(key) || '1'); } catch { apply('1'); }
	events.on(select, 'change', () => {
		apply(select.value);
		try { window.localStorage.setItem(key, select.value); } catch {}
	});
	events.on(window, 'storage', (event) => {
		if (event.key === null || event.key === key) apply(event.newValue || '1');
	});
	return () => {
		if (saved) scope.style.setProperty('--font-scale', saved);
		else scope.style.removeProperty('--font-scale');
	};
}

export function mountWoadReader(scope, body, platform) {
	const { document, window } = platform;
	const labels = /^en\b/i.test(document.documentElement.lang) ? copy.en : copy.ko;
	const cleanMedia = mountWoadMedia(scope.querySelector('.woad-hero'), body, platform, labels);
	const events = listeners();
	const actions = document.createElement('div');
	actions.className = 'woad-actions';
	actions.setAttribute('role', 'group');
	actions.setAttribute('aria-label', labels.tools);
	actions.innerHTML = `<button type="button" class="woad-comments">${readerIcon('comment')}<span>${labels.comments}</span></button>
		<label class="woad-size"><span aria-hidden="true"><small>A</small>A</span>
		<select aria-label="${labels.size}"><option value="1">100%</option><option value="1.15">115%</option>
		<option value="1.3">130%</option><option value="1.5">150%</option></select></label>
		<button type="button" data-copy aria-label="${labels.copy}">${readerIcon('link')}</button>
		<button type="button" data-share aria-label="${labels.share}">${readerIcon('share')}</button><span role="status"></span>`;
	body.after(actions);
	const comments = actions.querySelector('.woad-comments');
	const discussion = articleDiscussion(scope);
	if (discussion) events.on(comments, 'click', () => focusArticleDiscussion(discussion));
	else comments.hidden = true;
	const home = document.querySelector('.site-header .brand').href;
	const restoreSize = mountTextSize(actions.querySelector('select'), scope, window, home, events);
	const status = actions.querySelector('[role=status]');
	let timer;
	const notify = (message) => {
		window.clearTimeout(timer);
		status.textContent = message;
		timer = window.setTimeout(() => { status.textContent = ''; }, 3000);
	};
	const title = scope.hasAttribute('data-protected-post') ? labels.protected : scope.querySelector('h1').textContent;
	const cleanShare = mountReaderShare(actions.querySelector('[data-share]'), window, title, notify, actions.querySelector('[data-copy]'));
	return {
		dispose() {
			window.clearTimeout(timer);
			cleanShare();
			cleanMedia();
			restoreSize();
			events.dispose();
			actions.remove();
		},
	};
}
