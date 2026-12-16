import { readerIcon } from './reader-actions.mjs';

export function mountEssayToolbar(scope, document, theme) {
	const header = document.querySelector('.site-header .header-inner');
	const menu = header.querySelector('[data-nav-toggle]');
	const home = header.querySelector('.brand').href;
	const english = /^en\b/i.test(document.documentElement.lang);
	const back = document.createElement('a');
	back.className = theme + '-back';
	back.href = scope.querySelector('.article-meta a')?.href || home;
	back.setAttribute('aria-label', english ? 'Back to articles' : '글 목록으로');
	back.innerHTML = readerIcon('previous');
	header.prepend(back);

	const tools = document.createElement('div');
	tools.className = theme + '-tools';
	menu.before(tools);
	const menuIcon = document.createElement('span');
	menuIcon.innerHTML = readerIcon('more');
	const menuLabel = menu.getAttribute('aria-label');
	menu.setAttribute('aria-label', english ? 'More' : '더 보기');
	menu.append(menuIcon);
	return {
		back, tools, home,
		dispose() {
			back.remove();
			tools.remove();
			menuIcon.remove();
			if (menuLabel === null) menu.removeAttribute('aria-label');
			else menu.setAttribute('aria-label', menuLabel);
		},
	};
}
