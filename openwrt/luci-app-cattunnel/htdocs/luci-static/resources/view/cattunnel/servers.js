'use strict';
'require view';
'require ui';
'require dom';
'require cattunnel.common as ct';

const TLS = {
	chrome: 'Chrome (157)',
	chrome_canary: 'Chrome Canary',
	firefox: 'Firefox',
	safari: 'Safari',
	okhttp: 'OkHttp',
	boringssl: 'BoringSSL'
};
const DPI = {
	off: 'выключен',
	'1': '1: OOB-байт + TTL 1',
	'2': '2: начало с TTL 1',
	'3': '3: разрыв в имени сервера',
	auto: 'авто 1 → 2 → 3',
	custom: 'своя строка'
};
const PAD_MODE = {
	off: 'выключена',
	tls: 'TLS (рекомендуется)',
	h2: 'HTTP/2'
};
const UPLOAD_FRAME = {
	browser: 'browser (4 КБ)',
	nginx: 'nginx (8 КБ)',
	max: 'max (16 КБ)'
};

function subSummary(sub) {
	sub = sub || {};
	const parts = [ TLS[sub.tls] || sub.tls || 'Chrome (157)' ];
	if (sub.p2p) parts.push('P2P (экспериментальный)');
	else if (sub.cattail) parts.push('CatTail');
	else if (sub.xhttp) parts.push('NineLives (XHTTP)');
	else if (sub.proto === 'http3') parts.push('HTTP/3');
	else parts.push('HTTP/2');
	if (!sub.p2p) {
		parts.push('анти-DPI ' + (sub.dpi === 'custom' ? '«' + sub.desync + '»' : (DPI[sub.dpi] || sub.dpi || 'выключен')));
	}
	if (sub.pad_mode && sub.pad_mode !== 'off') parts.push('паддинг ' + (PAD_MODE[sub.pad_mode] || sub.pad_mode));
	else if (sub.padding && sub.padding !== '0') parts.push('маскировка ' + sub.padding + ' кадров');
	if (sub.quic === 'on') parts.push('QUIC выключен');
	return parts.join(', ');
}

const KEYS = [ 'tls', 'dpi', 'padding', 'quic', 'pad_mode', 'pad_scheme', 'xhttp_tls_pad', 'upload_frame', 'keepalive', 'keepalive_sig', 'lifetime', 'p2p_mask' ];

function source(o, g) {
	if (KEYS.some((k) => o[k] && o[k] !== 'sub')) return 'own';
	return KEYS.some((k) => !o[k] && g['ovr_' + k]) ? 'all' : 'sub';
}

function select(value, options) {
	return E('select', { 'class': 'cbi-input-select' }, options.map(([ v, label ]) =>
		E('option', { 'value': v, 'selected': String(value) === v ? '' : null }, label)));
}

function field(label, input, hint) {
	return E('div', { 'class': 'cbi-value' }, [
		E('label', { 'class': 'cbi-value-title' }, label),
		E('div', { 'class': 'cbi-value-field' }, [ input, hint ? E('div', { 'class': 'cbi-value-description' }, hint) : '' ])
	]);
}

