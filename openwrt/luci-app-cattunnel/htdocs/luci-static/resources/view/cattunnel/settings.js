'use strict';
'require view';
'require ui';
'require cattunnel.common as ct';

function select(value, options) {
	return E('select', { 'class': 'cbi-input-select' }, options.map(([ v, label ]) =>
		E('option', { 'value': v, 'selected': String(value) === v ? '' : null }, label)));
}

function text(value, placeholder, type) {
	return E('input', { 'type': type || 'text', 'class': 'cbi-input-text', 'value': value || '', 'placeholder': placeholder || '' });
}

function field(label, input, hint) {
	return E('div', { 'class': 'cbi-value' }, [
		E('label', { 'class': 'cbi-value-title' }, label),
		E('div', { 'class': 'cbi-value-field' }, [ input, hint ? E('div', { 'class': 'cbi-value-description' }, hint) : '' ])
	]);
}

function saveAll(pairs, extra) {
	return ct.run([ 'set' ].concat(...pairs)).then((r) => {
		if (r.code !== 0) {
			ui.addNotification(null, E('pre', ((r.stdout || '') + (r.stderr || '')).trim()), 'danger');
			return false;
		}
		return true;
	}).then((ok) => {
		if (!ok) return;
		return (extra ? extra() : Promise.resolve()).then(() => ct.service('restart')).then(() =>
			ui.addNotification(null, E('p', 'Сохранено, туннель перезапущен.'), 'info'));
	});
}

