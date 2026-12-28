'use strict';
'require baseclass';

/* Minimal ISO/IEC 18004 QR Code generator (Byte mode, Versions 1..40, ECC Level L)
 * producing crisp inline SVG without any external libraries or network requests. */

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
(function initGf() {
	let x = 1;
	for (let i = 0; i < 255; i++) {
		EXP[i] = x;
		LOG[x] = i;
		x <<= 1;
		if (x & 0x100) x ^= 0x11d;
	}
	for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
})();

function gfMul(a, b) {
	return (a === 0 || b === 0) ? 0 : EXP[LOG[a] + LOG[b]];
}

function rsGenerator(deg) {
	let poly = [ 1 ];
	for (let i = 0; i < deg; i++) {
		const next = new Array(poly.length + 1).fill(0);
		for (let j = 0; j < poly.length; j++) {
			next[j] ^= poly[j];
			next[j + 1] ^= gfMul(poly[j], EXP[i]);
		}
		poly = next;
	}
	return poly;
}

function rsRemainder(data, ecLen) {
	const gen = rsGenerator(ecLen);
	const rem = new Uint8Array(ecLen);
	for (let i = 0; i < data.length; i++) {
		const factor = data[i] ^ rem[0];
		rem.copyWithin(0, 1);
		rem[ecLen - 1] = 0;
		for (let j = 0; j < ecLen; j++) rem[j] ^= gfMul(gen[j + 1], factor);
	}
	return rem;
}

/* [ecPerBlock, numBlocks] for ECC Level L, versions 1..40 (ISO/IEC 18004 Table 9) */
const EC_L = [
	null,
	[ 7, 1 ], [ 10, 1 ], [ 15, 1 ], [ 20, 1 ], [ 26, 1 ],
	[ 18, 2 ], [ 20, 2 ], [ 24, 2 ], [ 30, 2 ], [ 18, 4 ],
	[ 20, 4 ], [ 24, 4 ], [ 26, 4 ], [ 30, 4 ], [ 22, 6 ],
	[ 24, 6 ], [ 28, 6 ], [ 30, 6 ], [ 28, 7 ], [ 28, 8 ],
	[ 28, 8 ], [ 28, 9 ], [ 30, 9 ], [ 30, 10 ], [ 26, 12 ],
	[ 28, 12 ], [ 30, 12 ], [ 30, 13 ], [ 30, 14 ], [ 30, 15 ],
	[ 30, 16 ], [ 30, 17 ], [ 30, 18 ], [ 30, 19 ], [ 30, 19 ],
	[ 30, 20 ], [ 30, 21 ], [ 30, 22 ], [ 30, 24 ], [ 30, 25 ]
];

function numRawDataModules(ver) {
	let result = (16 * ver + 128) * ver + 64;
	if (ver >= 2) {
		const numAlign = Math.floor(ver / 7) + 2;
		result -= (25 * numAlign - 10) * numAlign - 55;
		if (ver >= 7) result -= 36;
	}
	return result;
}

function dataCodewordsL(ver) {
	const [ ecPerBlock, numBlocks ] = EC_L[ver];
	return Math.floor(numRawDataModules(ver) / 8) - ecPerBlock * numBlocks;
}

function alignPositions(ver) {
	if (ver === 1) return [];
	const numAlign = Math.floor(ver / 7) + 2;
	const step = ver === 32 ? 26 : Math.ceil((ver * 4 + 4) / (numAlign * 2 - 2)) * 2;
	const pos = [ 6 ];
	for (let p = ver * 4 + 10; pos.length < numAlign; p -= step) pos.splice(1, 0, p);
	return pos;
}

