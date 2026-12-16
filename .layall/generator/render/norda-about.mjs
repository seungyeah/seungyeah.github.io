import { esc } from './text.mjs';

const studio = `<svg class="norda-studio" viewBox="0 0 640 320" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
	<path fill="#373d45" d="M156 0h484v230H156z"/>
	<path fill="#454c54" d="M156 0h484v58H156z"/>
	<path fill="#3d444c" d="M156 63h484v59H156z"/>
	<path fill="#30353c" d="M156 187h484v43H156z"/>
	<path fill="none" stroke="#20232a" stroke-width="5" d="M156 0v231m94-231v231m94-231v231m94-231v231m94-231v231m94-231v231M156 60h484m-484 64h484m-484 62h484"/>
	<path fill="#15171d" d="M0 235h640v85H0z"/>
	<path fill="#40434a" d="M0 176q34-12 46 18l19 126H0z"/>
	<path fill="#0e1014" d="M80 320l5-67q4-48 33-72 16-13 44-12l36 15 13 45 61 21-4 14-66-10-8 66z"/>
	<path fill="#181a20" d="M153 173q-12-10-10-40 1-27 27-31 30-3 36 21l3 22-7 4-2 16q-2 13-17 13l1 14z"/>
	<path fill="#111318" d="M141 144q-5-25 6-38 13-15 36-11 21 3 25 23l-19-4-5 10-15 1-7 22z"/>
	<path fill="#0c0e12" d="M196 252h444v10H196zM554 260h8v60h-8z"/>
	<path fill="#282b32" d="M267 248h67l16-44h-63z"/>
	<path fill="#4e5259" d="M255 248h80v4h-80z"/>
	<path fill="#9c533b" d="M389 232h14v18h-14z"/>
	<path fill="none" stroke="#9c533b" stroke-width="3" d="M403 235h3q6 0 4 6-1 4-7 4"/>
	<path fill="#c9c2bb" d="M389 231h14v3h-14z"/>
</svg>`;

export function renderNordaAbout({
	locale,
	author,
	authorBio,
	introduction,
	image,
	profileLinks,
	postCount,
	bookCount,
	tagCount,
	pinnedCount,
}) {
	const english = String(locale ?? '').toLowerCase().startsWith('en');
	const stats = [
		[postCount, 'Posts', english ? 'Published entries' : '발행한 글'],
		[bookCount, 'Books', english ? 'Collections on the shelf' : '책장의 분류'],
		[tagCount, 'Tags', english ? 'Topics in the archive' : '글에 사용한 태그'],
		[pinnedCount, 'Pinned', english ? 'Selected by the author' : '작성자가 고정한 글'],
	];
	const tiles = stats
		.map(([value, label, caption]) => `<div class="norda-stat">
			<dt>${caption}</dt>
			<dd>${value}<small aria-hidden="true">(${label})</small></dd>
		</div>`)
		.join('');
	return `<div class="norda-intro">
		<h1>About</h1>
		${image || author ? `<div class="norda-byline">${image}${author ? `<span>${esc(author)}</span>` : ''}</div>` : ''}
		${authorBio ? `<p class="profile-bio">${esc(authorBio)}</p>` : ''}
		${introduction}
		${profileLinks}
	</div><dl class="norda-stats">${tiles}</dl>${studio}`;
}
