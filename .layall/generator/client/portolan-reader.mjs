import { listeners } from './lifecycle.mjs';
import { createNarration, narrationText } from './narration.mjs';
import { mountReaderShare, readerIcon } from './reader-actions.mjs';
import { mountReaderBookmark } from './reader-bookmark.mjs';
import { postDirectory } from './navigation-data.mjs';

const copy = {
	en: {
		back: 'Back', save: 'Bookmark', share: 'Share story', heading: 'Hear this story',
		start: 'Listen', resume: 'Resume listening', pause: 'Pause', again: 'Listen again',
		close: 'Close player', publisher: 'Published by', remaining: (n) => `About ${n} min left`,
		voice: 'No on-device voice for this language.', speech: 'Narration is unavailable.',
	},
	ko: {
		back: '목록', save: '북마크', share: '글 공유', heading: '이 글 듣기',
		start: '듣기', resume: '이어서 듣기', pause: '일시정지', again: '다시 듣기',
		close: '플레이어 닫기', publisher: '발행', remaining: (n) => `약 ${n}분 남음`,
		voice: '이 언어의 기기 음성이 없습니다.', speech: '본문을 읽을 수 없습니다.',
	},
};

// Bind the saved offset to this version of the public article.
function resumeKey(pathname, text) {
	let hash = 0;
	for (let i = 0; i < text.length; i++) hash = (Math.imul(hash, 31) + text.charCodeAt(i)) | 0;
	return { key: 'layall:narration:' + postDirectory(pathname), version: hash };
}

function mountAudio(scope, body, { document, window }, labels, title, section, publisher, isPrivate) {
	if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) return () => {};
	const text = narrationText(body);
	if (!text) return () => {};
	const saved = !isPrivate && resumeKey(window.location.pathname, text);
	let offset = 0;
	if (saved) {
		try {
			const stored = JSON.parse(window.localStorage.getItem(saved.key));
			if (stored?.version === saved.version && Number.isInteger(stored.offset)) offset = stored.offset;
		} catch { /* Storage is optional. */ }
	}
	const events = listeners();
	const card = document.createElement('section');
	card.className = 'portolan-audio';
	card.setAttribute('aria-label', labels.heading);
	card.innerHTML = `<div class="portolan-card"><h2>${readerIcon('headphones')}${labels.heading}</h2>
		<p class="portolan-story-title"></p><button type="button" class="portolan-listen">
		<span class="portolan-disc" aria-hidden="true"></span><span data-label></span></button>
		<span class="portolan-time"></span><p class="portolan-notice" role="status"></p></div>`;
	card.querySelector('.portolan-story-title').textContent = title;
	if (publisher) {
		const credit = document.createElement('p');
		credit.className = 'portolan-presented';
		credit.textContent = labels.publisher + ' ' + publisher;
		card.append(credit);
	}
	body.before(card);
	const mini = document.createElement('div');
	mini.className = 'portolan-mini';
	mini.setAttribute('role', 'group');
	mini.setAttribute('aria-label', labels.heading);
	mini.innerHTML = `<div class="portolan-track" aria-hidden="true"><i></i></div>
		<div class="portolan-mini-row"><button type="button" class="portolan-close" aria-label="${labels.close}">${readerIcon('close')}</button>
		<div class="portolan-title"><small></small><strong></strong></div><button type="button" class="portolan-play"></button></div>`;
	const kicker = mini.querySelector('small');
	kicker.textContent = section;
	mini.querySelector('strong').textContent = title;
	body.after(mini);
	const mainButton = card.querySelector('button');
	const miniButton = mini.querySelector('.portolan-play');
	const disc = card.querySelector('.portolan-disc');
	const action = card.querySelector('[data-label]');
	const remaining = card.querySelector('.portolan-time');
	const notice = card.querySelector('[role=status]');
	const track = mini.querySelector('.portolan-track i');
	const cjk = /[\p{Script=Han}\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}]/gu;
	const characters = text.match(cjk)?.length ?? 0;
	const words = text.replace(cjk, ' ').match(/[\p{L}\p{N}]+/gu)?.length ?? 0;
	const minutes = Math.max(1, characters / 300 + words / 155);
	let lastLabel, lastSave = 0, persisted = offset;
	const narration = createNarration({
		window, text, language: document.documentElement.lang, deviceOnly: isPrivate, position: offset,
		onChange({ position, playing, complete }) {
			const progress = position / text.length;
			track.style.width = (progress * 100) + '%';
			remaining.textContent = complete ? '' : labels.remaining(Math.ceil(minutes * (1 - progress)));
			const label = playing ? labels.pause : complete ? labels.again : position ? labels.resume : labels.start;
			if (label !== lastLabel) {
				const icon = readerIcon(playing ? 'pause' : 'listen');
				disc.innerHTML = miniButton.innerHTML = icon;
				action.textContent = label;
				miniButton.setAttribute('aria-label', label);
				lastLabel = label;
			}
			const checkpoint = complete ? 0 : position;
			if (saved && checkpoint !== persisted && (!playing || Date.now() - lastSave >= 10000)) {
				try {
					if (checkpoint) window.localStorage.setItem(saved.key, JSON.stringify({ version: saved.version, offset: checkpoint }));
					else window.localStorage.removeItem(saved.key);
					persisted = checkpoint;
				} catch { /* Playback can continue without storage. */ }
				lastSave = Date.now();
			}
		},
		onError(reason) {
			notice.textContent = labels[reason];
			kicker.textContent = labels[reason];
		},
	});
	const show = (open) => {
		mini.hidden = !open;
		scope.toggleAttribute('data-portolan-player', open);
	};
	show(true);
	const toggle = () => {
		notice.textContent = '';
		kicker.textContent = section;
		show(true);
		narration.toggle();
	};
	events.on(mainButton, 'click', toggle);
	events.on(miniButton, 'click', toggle);
	events.on(mini.querySelector('.portolan-close'), 'click', () => {
		narration.stop();
		show(false);
		mainButton.focus({ preventScroll: true });
	});
	return () => {
		events.dispose();
		narration.dispose();
		show(false);
		mini.remove();
		card.remove();
	};
}

