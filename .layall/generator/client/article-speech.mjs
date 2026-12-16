import { createNarration, narrationText } from './narration.mjs';
import { readerIcon } from './reader-actions.mjs';

export function mountArticleSpeech(button, body, { document, window }, protectedPost, notify) {
	const language = document.documentElement.lang;
	const english = /^en\b/i.test(language);
	const labels = english
		? { start: 'Listen to article', stop: 'Stop reading', voice: 'No on-device voice for this language.', speech: 'Unable to read this article.' }
		: { start: '본문 듣기', stop: '읽기 중지', voice: '이 언어의 기기 음성이 없습니다.', speech: '본문을 읽을 수 없습니다.' };
	let active;
	const narration = createNarration({
		window, text: narrationText(body), language, deviceOnly: protectedPost,
		onChange({ playing }) {
			if (active === playing) return;
			active = playing;
			const label = playing ? labels.stop : labels.start;
			button.innerHTML = readerIcon(playing ? 'stop' : 'listen');
			button.title = label;
			button.setAttribute('aria-label', label);
			button.setAttribute('aria-pressed', String(playing));
		},
		onError(reason) {
			notify(labels[reason]);
		},
	});
	if (!narration) {
		button.hidden = true;
		return () => {};
	}
	const toggle = () => { if (active) narration.stop(true); else narration.toggle(); };
	button.addEventListener('click', toggle);
	return () => {
		button.removeEventListener('click', toggle);
		narration.dispose();
	};
}
