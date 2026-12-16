import { esc, excerpt } from './text.mjs';

export function essaySummary(summaries) {
	const first = Array.isArray(summaries) && summaries.find((entry) => typeof entry === 'string' && entry.trim());
	const summary = first && excerpt(first, 220);
	return summary ? `<p class="article-dek">${esc(summary)}</p>` : '';
}

export function articleByline(author, bio, photo, locale, feedUrl) {
	if (!author.trim()) return '';
	const initial = esc(Array.from(author.trim())[0]);
	const english = /^en\b/i.test(locale);
	const label = english ? 'Written by' : '작성자';
	const follow = feedUrl
		? `<a class="comfrey-follow" href="${esc(feedUrl)}" type="application/rss+xml" aria-label="${english ? 'Follow via RSS' : 'RSS로 구독'}">${english ? 'Follow' : '구독'}</a>`
		: '';
	return `<div class="article-byline"><span class="byline-avatar" aria-hidden="true">${photo || initial}<span class="byline-pen"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m5 16-1 4 4-1L19 8l-3-3L5 16zm9-9 3 3"/></svg></span></span><div><small>${label}</small><strong>${esc(author)}</strong>${bio.trim() ? `<span class="byline-bio"> · ${esc(bio.trim())}</span>` : ''}</div>${follow}</div>`;
}
