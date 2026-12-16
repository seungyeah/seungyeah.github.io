// Keep an utterance short enough for mobile voices. Prefer a sentence or word
// boundary and leave surrogate pairs intact when the text has no spaces.
function nextPhrase(text, start) {
	const rest = text.slice(start, start + 180).replace(/[\uD800-\uDBFF]$/, '');
	if (start + rest.length === text.length) return rest;
	const sentence = rest.match(/^.*[.!?。！？]\s*/u);
	const word = rest.match(/^.*\s+/u);
	return sentence?.[0] || word?.[0] || rest || text[start];
}

export function createNarration({ window, text, language, deviceOnly, position = 0, onChange, onError }) {
	const speech = window.speechSynthesis;
	if (!speech || !window.SpeechSynthesisUtterance || !text.length) return null;
	let cursor = position >= 0 && position < text.length ? position : 0;
	let current = null;
	let complete = false;
	const changed = () => onChange({ position: cursor, playing: !!current, complete });
	const stop = (reset = false) => {
		const speaking = !!current;
		current = null;
		if (speaking) speech.cancel();
		if (reset) {
			cursor = 0;
			complete = false;
		}
		changed();
	};
	const play = () => {
		if (current) return;
		const voice = deviceOnly && speech.getVoices().find((item) =>
			item.localService && item.lang.toLowerCase().split(/[-_]/)[0] === language.toLowerCase().split(/[-_]/)[0]
		);
		if (deviceOnly && !voice) return onError('voice');
		if (complete) { cursor = 0; complete = false; }
		const next = () => {
			while (cursor < text.length && /\s/u.test(text[cursor])) cursor++;
			if (cursor >= text.length) {
				current = null;
				complete = true;
				changed();
				return;
			}
			const start = cursor;
			const phrase = nextPhrase(text, start);
			const utterance = new window.SpeechSynthesisUtterance(phrase);
			utterance.lang = language;
			if (voice) utterance.voice = voice;
			current = utterance;
			utterance.onboundary = (event) => {
				if (current !== utterance || !Number.isInteger(event.charIndex)) return;
				cursor = start + Math.min(phrase.length, Math.max(0, event.charIndex));
				changed();
			};
			utterance.onend = () => {
				if (current !== utterance) return;
				cursor = start + phrase.length;
				next();
			};
			const fail = () => {
				if (current !== utterance) return;
				current = null;
				changed();
				onError('speech');
			};
			utterance.onerror = fail;
			changed();
			try { speech.speak(utterance); } catch { fail(); }
		};
		next();
	};
	window.addEventListener('pagehide', stopOnHide);
	function stopOnHide() { stop(); }
	changed();
	return {
		toggle() { if (current) stop(); else play(); },
		stop,
		dispose() {
			window.removeEventListener('pagehide', stopOnHide);
			stop();
		},
	};
}

export function narrationText(body) {
	return body.innerText.replace(/\s+/gu, ' ').trim();
}