function encodeData(bytes) {
	let ver = 1;
	for (; ver <= 40; ver++) {
		const countBits = ver < 10 ? 8 : 16;
		const neededBytes = Math.ceil((4 + countBits + bytes.length * 8) / 8);
		if (neededBytes <= dataCodewordsL(ver)) break;
	}
	if (ver > 40) throw new Error('QR payload too large');

	const cap = dataCodewordsL(ver);
	const bits = [];
	const pushBits = (val, len) => {
		for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
	};
	pushBits(0b0100, 4); /* Byte mode */
	pushBits(bytes.length, ver < 10 ? 8 : 16);
	for (let i = 0; i < bytes.length; i++) pushBits(bytes[i], 8);
	pushBits(0, Math.min(4, cap * 8 - bits.length));
	while (bits.length % 8 !== 0) bits.push(0);

	const data = [];
	for (let i = 0; i < bits.length; i += 8) {
		let b = 0;
		for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
		data.push(b);
	}
	for (let pad = 0; data.length < cap; pad++) data.push(pad % 2 === 0 ? 0xec : 0x11);

	const [ ecLen, numBlocks ] = EC_L[ver];
	const rawCodewords = Math.floor(numRawDataModules(ver) / 8);
	const numShortBlocks = numBlocks - (rawCodewords % numBlocks);
	const shortBlockLen = Math.floor(rawCodewords / numBlocks);

	const blocks = [];
	const ecBlocks = [];
	let k = 0;
	for (let i = 0; i < numBlocks; i++) {
		const datLen = shortBlockLen - ecLen + (i < numShortBlocks ? 0 : 1);
		const block = data.slice(k, k + datLen);
		k += datLen;
		blocks.push(block);
		ecBlocks.push(rsRemainder(block, ecLen));
	}

	const codewords = [];
	const maxDatLen = shortBlockLen - ecLen + (numShortBlocks < numBlocks ? 1 : 0);
	for (let i = 0; i < maxDatLen; i++) {
		for (let j = 0; j < numBlocks; j++) {
			if (i < blocks[j].length) codewords.push(blocks[j][i]);
		}
	}
	for (let i = 0; i < ecLen; i++) {
		for (let j = 0; j < numBlocks; j++) codewords.push(ecBlocks[j][i]);
	}
	return { ver, codewords };
}

