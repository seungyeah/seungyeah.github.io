import { listeners } from './lifecycle.mjs';
import { readerIcon } from './reader-actions.mjs';

const clock = (seconds) => Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');

export function mountWoadMedia(hero, body, { document, window }, labels) {
	if (!hero) return () => {};
	const videoFigure = body.querySelector('figure.article-video');
	const imageFigure = body.querySelector('img:not(.map-place-map img)')?.closest('figure.article-image');
	const figure = videoFigure || (imageFigure?.parentElement === body && imageFigure);
	if (!figure) return () => {};
	const video = videoFigure?.querySelector('video');
	const marker = document.createComment('Article footage');
	figure.before(marker);
	const move = (to, before = null) => {
		if (to.moveBefore) to.moveBefore(figure, before);
		else {
			const playing = video && !video.paused && !video.ended;
			to.insertBefore(figure, before);
			if (playing) void video.play().catch(() => {});
		}
	};
	const restoreFigure = () => {
		if (marker.parentNode) move(marker.parentNode, marker);
		marker.remove();
	};
	move(hero);
	if (!video) return restoreFigure;
	const events = listeners();
	const autoplay = video.autoplay;
	const nativeControls = video.controls;
	const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
	const honorMotion = () => {
		video.autoplay = autoplay && !motion.matches;
		if (motion.matches) video.pause();
	};
	honorMotion();
	video.controls = false;

	const controls = document.createElement('div');
	controls.className = 'woad-video-controls';
	controls.innerHTML = `<button type="button" class="woad-play"></button>
		<div class="woad-transport"><input type="range" aria-label="${labels.seek}" value="0" min="0" max="1" step="0.1">
		<button type="button" class="woad-mute"></button></div>`;
	hero.append(controls);
	const play = controls.querySelector('.woad-play');
	const mute = controls.querySelector('.woad-mute');
	const range = controls.querySelector('input');
	const syncTime = () => {
		const available = Number.isFinite(video.duration) && video.duration > 0;
		range.disabled = !available;
		if (!available) return;
		range.max = video.duration;
		range.value = video.currentTime;
		range.setAttribute('aria-valuetext', clock(video.currentTime) + ' / ' + clock(video.duration));
	};
	const sync = () => {
		const paused = video.paused || video.ended;
		hero.toggleAttribute('data-playing', !paused);
		hero.toggleAttribute('data-has-frame', video.readyState >= 2 && !video.error);
		play.disabled = !(video.currentSrc || video.getAttribute('src')) || !!video.error;
		play.innerHTML = readerIcon(paused ? 'listen' : 'pause');
		play.setAttribute('aria-label', paused ? labels.play : labels.pause);
		mute.innerHTML = readerIcon(video.muted ? 'muted' : 'sound');
		mute.setAttribute('aria-label', video.muted ? labels.unmute : labels.mute);
		mute.disabled = play.disabled;
		syncTime();
	};
	events.on(play, 'click', () => {
		if (video.paused || video.ended) {
			void video.play().catch((error) => {
				const status = figure.querySelector('[data-video-status]');
				if (status && controls.isConnected && error.name !== 'AbortError') status.textContent = labels.playError;
				sync();
			});
		} else video.pause();
	});
	events.on(mute, 'click', () => { video.muted = !video.muted; });
	events.on(range, 'input', () => { if (!range.disabled) video.currentTime = range.valueAsNumber; });
	for (const type of ['loadstart', 'loadedmetadata', 'loadeddata', 'durationchange', 'play', 'pause', 'volumechange', 'ended', 'emptied', 'error'])
		events.on(video, type, sync);
	events.on(video, 'timeupdate', syncTime);
	events.on(motion, 'change', honorMotion);
	sync();
	return () => {
		events.dispose();
		controls.remove();
		hero.removeAttribute('data-playing');
		hero.removeAttribute('data-has-frame');
		video.controls = nativeControls;
		restoreFigure();
		video.autoplay = autoplay;
	};
}
