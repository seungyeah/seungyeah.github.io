import { listeners } from './lifecycle.mjs';
import { navigationPath } from './navigation-data.mjs';
import { readerLibrary } from './reader-library.mjs';

export function mountReaderCollections({ document, window, host, home, title, bookmark, collections, removeBookmark, notify }) {
	const events = listeners();
	const library = readerLibrary(window, home, title);
	const { base, prefix, read } = library;
	const dialog = document.createElement('dialog');
	dialog.className = 'reader-collections';
	dialog.setAttribute('aria-label', '컬렉션');
	dialog.innerHTML = `<header><h2>컬렉션</h2><form method="dialog"><button aria-label="닫기">×</button></form></header>
		<label>컬렉션 선택<select></select></label>
		<button type="button" data-membership></button>
		<ul></ul>
		<form data-create><label>새 컬렉션 이름<input required maxlength="60" autocomplete="off"></label><button>만들고 추가</button></form>
		<p role="status"></p>`;
	host.append(dialog);
	const select = dialog.querySelector('select');
	const list = dialog.querySelector('ul');
	const membership = dialog.querySelector('[data-membership]');
	const form = dialog.querySelector('[data-create]');
	const input = form.querySelector('input');
	const status = dialog.querySelector('[role=status]');
	const defaultGroup = '읽기 목록';
	let group = defaultGroup;

	function sync() {
		const storage = window.localStorage;
		const current = read();
		bookmark.setAttribute('aria-pressed', String(!!current?.bookmark));
		if (removeBookmark) removeBookmark.hidden = !current?.bookmark;
		if (!dialog.open) return;
		const groups = new Set([defaultGroup]);
		if (group) groups.add(group);
		const posts = [];
		for (let i = 0; i < storage.length; i++) {
			const itemKey = storage.key(i);
			if (!itemKey?.startsWith(prefix)) continue;
			let pathname;
			try {
				pathname = navigationPath(itemKey.slice(prefix.length), base + 'posts/', window.location.origin);
			} catch {
				continue;
			}
			const entry = read(itemKey);
			if (!entry) continue;
			for (const name of entry.groups) groups.add(name);
			if (group ? entry.groups.includes(group) : entry.bookmark) posts.push({ pathname, ...entry });
		}
		select.replaceChildren();
		for (const name of ['', ...groups]) {
			const option = document.createElement('option');
			option.value = name;
			option.textContent = name || '북마크';
			select.append(option);
		}
		select.value = group;
		const saved = group ? current?.groups.includes(group) : current?.bookmark;
		membership.textContent = saved ? '이 글 빼기' : '이 글 추가';
		list.replaceChildren();
		for (const post of posts) {
			const row = document.createElement('li');
			const link = document.createElement('a');
			link.href = post.pathname;
			link.textContent = post.title;
			row.append(link);
			list.append(row);
		}
		status.textContent = posts.length ? '' : '저장한 글이 없습니다.';
	}
	function storageAction(action) {
		try {
			action();
		} catch {
			const message = '브라우저 저장소를 사용할 수 없습니다.';
			if (dialog.open) status.textContent = message;
			else notify(message);
		}
	}
	function change(name, add) {
		library.change(name, add);
		sync();
	}
	events.on(bookmark, 'click', () => storageAction(() => change('')));
	events.on(removeBookmark, 'click', () => storageAction(() => {
		if (read()?.bookmark) change('');
		else sync();
		bookmark.focus({ preventScroll: true });
	}));
	events.on(window, 'pageshow', () => storageAction(sync));
	events.on(collections, 'click', () => {
		dialog.showModal();
		storageAction(sync);
	});
	events.on(select, 'change', () => {
		group = select.value;
		storageAction(sync);
	});
	events.on(membership, 'click', () => storageAction(() => change(group)));
	events.on(form, 'submit', (event) => {
		event.preventDefault();
		const name = input.value.trim();
		if (!name || name === '북마크') {
			status.textContent = '다른 컬렉션 이름을 입력하세요.';
			input.focus();
			return;
		}
		storageAction(() => {
			group = name;
			change(name, true);
			input.value = '';
		});
	});
	events.on(window, 'storage', (event) => {
		if (event.key === null || event.key.startsWith(prefix)) storageAction(sync);
	});
	storageAction(sync);
	return () => {
		events.dispose();
		if (dialog.open) dialog.close();
		dialog.remove();
	};
}