return view.extend({
	load() { return Promise.all([ ct.json('servers'), ct.json('status') ]); },

	refresh() {
		return this.load().then((d) => {
			dom.content(this.box, this.table(d));
			dom.content(this.chainBox, this.renderChain(d));
		});
	},

	openSettings(s) {
		const inh = (sub) => [ [ '', 'как для всех серверов' ], [ 'sub', 'как в подписке / ключе (' + sub + ')' ] ];
		const o = s.ovr || {}, su = s.sub || {};
		const tls = select(o.tls || '', inh(TLS[su.tls] || su.tls || 'Chrome').concat(Object.entries(TLS)));
		const dpi = select(o.dpi || '', inh(su.dpi === 'custom' ? '«' + su.desync + '»' : (DPI[su.dpi] || su.dpi || 'выключен')).concat(Object.entries(DPI)));
		const desync = E('input', { 'type': 'text', 'class': 'cbi-input-text', 'value': o.desync || '', 'placeholder': '-o1+s -d3+s' });
		const desyncRow = field('Своя строка анти-DPI', desync, 'Части -s/-o/-d через пробел, как в ByeDPI.');
		const padMode = select(o.pad_mode || '', inh(PAD_MODE[su.pad_mode] || su.pad_mode || 'выключена').concat(Object.entries(PAD_MODE)));
		const padScheme = E('input', { 'type': 'text', 'class': 'cbi-input-text', 'value': o.pad_scheme || '', 'placeholder': su.pad_scheme || 'например, s1=80-240' });
		const xhttpTlsPad = select(o.xhttp_tls_pad || '', inh(su.xhttp_tls_pad === 'on' ? 'включён' : 'выключен').concat([ [ 'on', 'включён' ], [ 'off', 'выключен' ] ]));
		const pad = select(o.padding || '', inh(su.padding && su.padding !== '0' ? su.padding + ' кадров' : 'выключена').concat([ [ '0', 'выключена' ], [ '8', '8 первых кадров' ], [ '16', '16 кадров' ], [ '32', '32 кадра' ], [ '64', '64 кадра' ] ]));
		const uploadFrame = select(o.upload_frame || '', inh(UPLOAD_FRAME[su.upload_frame] || su.upload_frame || 'по умолчанию (16 КБ)').concat(Object.entries(UPLOAD_FRAME)));
		const keepalive = E('input', { 'type': 'text', 'class': 'cbi-input-text', 'value': o.keepalive || '', 'placeholder': su.keepalive || '0..3600 с (пусто = наследовать)' });
		const keepaliveSig = select(o.keepalive_sig || '', inh(su.keepalive_sig || 'check').concat([ [ 'check', 'check' ], [ 'ping', 'ping' ] ]));
		const lifetime = E('input', { 'type': 'text', 'class': 'cbi-input-text', 'value': o.lifetime || '', 'placeholder': su.lifetime || '0..86400 с (пусто = наследовать)' });
		const quic = select(o.quic || '', inh(su.quic === 'on' ? 'выключен' : 'разрешён').concat([ [ 'on', 'выключен (UDP 443 не пропускается)' ], [ 'off', 'разрешён' ] ]));
		const p2pMask = select(o.p2p_mask || '', inh(su.p2p_mask === 'off' ? 'выключена' : 'включена').concat([ [ 'on', 'включена (рекомендуется)' ], [ 'off', 'выключена' ] ]));

		const sync = () => { desyncRow.style.display = dpi.value === 'custom' ? '' : 'none'; };
		dpi.addEventListener('change', sync);
		sync();

		const save = () => {
			const v = o.var + '_';
			return ct.run([ 'set',
				v + 'TLS', tls.value,
				v + 'DPI', dpi.value,
				v + 'DESYNC', dpi.value === 'custom' ? desync.value.trim() : '',
				v + 'PAD_MODE', padMode.value,
				v + 'PAD_SCHEME', padScheme.value.trim(),
				v + 'XHTTP_TLS_PAD', xhttpTlsPad.value,
				v + 'PADDING', pad.value.trim(),
				v + 'UPLOAD_FRAME', uploadFrame.value,
				v + 'KEEPALIVE', keepalive.value.trim(),
				v + 'KEEPALIVE_SIG', keepaliveSig.value,
				v + 'LIFETIME', lifetime.value.trim(),
				v + 'QUIC', quic.value,
				v + 'P2P_MASK', p2pMask.value
			]).then((r) => {
				if (r.code !== 0)
					return ui.addNotification(null, E('pre', ((r.stdout || '') + (r.stderr || '')).trim()), 'danger');
				ui.hideModal();
				return (s.selected ? ct.service('restart') : Promise.resolve()).then(() => {
					ui.addNotification(null, E('p', 'Сохранено для ' + s.name + (s.selected ? ', туннель перезапущен.' : '.')), 'info');
					return this.refresh();
				});
			});
		};

		const fields = [
			field('Отпечаток TLS', tls),
			field('Анти-DPI', dpi, 'Если сервер работает и так — оставьте «как в подписке».'),
			desyncRow,
			field('Маскировка (1.6 pad_mode)', padMode, 'Единая схема маскировки размеров (TLS / HTTP/2).'),
			field('Схема паддинга (pad_scheme)', padScheme, 'Пусто — встроенная схема из ключа или движка.'),
			field('TLS-паддинг для NineLives', xhttpTlsPad),
			field('Маскировка H2 (устаревшая)', pad),
			field('Размер кадров отправки', uploadFrame, 'Ограничение размера DATA-кадров от клиента (connect / xhttp).'),
			field('Keepalive (секунды)', keepalive, '0 — выключен; иначе интервал проверки простоя (до 3600 с).'),
			field('Сигнал keepalive', keepaliveSig),
			field('Срок жизни сессии (с)', lifetime, '0 — без ограничения; иначе ротация сессии (до 86400 с).'),
			field('QUIC (UDP 443)', quic)
		];
		if (s.p2p) {
			fields.push(field('Маска QUIC для P2P', p2pMask, 'Для домашнего P2P-сервера (экспериментальный режим).'));
		}

		ui.showModal('Настройки: ' + s.name, [
			E('p', {}, [ s.address || (s.p2p ? 'P2P (прямой путь)' : '-'), E('br'), E('small', {}, 'В ключе / подписке: ' + subSummary(s.sub)) ]),
			E('div', { 'class': 'cbi-section' }, fields),
			E('div', { 'class': 'right' }, [
				E('button', { 'class': 'btn', 'click': ui.hideModal }, 'Отмена'), ' ',
				E('button', { 'class': 'btn cbi-button-positive', 'click': ui.createHandlerFn(this, save) }, 'Сохранить')
			])
		]);
	},

	table([ list, g ]) {
		g = g || {};
		if (!list || !list.length)
			return E('p', {}, 'Серверов нет — добавьте подписку («Настройки») или вставьте ключ tt:// ниже.');
		return E('table', { 'class': 'table' }, [
			E('tr', { 'class': 'tr table-titles' }, [
				E('th', { 'class': 'th' }, 'Сервер'),
				E('th', { 'class': 'th' }, 'Адрес / транспорт'),
				E('th', { 'class': 'th' }, 'Настройки'),
				E('th', { 'class': 'th' }, '')
			])
		].concat(list.map((s) => {
			const badges = [];
			if (s.p2p) badges.push(E('small', { 'style': 'margin-left:6px;color:#e65100' }, '[P2P · эксперим.]'));
			if (s.manual) badges.push(E('small', { 'style': 'margin-left:6px;color:#6A727E' }, '[ключ]'));
			const actions = [
				E('button', { 'class': 'btn', 'click': ui.createHandlerFn(this, () => this.openSettings(s)) }, 'Настройки'), ' '
			];
			if (s.last_addr) {
				actions.push(E('button', { 'class': 'btn', 'title': 'Сохранённый адрес: ' + s.last_addr, 'click': ui.createHandlerFn(this, () =>
					ct.act([ 'forget-addr', s.key ], 'Сохранённый адрес забыт.').then(() => this.refresh())) }, 'Забыть IP'), ' ');
			}
			if (s.manual) {
				actions.push(E('button', { 'class': 'btn cbi-button-negative', 'click': ui.createHandlerFn(this, () => {
					if (!confirm('Удалить ключ «' + s.name + '»?')) return;
					return ct.act([ 'del-link', s.key ], 'Ключ удалён.').then(() => this.refresh());
				}) }, 'Удалить'), ' ');
			}
			actions.push(s.selected ? E('em', {}, 'выбран') :
				E('button', { 'class': 'btn cbi-button-action', 'click': ui.createHandlerFn(this, () =>
					ct.act([ 'use', s.key ], 'Выбран ' + s.name + ', перезапускаю…')
						.then(() => ct.service('restart'))
						.then(() => this.refresh()))
				}, 'Выбрать'));

			return E('tr', { 'class': 'tr' }, [
				E('td', { 'class': 'td' }, [ s.selected ? E('strong', {}, '★ ' + s.name) : s.name ].concat(badges)),
				E('td', { 'class': 'td' }, [
					s.address || (s.p2p ? 'P2P (прямой путь)' : '-'),
					s.last_addr ? E('div', {}, E('small', {}, 'последний IP: ' + s.last_addr)) : ''
				]),
				E('td', { 'class': 'td' }, { own: E('em', {}, 'свои'), all: 'как для всех серверов', sub: 'как в ключе' }[source(s.ovr || {}, g)]),
				E('td', { 'class': 'td right' }, actions)
			]);
		})));
	},

	renderChain([ list, g ]) {
		list = list || [];
		g = g || {};
		if (list.length < 2) {
			return E('p', { 'class': 'cbi-section-descr' }, 'Для цепочки из 2 прыжков нужно минимум 2 сервера (из подписки или добавленных ключей).');
		}
		const hop1Opts = list.map((s) => [ s.key, s.name + (s.p2p ? ' [P2P]' : '') ]);
		const hop2List = list.filter((s) => !s.p2p && !(s.sub && s.sub.cattail));
		const hop2Opts = hop2List.map((s) => [ s.key, s.name ]);
		const hop1 = select(g.chain_hop1 || hop1Opts[0][0], hop1Opts);
		const hop2 = select(g.chain_hop2 || (hop2Opts[1] ? hop2Opts[1][0] : (hop2Opts[0] ? hop2Opts[0][0] : '')), hop2Opts);

		return E('div', {}, [
			E('p', { 'class': 'cbi-section-descr' },
				'Трафик идёт через первый сервер (вход), а затем через второй (выход) по локальному SOCKS5 с одноразовым паролем. ' +
				'Вторым сервером нельзя выбрать P2P или CatTail. Сейчас: ' + (g.chain ? ('включена (' + g.chain_hop1 + ' → ' + g.chain_hop2 + ')') : 'выключена') + '.'),
			field('1-й сервер (вход)', hop1),
			field('2-й сервер (выход)', hop2),
			E('div', { 'class': 'cbi-page-actions', 'style': 'text-align:left;margin-top:8px' }, [
				E('button', { 'class': 'btn cbi-button-positive', 'click': ui.createHandlerFn(this, () => {
					if (!hop1.value || !hop2.value || hop1.value === hop2.value)
						return ui.addNotification(null, E('p', 'Выберите два разных сервера.'), 'warning');
					return ct.act([ 'chain', 'set', hop1.value, hop2.value ], 'Цепочка включена, перезапускаю…')
						.then((r) => r.code === 0 ? ct.service('restart') : null)
						.then(() => this.refresh());
				}) }, g.chain ? 'Обновить цепочку' : 'Включить цепочку'),
				' ',
				g.chain ? E('button', { 'class': 'btn cbi-button-negative', 'click': ui.createHandlerFn(this, () =>
					ct.act([ 'chain', 'off' ], 'Цепочка выключена, перезапускаю…')
						.then(() => ct.service('restart'))
						.then(() => this.refresh())) }, 'Выключить цепочку') : ''
			])
		]);
	},

	render(data) {
		this.box = E('div', { 'class': 'cbi-section' }, this.table(data));
		this.chainBox = E('div', {}, this.renderChain(data));

		const linkInput = E('textarea', {
			'class': 'cbi-input-textarea',
			'rows': 3,
			'style': 'width:100%;font-family:monospace;font-size:12px',
			'placeholder': 'tt://?… (обычный ключ, NineLives, CatTail или P2P-дом 0x3250)'
		});
		const nameInput = E('input', { 'type': 'text', 'class': 'cbi-input-text', 'placeholder': 'Необязательно (берётся из ключа)' });

		return E('div', { 'class': 'cbi-map' }, [
			E('h2', {}, 'Серверы'),
			E('div', { 'class': 'cbi-map-descr' },
				'Серверы из подписки обновляются каждые 6 часов. Также можно добавить любой ключ CatTunnel 1.6 (включая NineLives, CatTail и домашний P2P-ключ) или собрать цепочку из двух серверов.'),
			this.box,
			E('div', { 'class': 'cbi-page-actions', 'style': 'text-align:left' }, [
				E('button', { 'class': 'btn cbi-button-action', 'click': ui.createHandlerFn(this, () =>
					ct.act([ 'update' ]).then(() => this.refresh()))
				}, 'Обновить подписку сейчас')
			]),
			E('div', { 'class': 'cbi-section' }, [
				E('h3', {}, 'Добавить ключ вручную (tt://)'),
				E('div', { 'class': 'cbi-section-descr' },
					'Принимаются все форматы ключей CatTunnel 1.6: обычные (HTTP/2, HTTP/3), NineLives (XHTTP), CatTail, XMUX, паддинг и домашние P2P-ключи (экспериментальный режим). Домашние P2P-ключи никогда не выбираются автосменой — только вручную.'),
				field('Ключ tt://', linkInput),
				field('Название (необязательно)', nameInput),
				E('div', { 'class': 'cbi-page-actions', 'style': 'text-align:left' }, [
					E('button', { 'class': 'btn cbi-button-positive', 'click': ui.createHandlerFn(this, () => {
						const uri = linkInput.value.trim();
						if (!uri.startsWith('tt://'))
							return ui.addNotification(null, E('p', 'Вставьте ключ, начинающийся с tt://'), 'warning');
						const args = nameInput.value.trim() ? [ 'add-link', uri, nameInput.value.trim() ] : [ 'add-link', uri ];
						return ct.act(args).then((r) => {
							if (r.code === 0) { linkInput.value = ''; nameInput.value = ''; return this.refresh(); }
						});
					}) }, 'Добавить ключ')
				])
			]),
			E('div', { 'class': 'cbi-section' }, [
				E('h3', {}, 'Цепочка из 2 серверов'),
				this.chainBox
			])
		]);
	},

	handleSave: null, handleSaveApply: null, handleReset: null
});