function buildMatrix(ver, codewords) {
	const size = ver * 4 + 17;
	const mod = Array.from({ length: size }, () => new Uint8Array(size));
	const fn = Array.from({ length: size }, () => new Uint8Array(size));

	const setFn = (x, y, dark) => {
		mod[y][x] = dark ? 1 : 0;
		fn[y][x] = 1;
	};

	const drawFinder = (cx, cy) => {
		for (let dy = -4; dy <= 4; dy++) {
			for (let dx = -4; dx <= 4; dx++) {
				const x = cx + dx, y = cy + dy;
				if (x < 0 || x >= size || y < 0 || y >= size) continue;
				const dist = Math.max(Math.abs(dx), Math.abs(dy));
				setFn(x, y, dist !== 2 && dist !== 4);
			}
		}
	};

	const drawAlign = (cx, cy) => {
		for (let dy = -2; dy <= 2; dy++) {
			for (let dx = -2; dx <= 2; dx++) {
				setFn(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
			}
		}
	};

	for (let i = 0; i < size; i++) {
		setFn(6, i, i % 2 === 0);
		setFn(i, 6, i % 2 === 0);
	}
	drawFinder(3, 3);
	drawFinder(size - 4, 3);
	drawFinder(3, size - 4);

	const pos = alignPositions(ver);
	for (let i = 0; i < pos.length; i++) {
		for (let j = 0; j < pos.length; j++) {
			if ((i === 0 && j === 0) || (i === 0 && j === pos.length - 1) || (i === pos.length - 1 && j === 0)) continue;
			drawAlign(pos[i], pos[j]);
		}
	}

	const drawFormat = (mask) => {
		/* ECC Level L format indicator = 01 */
		const data = (0b01 << 3) | mask;
		let rem = data;
		for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
		const bits = ((data << 10) | rem) ^ 0x5412;
		for (let i = 0; i <= 5; i++) setFn(8, i, ((bits >>> i) & 1) !== 0);
		setFn(8, 7, ((bits >>> 6) & 1) !== 0);
		setFn(8, 8, ((bits >>> 7) & 1) !== 0);
		setFn(7, 8, ((bits >>> 8) & 1) !== 0);
		for (let i = 9; i < 15; i++) setFn(14 - i, 8, ((bits >>> i) & 1) !== 0);
		for (let i = 0; i < 8; i++) setFn(size - 1 - i, 8, ((bits >>> i) & 1) !== 0);
		for (let i = 8; i < 15; i++) setFn(8, size - 15 + i, ((bits >>> i) & 1) !== 0);
		setFn(8, size - 8, true);
	};

	const drawVersion = () => {
		if (ver < 7) return;
		let rem = ver;
		for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
		const bits = (ver << 12) | rem;
		for (let i = 0; i < 18; i++) {
			const dark = ((bits >>> i) & 1) !== 0;
			const a = size - 11 + (i % 3);
			const b = Math.floor(i / 3);
			setFn(a, b, dark);
			setFn(b, a, dark);
		}
	};

	drawFormat(0);
	drawVersion();

	/* Place codewords in upward/downward 2-column zigzag */
	let bitIdx = 0;
	const totalBits = codewords.length * 8;
	for (let right = size - 1; right >= 1; right -= 2) {
		if (right === 6) right = 5;
		const upward = ((right + 1) & 2) === 0;
		for (let vert = 0; vert < size; vert++) {
			const y = upward ? size - 1 - vert : vert;
			for (let j = 0; j < 2; j++) {
				const x = right - j;
				if (!fn[y][x]) {
					let dark = 0;
					if (bitIdx < totalBits) {
						dark = (codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1;
						bitIdx++;
					}
					mod[y][x] = dark;
				}
			}
		}
	}

	const maskFn = (m, x, y) => {
		switch (m) {
		case 0: return (x + y) % 2 === 0;
		case 1: return y % 2 === 0;
		case 2: return x % 3 === 0;
		case 3: return (x + y) % 3 === 0;
		case 4: return (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0;
		case 5: return ((x * y) % 2) + ((x * y) % 3) === 0;
		case 6: return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
		case 7: return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
		default: return false;
		}
	};

	const applyMask = (m) => {
		for (let y = 0; y < size; y++) {
			for (let x = 0; x < size; x++) {
				if (!fn[y][x] && maskFn(m, x, y)) mod[y][x] ^= 1;
			}
		}
	};

	const penalty = () => {
		let score = 0;
		for (let y = 0; y < size; y++) {
			let runColor = mod[y][0], runLen = 1;
			for (let x = 1; x < size; x++) {
				if (mod[y][x] === runColor) {
					runLen++;
					if (runLen === 5) score += 3;
					else if (runLen > 5) score += 1;
				} else {
					runColor = mod[y][x];
					runLen = 1;
				}
			}
		}
		for (let x = 0; x < size; x++) {
			let runColor = mod[0][x], runLen = 1;
			for (let y = 1; y < size; y++) {
				if (mod[y][x] === runColor) {
					runLen++;
					if (runLen === 5) score += 3;
					else if (runLen > 5) score += 1;
				} else {
					runColor = mod[y][x];
					runLen = 1;
				}
			}
		}
		for (let y = 0; y < size - 1; y++) {
			for (let x = 0; x < size - 1; x++) {
				const c = mod[y][x];
				if (c === mod[y][x + 1] && c === mod[y + 1][x] && c === mod[y + 1][x + 1]) score += 3;
			}
		}
		let dark = 0;
		for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) dark += mod[y][x];
		const total = size * size;
		const k = Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1;
		score += Math.max(0, k) * 10;
		return score;
	};

	let bestMask = 0, bestScore = Infinity;
	for (let m = 0; m < 8; m++) {
		applyMask(m);
		drawFormat(m);
		const s = penalty();
		if (s < bestScore) { bestScore = s; bestMask = m; }
		applyMask(m);
	}
	applyMask(bestMask);
	drawFormat(bestMask);
	return mod;
}

function encodeQr(text) {
	const bytes = new TextEncoder().encode(String(text));
	const { ver, codewords } = encodeData(bytes);
	return buildMatrix(ver, codewords);
}

function createSvgElement(text, px) {
	const mod = encodeQr(text);
	const n = mod.length;
	const quiet = 4;
	const vb = n + quiet * 2;
	const ns = 'http://www.w3.org/2000/svg';
	const svg = document.createElementNS(ns, 'svg');
	svg.setAttribute('viewBox', '0 0 ' + vb + ' ' + vb);
	svg.setAttribute('width', String(px || 260));
	svg.setAttribute('height', String(px || 260));
	svg.setAttribute('shape-rendering', 'crispEdges');
	svg.setAttribute('role', 'img');
	svg.setAttribute('aria-label', 'QR-код ключа CatTunnel');
	svg.style.background = '#ffffff';
	svg.style.borderRadius = '8px';
	svg.style.border = '1px solid #d0d7de';
	svg.style.maxWidth = '100%';
	svg.style.height = 'auto';

	const bg = document.createElementNS(ns, 'rect');
	bg.setAttribute('width', String(vb));
	bg.setAttribute('height', String(vb));
	bg.setAttribute('fill', '#ffffff');
	svg.appendChild(bg);

	let d = '';
	for (let y = 0; y < n; y++) {
		for (let x = 0; x < n; x++) {
			if (mod[y][x]) d += 'M' + (x + quiet) + ',' + (y + quiet) + 'h1v1h-1z';
		}
	}
	const path = document.createElementNS(ns, 'path');
	path.setAttribute('d', d);
	path.setAttribute('fill', '#000000');
	svg.appendChild(path);
	return svg;
}

return baseclass.extend({
	encode: encodeQr,
	svg: createSvgElement
});
