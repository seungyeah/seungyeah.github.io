import { esc } from './text.mjs';

export function marketHeader({ photo, stock, listUrl, locale }) {
	const english = /^en\b/i.test(locale);
	const src = photo?.url || stock;
	const style = src ? ` style="--woad-poster:${esc('url(' + JSON.stringify(src) + ')')}"` : '';
	const alt = photo?.url ? photo.alt : english ? 'Stage lights before a presentation' : '발표를 앞두고 조명이 켜진 무대';
	return `<div class="woad-hero"${style}>
		<div class="woad-poster" ${alt ? `role="img" aria-label="${esc(alt)}"` : 'aria-hidden="true"'}></div>
		<a class="woad-back" aria-label="${english ? 'Back to articles' : '글 목록으로'}" href="${esc(listUrl)}">
			<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 4-8 8 8 8"/></svg></a></div>`;
}

// A quoted tag is an author-supplied snapshot, e.g. "$VYRE -1.34%" or "$VYRE $28.50 +2.1%".
export function marketQuote(tag, href) {
	if (typeof tag !== 'string') return '';
	const parts = tag.trim().match(/^(\$?)([A-Z][A-Z0-9.-]{0,11}|\d{6})(?:\s+([$€£₩¥][\d,]+(?:\.\d+)?))?(?:\s+([+−-]?\d+(?:\.\d+)?%))?$/u);
	if (!parts || !(parts[1] || parts[3] || parts[4])) return '';
	const [, , symbol, price, change] = parts;
	const label = `<b>${esc(symbol)}</b>${price ? ` <span>${esc(price)}</span>` : ''}${change ? ` <em${/^[-−]/.test(change) ? ' class="woad-down"' : ''}>${esc(change)}</em>` : ''}`;
	if (!href) return `<span class="woad-private-quote">${label}</span>`;
	return `<a class="tag woad-quote" href="${esc(href)}"><span class="woad-raw-tag">#${esc(tag)}</span><span class="woad-quote-label">${label}</span></a>`;
}
