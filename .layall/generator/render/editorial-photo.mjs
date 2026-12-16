import { esc } from './text.mjs';

const photographs = {
	contour: {
		author: 'Martin de Arriba',
		page: 'https://www.pexels.com/photo/29858811/',
		en: 'Ladders and equipment on an empty rehearsal stage',
		ko: '사다리와 장비가 놓인 빈 연습 무대',
	},
	comfrey: {
		author: 'Anastasia Lashkevich',
		page: 'https://www.pexels.com/photo/8809677/',
		en: 'A person walking through a misty field',
		ko: '안개 낀 들판을 걷는 사람',
	},
	sirocco: {
		author: 'Rosa Stone',
		page: 'https://www.pexels.com/photo/figurine-of-woman-with-potted-plant-on-head-on-shelf-20879264/',
		en: 'A leafy plant growing from a ceramic bust',
		ko: '도자기 흉상 화분에서 자라는 초록 식물',
	},
	portolan: {
		author: 'Tokuo Nobuhiro',
		page: 'https://www.pexels.com/photo/28184505/',
		en: 'A woman in a pale collared shirt beside a window',
		ko: '밝은 셔츠를 입고 창가에 선 여성',
	},
};

export const editorialPhotoThemes = Object.keys(photographs);

export function editorialPhoto(rendered, cover, stock, locale) {
	if (rendered.leadPhoto)
		return `<div class="editorial-photo" data-lead-from-prose>${rendered.leadPhoto}</div>`;
	const image = rendered.firstImage;
	const src = image?.url || cover;
	const picture = (url, alt) =>
		`<img src="${esc(url)}" alt="${esc(alt)}" loading="lazy" decoding="async">`;
	if (src) {
		const caption = image?.alt ? `<figcaption>${esc(image.alt)}</figcaption>` : '';
		return `<div class="editorial-photo"><figure>${picture(src, image?.alt || '')}${caption}</figure></div>`;
	}
	const english = /^en\b/i.test(locale);
	const figures = Object.entries(photographs).filter(([theme]) => stock[theme]).map(([theme, work]) => {
		const credit = (english ? 'Photograph by ' : '사진 ') + work.author + ' / Pexels';
		return `<figure data-stock="${theme}">${picture(stock[theme], english ? work.en : work.ko)}<figcaption><a href="${work.page}">${credit}</a></figcaption></figure>`;
	});
	return figures.length ? `<div class="editorial-photo">${figures.join('')}</div>` : '';
}
