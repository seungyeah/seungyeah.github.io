import { esc, safeExternal } from './text.mjs';

// A Quadrat map uses author-supplied GeoJSON contours. Point locations alone
// do not establish an intensity boundary.
const levels = ['severe', 'very-strong', 'strong', 'moderate'];
const areaOrder = ['water', ...[...levels].reverse()];
const labels = {
	en: { levels: ['Severe', 'Very strong', 'Strong', 'Moderate'], epicenter: 'Epicenter', source: 'Source' },
	ko: { levels: ['심한 진동', '매우 강함', '강함', '보통'], epicenter: '진앙', source: '출처' },
};
const width = 416;
const height = 300;
const coordinate = (point) => Array.isArray(point) && Number.isFinite(point[0]) && Number.isFinite(point[1])
	&& Math.abs(point[0]) <= 180 && Math.abs(point[1]) < 90;
const nonempty = (value) => typeof value === 'string' && value.trim().length > 0;

function mapShapes(features) {
	const shapes = [];
	for (const feature of features) {
		const geometry = feature?.geometry;
		const props = feature?.properties;
		if (feature?.type !== 'Feature' || !geometry || !props) return null;
		const coords = geometry.coordinates;
		if (geometry.type === 'Point') {
			const role = props.role || 'city';
			if (!['city', 'region', 'epicenter'].includes(role) || !coordinate(coords)) return null;
			if (role !== 'epicenter' && !nonempty(props.name)) return null;
			shapes.push({ role, point: coords, label: nonempty(props.name) ? props.name.trim() : '', left: props.labelSide === 'left' });
			continue;
		}
		const role = props.role === 'water' ? 'water' : props.intensity;
		const polygons = geometry.type === 'Polygon' ? [coords] : geometry.type === 'MultiPolygon' ? coords : null;
		if ((!levels.includes(role) && role !== 'water') || !Array.isArray(polygons) || !polygons.length) return null;
		for (const rings of polygons) {
			if (!Array.isArray(rings) || !rings.length || !rings.every((ring) =>
				Array.isArray(ring) && ring.length >= 4 && ring.every(coordinate))) return null;
			shapes.push({ role, rings });
		}
	}
	return shapes;
}

function projection(shapes) {
	let west = Infinity, east = -Infinity, south = Infinity, north = -Infinity, origin;
	const longitude = (lng) => ((lng - origin + 540) % 360) - 180;
	function include([lng, lat]) {
		origin ??= lng;
		west = Math.min(west, longitude(lng));
		east = Math.max(east, longitude(lng));
		south = Math.min(south, lat);
		north = Math.max(north, lat);
	}
	for (const shape of shapes) {
		if (shape.point) include(shape.point);
		else for (const ring of shape.rings) ring.forEach(include);
	}
	// Local equirectangular projection; distances at the middle parallel are in km.
	const kmLat = 111.195;
	const kmLon = kmLat * Math.cos((north + south) * Math.PI / 360);
	if (east - west > 180 || !(east > west && north > south)) return null;
	const pxPerKm = Math.min((width - 64) / ((east - west) * kmLon), (height - 68) / ((north - south) * kmLat));
	if (!Number.isFinite(pxPerKm) || pxPerKm <= 0) return null;
	return {
		xy: ([lng, lat]) => [
			+(width / 2 + (longitude(lng) - (east + west) / 2) * kmLon * pxPerKm).toFixed(2),
			+(height / 2 + ((north + south) / 2 - lat) * kmLat * pxPerKm).toFixed(2),
		],
		pxPerKm,
	};
}

function distanceScale(pxPerKm) {
	function bar(kmPerUnit, unit, y) {
		const limit = 88 / (pxPerKm * kmPerUnit);
		const base = 10 ** Math.floor(Math.log10(limit));
		const units = ([5, 2, 1].find((step) => step * base <= limit) || 1) * base;
		const length = +(units * kmPerUnit * pxPerKm).toFixed(2);
		const start = width - 12 - length;
		return `<text x="${start}" y="${y - 6}">${+units.toPrecision(3)} ${unit}</text><path d="M${start} ${y - 3}v6m0-3h${length}m0-3v6"/>`;
	}
	return `<g class="quadrat-scale">${bar(1, 'km', height - 31)}${bar(1.609344, 'mi', height - 9)}</g>`;
}

function annotation(shape, xy, copy) {
	const [x, y] = xy(shape.point);
	const name = esc(nonempty(shape.label) ? shape.label : copy.epicenter);
	if (shape.role === 'region') return `<text class="quadrat-region" x="${x}" y="${y}" text-anchor="middle">${name}</text>`;
	const left = shape.left || x > width * 0.7;
	const offset = shape.role === 'epicenter' ? 24 : 9;
	const dx = left ? -offset : offset;
	const labelX = x + dx;
	const anchor = left ? 'end' : 'start';
	const marker = shape.role === 'epicenter'
		? `<path class="quadrat-leader" d="M${x} ${y}h${dx}"/><circle class="quadrat-epicenter-ring" cx="${x}" cy="${y}" r="6"/>`
		: '';
	return `${marker}<circle class="quadrat-point" cx="${x}" cy="${y}" r="3.2"/><text class="quadrat-label" x="${labelX}" y="${y - 5}" text-anchor="${anchor}">${name}</text>`;
}

export function quadratMap(source, locale = 'ko') {
	if (source.length > 512_000) return '';
	let data;
	try { data = JSON.parse(source); } catch { return ''; }
	if (data?.type !== 'FeatureCollection' || !Array.isArray(data.features) || !data.features.length
		|| !nonempty(data.title) || !nonempty(data.source)) return '';
	const shapes = mapShapes(data.features);
	if (!shapes?.some((shape) => levels.includes(shape.role))) return '';
	const project = projection(shapes);
	if (!project) return '';
	const copy = /^en\b/i.test(locale) ? labels.en : labels.ko;
	const areas = shapes.filter((shape) => shape.rings)
		.sort((a, b) => areaOrder.indexOf(a.role) - areaOrder.indexOf(b.role))
		.map(({ role, rings }) => {
			const path = rings.map((ring) => 'M' + ring.map((point) => project.xy(point).join(',')).join('L') + 'Z').join('');
			return `<path class="quadrat-${role}" fill-rule="evenodd" d="${path}"/>`;
		}).join('');
	const points = shapes.filter((shape) => shape.point);
	const annotations = points.map((shape) => annotation(shape, project.xy, copy)).join('');
	const legend = levels.flatMap((level, index) => shapes.some((shape) => shape.role === level)
		? [`<li><i class="quadrat-${level}" aria-hidden="true"></i>${copy.levels[index]}</li>`] : []).join('');
	const title = esc(data.title.trim());
	const placeNames = points.map((shape) => esc(shape.label || copy.epicenter)).join(', ');
	const url = safeExternal(data.sourceUrl);
	const credit = url ? `<a href="${esc(url)}">${esc(data.source)}</a>` : esc(data.source);
	return `<figure class="quadrat-graphic">
		<figcaption><strong>${title}</strong>${nonempty(data.subtitle) ? `<p>${esc(data.subtitle)}</p>` : ''}</figcaption>
		<ul class="quadrat-legend">${legend}</ul>
		<svg class="quadrat-map" viewBox="0 0 ${width} ${height}" role="img" aria-label="${title}${placeNames ? ' · ' + placeNames : ''}">${areas}${annotations}${distanceScale(project.pxPerKm)}</svg>
		<div class="quadrat-credit">${copy.source} · ${credit}</div>
	</figure>`;
}
