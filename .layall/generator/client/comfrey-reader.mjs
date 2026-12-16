import { mountArticleSpeech } from './article-speech.mjs';
import { mountEssayToolbar } from './essay-toolbar.mjs';
import { listeners } from './lifecycle.mjs';
import { articleDiscussion, focusArticleDiscussion, mountReaderShare, readerIcon } from './reader-actions.mjs';
import { mountReaderBookmark } from './reader-bookmark.mjs';

function mountDiscussionActions(scope, row, labels, locale, events) {
	const discussion = articleDiscussion(scope);
	if (!discussion) return;
	row.insertAdjacentHTML('afterbegin', `<details class="comfrey-reactions">
		<summary aria-label="${labels.reactions}">${readerIcon('reaction')}<span></span></summary>
		<div class="comfrey-reaction-menu"><p></p><button type="button">${labels.react}</button></div>
	</details><button type="button" data-comments aria-label="${labels.comments}">${readerIcon('comment')}<span></span></button>`);
	const details = row.querySelector('details');
	const summary = details.querySelector('summary');
	const comments = row.querySelector('[data-comments]');
	const format = new Intl.NumberFormat(locale, { notation: 'compact' });
	const breakdown = details.querySelector('p');
	const update = () => {
		breakdown.textContent = discussion.dataset.reactionSummary || '';
		for (const [control, label, count] of [
			[summary, labels.reactions, discussion.dataset.reactionCount],
			[comments, labels.comments, discussion.dataset.commentCount],
		]) {
			if (count === undefined) continue;
			control.querySelector('span').textContent = format.format(Number(count));
			control.setAttribute('aria-label', label + ' · ' + count);
		}
	};
	const openDiscussion = () => {
		details.open = false;
		focusArticleDiscussion(discussion);
	};
	events.on(discussion, 'layall:discussion-counts', update);
	events.on(details.querySelector('button'), 'click', openDiscussion);
	events.on(comments, 'click', openDiscussion);
	events.on(row.ownerDocument, 'click', (event) => {
		if (details.open && !details.contains(event.target)) details.open = false;
	});
	events.on(row.ownerDocument, 'keydown', (event) => {
		if (details.open && event.key === 'Escape') {
			details.open = false;
			summary.focus();
		}
	});
	update();
}

export function mountComfreyReader(scope, body, platform) {
	const { document, window } = platform;
	const english = /^en\b/i.test(document.documentElement.lang);
	const labels = english
		? { tools: 'Article actions', reactions: 'Reactions', react: 'Leave a reaction', comments: 'Comments', save: 'Bookmark', share: 'Share article', listen: 'Listen to article' }
		: { tools: '글 도구', reactions: '반응', react: '반응 남기기', comments: '댓글', save: '북마크', share: '글 공유', listen: '본문 듣기' };
	const isPrivate = scope.hasAttribute('data-protected-post');
	const title = isPrivate ? (english ? 'Protected article' : '보호된 글') : scope.querySelector('h1').textContent;
	const toolbar = mountEssayToolbar(scope, document, 'comfrey');
	toolbar.tools.innerHTML = `<button type="button" aria-label="${labels.listen}">${readerIcon('listen')}</button>`;

	const row = document.createElement('div');
	row.className = 'comfrey-actions';
	row.setAttribute('role', 'group');
	row.setAttribute('aria-label', labels.tools);
	row.innerHTML = `<button type="button" data-bookmark aria-label="${labels.save}">${readerIcon('bookmark')}</button>
		<button type="button" data-share aria-label="${labels.share}">${readerIcon('share')}</button><span role="status"></span>`;
	body.after(row);
	const events = listeners();
	mountDiscussionActions(scope, row, labels, english ? 'en' : 'ko', events);
	const status = row.querySelector('[role=status]');
	let timeout;
	const notify = (message) => {
		window.clearTimeout(timeout);
		status.textContent = message;
		timeout = window.setTimeout(() => { status.textContent = ''; }, 3000);
	};
	const closeSpeech = mountArticleSpeech(toolbar.tools.firstElementChild, body, platform, isPrivate, notify);
	const closeBookmark = mountReaderBookmark(row.querySelector('[data-bookmark]'), status, window, toolbar.home, title);
	const closeShare = mountReaderShare(row.querySelector('[data-share]'), window, title, notify);
	return {
		dispose() {
			closeSpeech();
			closeBookmark();
			closeShare();
			events.dispose();
			window.clearTimeout(timeout);
			row.remove();
			toolbar.dispose();
		},
	};
}