export function mountPortolanReader(scope, body, platform) {
	const { document, window } = platform;
	const labels = /^en\b/i.test(document.documentElement.lang) ? copy.en : copy.ko;
	const header = document.querySelector('.site-header .header-inner');
	const brand = header.querySelector('.brand');
	const folder = scope.querySelector('.article-meta a');
	const title = scope.querySelector('h1').textContent;
	const isPrivate = scope.hasAttribute('data-protected-post');
	const publicTitle = isPrivate ? '보호된 글' : title;
	const back = document.createElement('a');
	back.className = 'portolan-back';
	back.href = folder?.href || brand.href;
	back.innerHTML = readerIcon('arrowBack') + labels.back;
	header.prepend(back);
	const tools = document.createElement('div');
	tools.className = 'portolan-tools';
	tools.innerHTML = `<button type="button" aria-label="${labels.save}">${readerIcon('bookmark')}</button>
		<button type="button" aria-label="${labels.share}">${readerIcon('share')}</button><span role="status"></span>`;
	header.querySelector('[data-nav-toggle]').before(tools);
	const [bookmark, share] = tools.querySelectorAll('button');
	const status = tools.querySelector('[role=status]');
	const closeBookmark = mountReaderBookmark(bookmark, status, window, brand.href, publicTitle);
	const closeShare = mountReaderShare(share, window, publicTitle, (message) => { status.textContent = message; });
	const closeAudio = mountAudio(scope, body, platform, labels, title, folder?.textContent || '', brand.textContent.trim(), isPrivate);
	return {
		dispose() {
			closeAudio();
			closeShare();
			closeBookmark();
			tools.remove();
			back.remove();
		},
	};
}