return view.extend({
	load() { return Promise.all([ ct.json('status'), ct.json('leases'), ct.run([ 'web', 'status' ]), ct.json('direct') ]); },

	render([ s, leases, web, direct ]) {
		s = s || {};
		leases = leases || [];

		const directBox = E('textarea', { 'class': 'cbi-input-textarea', 'rows': 6, 'style': 'width:100%;font-family:monospace',
			'placeholder': 'example.com\n*.example.org\n1.2.3.4\n10.0.0.0/8' }, (direct || []).join('\n'));

		/* Подписка */
		const url = text('', 'Одноразовая ссылка из бота или постоянная ссылка подписки');
		url.style.width = '100%';
		const key = text('', 'AGE-SECRET-KEY-1…', 'password');
		key.setAttribute('autocomplete', 'off');
		key.style.width = '100%';

		/* Режим */
		const mode = select(s.mode || 'socks', [ [ 'socks', 'SOCKS5 - для mihomo / nikki' ], [ 'tun', 'tun - весь LAN через туннель' ] ]);
		const socks = text(s.socks || '127.0.0.1:1080');
		const failover = select(s.failover === false ? 'off' : 'on', [
			[ 'on', 'сама - следующий сервер, если этот не отвечает 2 минуты (P2P-дом пропускается)' ], [ 'off', 'выключена - только выбранный сервер' ] ]);

		/* Защита и сеть */
		const killswitch = select(s.killswitch === false ? 'off' : 'on', [
			[ 'on', 'включён - туннель упал, трафик не уходит напрямую' ], [ 'off', 'выключен - при падении туннеля трафик идёт мимо него' ] ]);
		const pqTls = select(s.pq_tls === false ? 'off' : 'on', [
			[ 'on', 'включён - постквантовый обмен ключами (ML-KEM, по умолчанию)' ], [ 'off', 'выключен - только классический X25519' ] ]);
		const ru = select(s.ru_direct === false ? 'off' : 'on', [
			[ 'on', 'напрямую - .ru, .su, .рф и др. мимо туннеля' ], [ 'off', 'тоже через туннель' ] ]);
		const dns = select(s.dns || 'router', [
			[ 'router', 'DNS роутера (как настроен в Сеть → DHCP и DNS)' ], [ 'tunnel', 'через туннель - семейный DNS из подписки (фильтр рекламы)' ] ]);
		const mtu = text(s.mtu || '1350', '1350');

		/* Только эти устройства (tun) */
		const devices = text(s.devices || '', 'пусто - весь дом через туннель');
		devices.style.width = '100%';
		const devList = () => devices.value.trim().split(/\s+/).filter((x) => x);
		const devBoxes = leases.map((l) => {
			const hit = (x) => { x = x.toLowerCase(); if (x.includes(':')) return x === l.mac; if (!l.name) return false;
				const n = l.name.toLowerCase(); return x.endsWith('*') ? n.startsWith(x.slice(0, -1)) : n === x; };
			const on = () => devList().some(hit);
			const cb = E('input', { 'type': 'checkbox', 'checked': on() ? '' : null, 'change': (ev) => {
				let v = devList().filter((x) => !hit(x));
				if (ev.target.checked) v.push(l.name ? l.name : l.mac);
				devices.value = v.join(' ');
			} });
			return E('label', { 'style': 'display:block' }, [ cb, ' ', l.name || '(без имени)', ' - ', l.ip, ' ', E('small', {}, l.mac) ]);
		});

		/* Для экспертов (все настройки 1.6, поверх подписки/ключа) */
		const inherit = [ [ '', 'как в подписке / ключе' ] ];
		const tls = select(s.ovr_tls || '', inherit.concat([
			[ 'chrome', 'Chrome (157)' ], [ 'chrome_canary', 'Chrome Canary' ],
			[ 'firefox', 'Firefox' ], [ 'safari', 'Safari' ], [ 'okhttp', 'OkHttp' ], [ 'boringssl', 'BoringSSL' ]
		]));
		const dpi = select(s.ovr_dpi || '', inherit.concat([
			[ 'off', 'выключен' ], [ '1', '1: OOB + TTL 1' ], [ '2', '2: TTL 1' ], [ '3', '3: разрыв в имени' ],
			[ 'auto', 'авто 1→2→3' ], [ 'custom', 'своя строка' ]
		]));
		const desync = text(s.ovr_desync || '', '-o1+s -d3+s');
		const desyncRow = field('Своя строка анти-DPI', desync);
		const syncDpi = () => { desyncRow.style.display = dpi.value === 'custom' ? '' : 'none'; };
		dpi.addEventListener('change', syncDpi);
		syncDpi();

		const padMode = select(s.ovr_pad_mode || '', inherit.concat([ [ 'off', 'выключена' ], [ 'tls', 'TLS (рекомендуется)' ], [ 'h2', 'HTTP/2' ] ]));
		const padScheme = text(s.ovr_pad_scheme || '', 'например, s1=80-240');
		const xhttpTlsPad = select(s.ovr_xhttp_tls_pad || '', inherit.concat([ [ 'on', 'включён' ], [ 'off', 'выключен' ] ]));
		const pad = select(s.ovr_padding || '', inherit.concat([ [ '0', 'выключена' ], [ '8', '8 первых кадров' ], [ '16', '16 кадров' ], [ '32', '32 кадра' ], [ '64', '64 кадра' ] ]));
		const uploadFrame = select(s.ovr_upload_frame || '', inherit.concat([ [ 'browser', 'browser (4 КБ)' ], [ 'nginx', 'nginx (8 КБ)' ], [ 'max', 'max (16 КБ)' ] ]));
		const keepalive = text(s.ovr_keepalive || '', '0..3600 с');
		const keepaliveSig = select(s.ovr_keepalive_sig || '', inherit.concat([ [ 'check', 'check' ], [ 'ping', 'ping' ] ]));
		const lifetime = text(s.ovr_lifetime || '', '0..86400 с');
		const quic = select(s.ovr_quic || '', inherit.concat([ [ 'on', 'выключен' ], [ 'off', 'разрешён' ] ]));
		const p2pMask = select(s.ovr_p2p_mask || '', inherit.concat([ [ 'on', 'включена' ], [ 'off', 'выключена' ] ]));
		const loglevel = select(s.loglevel || 'info', [ [ 'error', 'только ошибки' ], [ 'warn', 'предупреждения' ], [ 'info', 'обычный' ], [ 'debug', 'подробный (для отладки)' ] ]);

		const expert = E('div', { 'style': 'display:none' }, [
			E('div', { 'class': 'cbi-section-descr' },
				'Значения для всех серверов сразу, поверх подписки и ключей. Свои у отдельного сервера — на странице «Серверы» → «Настройки» (они важнее этих). ' +
				'Менять без нужды не стоит: смена отпечатка во время блокировки может продлить «заморозку» адреса.'),
			field('Отпечаток TLS', tls),
			field('Анти-DPI', dpi),
			desyncRow,
			field('Маскировка (1.6 pad_mode)', padMode),
			field('Схема паддинга (pad_scheme)', padScheme),
			field('TLS-паддинг для NineLives', xhttpTlsPad),
			field('Маскировка H2 (устаревшая)', pad),
			field('Размер кадров отправки', uploadFrame),
			field('Keepalive (секунды)', keepalive),
			field('Сигнал keepalive', keepaliveSig),
			field('Срок жизни сессии (с)', lifetime),
			field('QUIC (UDP 443)', quic),
			field('Маска QUIC для P2P-домов', p2pMask),
			field('Журнал движка', loglevel)
		]);
		const expertToggle = E('button', { 'class': 'btn', 'click': (ev) => {
			ev.preventDefault();
			const open = expert.style.display === 'none';
			expert.style.display = open ? '' : 'none';
			ev.target.textContent = open ? 'Скрыть' : 'Показать';
		} }, 'Показать');

		const saveBtn = (label, fn) => E('div', { 'class': 'cbi-page-actions', 'style': 'text-align:left' }, [
			E('button', { 'class': 'btn cbi-button-save', 'click': ui.createHandlerFn(this, fn) }, label) ]);

		return E('div', { 'class': 'cbi-map' }, [
			E('h2', {}, 'Настройки'),

			E('div', { 'class': 'cbi-section' }, [
				E('h3', {}, 'Подписка'),
				E('div', { 'class': 'cbi-section-descr' }, s.subscription
					? 'Подписка уже добавлена' + (s.key ? ' (с ключом)' : '') + '. Чтобы заменить — вставьте одноразовую ссылку из бота или постоянную ссылку подписки.'
					: 'Вставьте одноразовую ссылку из бота. Ключ устройства создаётся автоматически; постоянная ссылка с прежним age-ключом тоже работает.'),
				field('Ссылка подписки', url),
				field('Ключ age', key, 'Хранится только на роутере (/etc/cattunnel, права 600).'),
				saveBtn('Добавить подписку', () => {
					if (!url.value.trim())
						return ui.addNotification(null, E('p', 'Вставьте ссылку'), 'warning');
					return ct.act([ 'import', url.value.trim(), key.value.trim() ])
						.then((r) => { if (r.code === 0) { key.value = ''; return ct.service('restart'); } });
				})
			]),

			E('div', { 'class': 'cbi-section' }, [
				E('h3', {}, 'Режим'),
				field('Как пускать трафик', mode,
					'SOCKS5 — туннель как прокси для mihomo (схема с nikki). ' +
					'tun — весь домашний трафик идёт в туннель, локальные сети — мимо.'),
				field('Адрес SOCKS5', socks, 'Только для SOCKS5. Оставьте 127.0.0.1 — снаружи роутера он не нужен.'),
				field('Смена серверов', failover,
					'Порядок — как в подписке; на запасном раз в 30 минут пробую вернуться на выбранный. P2P-дома автосменой не выбираются.'),
				saveBtn('Сохранить и перезапустить', () => saveAll(
					[ [ 'SOCKS', socks.value.trim() || '127.0.0.1:1080' ], [ 'MODE', mode.value ], [ 'FAILOVER', failover.value ] ],
					() => ct.run([ 'firewall', mode.value === 'tun' ? 'on' : 'off' ])))
			]),

			E('div', { 'class': 'cbi-section' }, [
				E('h3', {}, 'Защита и сеть'),
				field('Kill switch', killswitch, 'Выключать только если понимаете зачем: без него при сбое туннеля сайты откроются напрямую, через провайдера.'),
				field('Постквантовый TLS', pqTls, 'Включает гибридный обмен ключами (ML-KEM) в рукопожатии TLS, как в приложении 1.6.'),
				field('Российские сайты', ru, 'Только для режима tun (в SOCKS5 это решает mihomo). По доменам и по российским сетям (geoip:ru).'),
				field('DNS', dns, 'Только для режима tun. «Через туннель» — запросы домашних устройств идут на семейный DNS из подписки; российские зоны — на DNS провайдера.'),
				field('Только эти устройства', E('div', {}, [ devices ].concat(devBoxes.length ? [ E('div', { 'style': 'margin-top:.5em' }, devBoxes) ] : [])),
					'Только для tun. Через туннель пойдут только отмеченные устройства; остальной дом — напрямую. Пусто — весь дом.' +
					(s.devices ? ' Сейчас в туннеле: ' + (s.devices_active || 0) + '.' : '')),
				field('MTU туннеля', mtu, 'Только для tun. 1350 подходит почти всем; при PPPoE или мобильном интернете попробуйте 1280.'),
				saveBtn('Сохранить и перезапустить', () => saveAll(
					[ [ 'KILLSWITCH', killswitch.value ], [ 'PQ_TLS', pqTls.value ], [ 'RU_DIRECT', ru.value ], [ 'DNS', dns.value ], [ 'DEVICES', devList().join(' ') ], [ 'MTU', mtu.value.trim() || '1350' ] ],
					() => ct.run([ 'dns', dns.value === 'tunnel' && mode.value === 'tun' && !devList().length ? 'on' : 'off' ])))
			]),

			E('div', { 'class': 'cbi-section' }, [
				E('h3', {}, 'Сайты и IP напрямую'),
				E('div', { 'class': 'cbi-section-descr' }, 'Свой список мимо туннеля, как в приложении: по строке домен (example.com, *.example.com), IP-адрес или сеть (10.0.0.0/8, 2001:db8::/32). Только для режима tun.'),
				directBox,
				saveBtn('Сохранить и перезапустить', () => ct.run([ 'direct', 'set', directBox.value.trim() ]).then((r) => {
					if (r.code !== 0)
						return ui.addNotification(null, E('pre', ((r.stdout || '') + (r.stderr || '')).trim()), 'danger');
					return ct.service('restart').then(() => ui.addNotification(null, E('p', (r.stdout || '').split('-')[0].trim() + ', туннель перезапущен.'), 'info'));
				}))
			]),

			E('div', { 'class': 'cbi-section' }, [
				E('h3', {}, [ 'Для экспертов ', expertToggle ]),
				expert,
				saveBtn('Сохранить и перезапустить', () => saveAll([
					[ 'LOGLEVEL', loglevel.value ],
					[ 'OVR_TLS', tls.value ],
					[ 'OVR_DPI', dpi.value ],
					[ 'OVR_DESYNC', dpi.value === 'custom' ? desync.value.trim() : '' ],
					[ 'OVR_PAD_MODE', padMode.value ],
					[ 'OVR_PAD_SCHEME', padScheme.value.trim() ],
					[ 'OVR_XHTTP_TLS_PAD', xhttpTlsPad.value ],
					[ 'OVR_PADDING', pad.value.trim() ],
					[ 'OVR_UPLOAD_FRAME', uploadFrame.value ],
					[ 'OVR_KEEPALIVE', keepalive.value.trim() ],
					[ 'OVR_KEEPALIVE_SIG', keepaliveSig.value ],
					[ 'OVR_LIFETIME', lifetime.value.trim() ],
					[ 'OVR_QUIC', quic.value ],
					[ 'OVR_P2P_MASK', p2pMask.value ]
				]))
			]),

			this.webSection(s, web),
			this.backupSection()
		]);
	},

	backupSection() {
		const makeBackup = () => ct.act([ 'backup' ]);
		const waitMs = window.CT_STANDALONE ? 15000 : 1500;
		const restore = () => {
			if (!window.confirm('Восстановить последнюю резервную копию? Текущие настройки будут сначала сохранены.'))
				return Promise.resolve();
			return ct.act([ 'restore', 'latest' ], window.CT_STANDALONE ? 'Восстановление запущено' : 'Восстановление выполнено').then(() => setTimeout(() => location.reload(), waitMs));
		};
		const reset = () => {
			if (!window.confirm('Полный заводской сброс? Подписка, ключи, настройки и дом будут удалены. Перед сбросом автоматически создаётся резервная копия.'))
				return Promise.resolve();
			return ct.act([ 'reset' ], window.CT_STANDALONE ? 'Заводской сброс запущен' : 'Заводской сброс выполнен').then(() => setTimeout(() => location.reload(), waitMs));
		};
		return E('div', { 'class': 'cbi-section' }, [
			E('h3', {}, 'Резервная копия и сброс'),
			E('div', { 'class': 'cbi-section-descr' }, 'Копия включает настройки, подписку, ключи, пароль страницы и настройки дома. Пишется на флешку, а если её нет или она не перезаписывается, во внутреннюю память роутера. Заводской сброс всегда создаёт копию первым.'),
			E('div', { 'class': 'cbi-page-actions', 'style': 'text-align:left' }, [
				E('button', { 'class': 'btn cbi-button-action', 'click': ui.createHandlerFn(this, makeBackup) }, 'Создать резервную копию'), ' ',
				E('button', { 'class': 'btn cbi-button-action', 'click': ui.createHandlerFn(this, restore) }, 'Восстановить последнюю'), ' ',
				E('button', { 'class': 'btn cbi-button-negative', 'click': ui.createHandlerFn(this, reset) }, 'Заводской сброс') ])
		]);
	},

	webSection(s, web) {
		const out = ((web && (web.stdout || web.stderr)) || '').trim();
		const on = /работает/.test(out);
		const pw = E('input', { 'type': 'password', 'class': 'cbi-input-text', 'placeholder': 'от 8 символов, без пробелов и «:»', 'autocomplete': 'new-password' });
		const act = (args, ok) => ct.act(args, ok).then(() => location.reload());
		const setPw = () => {
			const v = pw.value;
			if (v.length < 8) { ui.addNotification(null, E('p', 'Пароль - от 8 символов'), 'danger'); return Promise.resolve(); }
			return ct.act([ 'web', 'password', v ]).then((r) => (r.code === 0 && !on) ? act([ 'web', 'on' ]) : location.reload());
		};
		if (window.CT_STANDALONE)
			return E('div', { 'class': 'cbi-section' }, [
				E('h3', {}, 'Пароль этой страницы'),
				E('div', { 'class': 'cbi-section-descr' }, 'Пользователь admin. В роутере хранится только хэш пароля. После смены браузер спросит новый.'),
				field('Новый пароль', pw),
				E('div', { 'class': 'cbi-page-actions', 'style': 'text-align:left' }, [
					E('button', { 'class': 'btn cbi-button-action', 'click': ui.createHandlerFn(this, setPw) }, 'Сменить пароль') ])
			]);
		return E('div', { 'class': 'cbi-section' }, [
			E('h3', {}, 'Отдельная страница CatTunnel'),
			E('div', { 'class': 'cbi-section-descr' }, 'Эти же страницы по отдельному адресу на роутере, без остального интерфейса — удобно дать доступ только к CatTunnel. Открывается только из домашней сети, вход по паролю (пользователь admin).'),
			field('Сейчас', E('span', {}, on ? 'включена' : 'выключена')),
			on && (out.match(/https?:\/\/\S+/) || [])[0] ? field('Адрес', E('a', { 'href': out.match(/https?:\/\/\S+/)[0], 'target': '_blank', 'rel': 'noopener' },
				out.match(/https?:\/\/\S+/)[0])) : '',
			field(on ? 'Новый пароль' : 'Пароль', pw),
			E('div', { 'class': 'cbi-page-actions', 'style': 'text-align:left' }, on ? [
				E('button', { 'class': 'btn cbi-button-action', 'click': ui.createHandlerFn(this, setPw) }, 'Сменить пароль'), ' ',
				E('button', { 'class': 'btn cbi-button-negative', 'click': ui.createHandlerFn(this, () => act([ 'web', 'off' ], 'Страница выключена')) }, 'Выключить страницу')
			] : [
				E('button', { 'class': 'btn cbi-button-positive', 'click': ui.createHandlerFn(this, setPw) }, 'Включить страницу')
			])
		]);
	},

	handleSave: null, handleSaveApply: null, handleReset: null
});
