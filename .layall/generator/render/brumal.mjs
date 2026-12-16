import { esc, excerpt } from './text.mjs';

const icon = (path) => `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;
const background = (url) => esc('url(' + JSON.stringify(url) + ')');

export function brumalTitle(title, cover, listUrl) {
	const style = cover ? ` style="--brumal-cover:${background(cover)}"` : '';
	return `<div class="brumal-hero"${style}><div class="brumal-tools">
		<a href="${esc(listUrl)}" aria-label="글 닫고 목록으로">${icon('m6 6 12 12M18 6 6 18')}</a>
		<button type="button" data-brumal-bookmark hidden aria-label="북마크" aria-pressed="false">${icon('M6 3.5h12v17l-6-4-6 4z')}</button>
		<span class="brumal-status" role="status"></span></div><h1>${esc(title)}</h1></div>`;
}

const relatedPath = (bookId) => `assets/brumal/${bookId}.json`;

export function emitBrumalRelated(books, images, postUrl, write) {
	for (const book of books) {
		if (!book.items.length) continue;
		const entries = book.orderedItems.filter((post) => !post.protectedEnvelope).map((post) => ({
			href: postUrl(post),
			title: String(post.title || 'Untitled'),
			excerpt: excerpt(post.body, 120),
			thumbnail: images.get(post.postId),
		}));
		write(relatedPath(book.id), JSON.stringify(entries));
	}
}

export function brumalRelated(bookId, listUrl, art, href) {
	const styles = ['nightstand', 'bedroom', 'coffee'].flatMap((name, i) =>
		art?.[name] ? [`--brumal-thumb-${i + 1}:${background(href('/' + art[name]))}`] : []
	);
	return `<nav class="brumal-related" aria-label="관련 글" data-brumal-related="${esc(href('/' + relatedPath(bookId)))}" style="${styles.join(';')}"><a href="${esc(listUrl)}">같은 책의 글 보기</a></nav>`;
}
