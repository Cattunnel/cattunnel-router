'use strict';
'require view';
'require ui';
'require dom';
'require poll';
'require cattunnel.common as ct';
'require cattunnel.qr as qr';

function field(label, input, hint) {
	return E('div', { 'class': 'cbi-value' }, [
		E('label', { 'class': 'cbi-value-title' }, label),
		E('div', { 'class': 'cbi-value-field' }, [ input, hint ? E('div', { 'class': 'cbi-value-description' }, hint) : '' ])
	]);
}

function select(value, options) {
	return E('select', { 'class': 'cbi-input-select' }, options.map(([ v, label ]) =>
		E('option', { 'value': v, 'selected': String(value) === v ? '' : null }, label)));
}

function copyText(text, label) {
	const done = () => ui.addNotification(null, E('p', label || 'Скопировано в буфер обмена.'), 'info');
	if (navigator.clipboard && navigator.clipboard.writeText) {
		return navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done));
	}
	fallbackCopy(text, done);
	return Promise.resolve();
}

function fallbackCopy(text, done) {
	const ta = document.createElement('textarea');
	ta.value = text;
	ta.style.position = 'fixed';
	ta.style.opacity = '0';
	document.body.appendChild(ta);
	ta.select();
	try { document.execCommand('copy'); done(); }
	catch (e) { ui.addNotification(null, E('p', 'Не удалось скопировать автоматически — выделите текст вручную.'), 'warning'); }
	ta.remove();
}

return view.extend({
	load() { return ct.json('home'); },

	renderStatus(h) {
		if (!h)
			return E('p', {}, 'Не удалось получить состояние домашнего узла P2P.');
		if (!h.installed) {
			return E('div', { 'class': 'alert-message warning' }, [
				E('h4', {}, h.installing ? 'Идёт установка модуля cattunnel-home…' : 'Модуль cattunnel-home не установлен'),
				E('p', {}, 'Чтобы не увеличивать основной пакет на роутерах с маленькой флеш-памятью, сервер P2P-дома вынесен в отдельный пакет cattunnel-home (~2,5–3 МБ). Установка не разрывает основной VPN.'),
				E('div', { 'class': 'cbi-page-actions', 'style': 'text-align:left;margin-top:10px' }, [
					E('button', {
						'class': 'btn cbi-button-positive',
						'disabled': h.installing ? 'disabled' : null,
						'click': ui.createHandlerFn(this, () =>
							ct.act([ 'home', 'install' ], 'Установка cattunnel-home запущена. Страница обновится автоматически после завершения.').then(() => this.refresh()))
					}, h.installing ? 'Устанавливается…' : 'Установить cattunnel-home'),
					' ',
					E('button', {
						'class': 'btn',
						'click': ui.createHandlerFn(this, () =>
							ct.run([ 'home', 'install-log', '80' ]).then((r) => ui.showModal('Журнал установки cattunnel-home', [
								E('pre', { 'style': 'white-space:pre-wrap;max-height:60vh;overflow:auto' }, ((r.stdout || '') + (r.stderr || '')).trim() || '(пусто)'),
								E('div', { 'class': 'right' }, [ E('button', { 'class': 'btn', 'click': ui.hideModal }, 'Закрыть') ])
							])))
					}, 'Журнал установки')
				]),
				E('p', { 'style': 'margin-top:8px;opacity:0.85' }, [
					'Или вручную через SSH: ',
					E('code', {}, 'sh install.sh --home'),
					' / ',
					E('code', {}, 'cattunnel home install')
				])
			]);
		}

		const statusEl = h.running
			? E('strong', { 'style': 'color:#2e7d32' }, '● работает (UDP :' + h.port + ')')
			: h.enabled
				? E('strong', { 'style': 'color:#e65100' }, '● включён, но процесс не запущен — проверьте настройки и журнал')
				: E('strong', { 'style': 'color:#c62828' }, '● выключен');

		const rows = [
			E('tr', { 'class': 'tr' }, [ E('td', { 'class': 'td left', 'width': '33%' }, 'Состояние'), E('td', { 'class': 'td left' }, statusEl) ]),
			E('tr', { 'class': 'tr' }, [ E('td', { 'class': 'td left' }, 'Модуль'), E('td', { 'class': 'td left' }, h.version || 'cattunnel-home') ]),
			E('tr', { 'class': 'tr' }, [ E('td', { 'class': 'td left' }, 'Логин клиента'), E('td', { 'class': 'td left' }, h.username || '-') ])
		];

		const parts = [ E('table', { 'class': 'table' }, rows) ];
		if (h.error) {
			parts.push(E('div', { 'class': 'alert-message warning', 'style': 'margin-top:10px' }, [ E('p', {}, h.error) ]));
		}
		parts.push(E('div', { 'class': 'cbi-page-actions', 'style': 'text-align:left;margin-top:12px' }, [
			h.enabled
				? E('button', { 'class': 'btn cbi-button-negative', 'click': ui.createHandlerFn(this, () =>
					ct.act([ 'home', 'off' ], 'Дом (P2P) выключен.').then(() => this.refresh())) }, 'Выключить дом (P2P)')
				: E('button', { 'class': 'btn cbi-button-positive', 'click': ui.createHandlerFn(this, () =>
					ct.act([ 'home', 'on' ], 'Дом (P2P) включён.').then(() => this.refresh())) }, 'Включить дом (P2P)'),
			' ',
			E('button', { 'class': 'btn cbi-button-action', 'click': ui.createHandlerFn(this, () =>
				ct.act([ 'home', 'restart' ], 'Дом (P2P) перезапущен.').then(() => this.refresh())) }, 'Перезапустить'),
			' ',
			E('button', { 'class': 'btn', 'click': ui.createHandlerFn(this, () =>
				ct.run([ 'home', 'log', '80' ]).then((r) => ui.showModal('Журнал дома (P2P)', [
					E('pre', { 'style': 'white-space:pre-wrap;max-height:60vh;overflow:auto' }, ((r.stdout || '') + (r.stderr || '')).trim() || '(пусто)'),
					E('div', { 'class': 'right' }, [ E('button', { 'class': 'btn', 'click': ui.hideModal }, 'Закрыть') ])
				]))) }, 'Журнал')
		]));
		return E('div', {}, parts);
	},

	renderQr(h) {
		if (!h || !h.installed) return E('div');
		if (!h.link) {
			return E('div', { 'class': 'cbi-section' }, [
				E('h3', {}, 'Ключ и QR-код для приложения'),
				E('p', { 'class': 'cbi-section-descr' }, 'Укажите ниже хотя бы одну службу знакомства (IP:порт) или внешний адрес с проброшенным портом и нажмите «Сохранить» — здесь сразу появятся QR-код и ключ tt:// для сканирования в CatTunnel 1.6.')
			]);
		}

		let qrNode;
		try {
			qrNode = qr.svg(h.link, 260);
		} catch (e) {
			qrNode = E('div', { 'class': 'alert-message warning' }, 'QR-код не поместился: ' + e);
		}

		const linkBox = E('textarea', {
			'class': 'cbi-input-textarea',
			'rows': 4,
			'readonly': 'readonly',
			'style': 'width:100%;font-family:monospace;font-size:12px;word-break:break-all'
		}, h.link);

		return E('div', { 'class': 'cbi-section' }, [
			E('h3', {}, 'Ключ и QR-код для приложения'),
			E('div', { 'class': 'cbi-section-descr' },
				'Отсканируйте QR-код в приложении CatTunnel 1.6+ (Android / Linux / Windows) или скопируйте ключ. ' +
				'Ключ содержит пароль, P2P-ключ и самоподписанный сертификат этого роутера — не передавайте его посторонним.'),
			E('div', { 'style': 'display:flex;flex-wrap:wrap;gap:18px;align-items:flex-start;margin-top:12px' }, [
				E('div', { 'style': 'flex:none' }, [ qrNode ]),
				E('div', { 'style': 'flex:1;min-width:240px' }, [
					linkBox,
					E('div', { 'class': 'cbi-page-actions', 'style': 'text-align:left;margin-top:8px' }, [
						E('button', { 'class': 'btn cbi-button-positive', 'click': () => copyText(h.link, 'Ключ дома (tt://) скопирован.') }, 'Скопировать ключ')
					])
				])
			])
		]);
	},

	renderDerivedKeys(h) {
		if (!h || !h.rendezvous || !h.rendezvous.length) return E('div');
		return E('div', { 'style': 'margin-top:10px' }, [
			E('h4', {}, 'Ключи для служб знакомства (keys.txt)'),
			E('div', { 'class': 'cbi-value-description', 'style': 'margin-bottom:6px' },
				'У каждой службы знакомства свой производный ключ (HKDF от общего P2P-ключа и адреса службы). Добавьте соответствующую строку в файл keys.txt на вашей службе cattunnel-rendezvous:'),
			E('table', { 'class': 'table' }, [
				E('tr', { 'class': 'tr table-titles' }, [
					E('th', { 'class': 'th' }, 'Служба (IP:порт)'),
					E('th', { 'class': 'th' }, 'Ключ для keys.txt'),
					E('th', { 'class': 'th' }, '')
				])
			].concat(h.rendezvous.map((rv) => E('tr', { 'class': 'tr' }, [
				E('td', { 'class': 'td' }, E('code', {}, rv.addr)),
				E('td', { 'class': 'td' }, E('code', { 'style': 'word-break:break-all' }, rv.derived_key || '-')),
				E('td', { 'class': 'td right' }, rv.derived_key
					? E('button', { 'class': 'btn', 'click': () => copyText(rv.derived_key, 'Ключ для ' + rv.addr + ' скопирован.') }, 'Копировать')
					: '')
			]))))
		]);
	},

	refresh() {
		return this.load().then((h) => {
			dom.content(this.statusBox, this.renderStatus(h));
			dom.content(this.qrBox, this.renderQr(h));
			if (this.derivedBox) dom.content(this.derivedBox, this.renderDerivedKeys(h));
		});
	},

	render(h) {
		h = h || {};
		this.statusBox = E('div', {}, this.renderStatus(h));
		this.qrBox = E('div', {}, this.renderQr(h));

		this.wasInstalled = !!h.installed;
		poll.add(() => ct.json('home').then((n) => {
			if (!n) return;
			if (!!n.installed !== !!this.wasInstalled) {
				window.location.reload();
				return;
			}
			dom.content(this.statusBox, this.renderStatus(n));
		}), 5);

		const sections = [
			E('h2', {}, 'Дом (P2P)'),
			E('div', { 'class': 'alert-message warning' }, [
				E('h4', {}, 'P2P — экспериментальный режим'),
				E('p', {},
					'Позволяет подключаться к вашему роутеру напрямую по QUIC/HTTP3 даже за NAT, без выделенного IP. ' +
					'Режим экспериментальный: за симметричным NAT (когда провайдер выдаёт новый порт на каждый адрес) прямое соединение может не установиться. ' +
					'Часы на роутере, телефоне и службе знакомства должны расходиться не больше чем на 120 секунд.')
			]),
			E('div', { 'class': 'cbi-section' }, this.statusBox),
			this.qrBox
		];

		if (h.installed) {
			const name = E('input', { 'type': 'text', 'class': 'cbi-input-text', 'value': h.name || 'Дом', 'placeholder': 'Дом' });
			const port = E('input', { 'type': 'number', 'class': 'cbi-input-text', 'value': String(h.port || 4433), 'min': '1024', 'max': '65535' });
			const host = E('input', { 'type': 'text', 'class': 'cbi-input-text', 'value': h.hostname || 'home.cattunnel.local', 'placeholder': 'home.cattunnel.local' });
			const rendezvous = E('textarea', {
				'class': 'cbi-input-textarea',
				'rows': 4,
				'style': 'width:100%;font-family:monospace',
				'placeholder': '192.0.2.10:3478\n198.51.100.20:3478'
			}, (h.rendezvous || []).map((x) => x.addr).join('\n'));
			const known = E('textarea', {
				'class': 'cbi-input-textarea',
				'rows': 3,
				'style': 'width:100%;font-family:monospace',
				'placeholder': '203.0.113.7:4433'
			}, (h.known_addresses || []).join('\n'));
			const mask = select(h.mask === false ? 'off' : 'on', [
				[ 'on', 'включена — маскирует QUIC на пути (рекомендуется)' ],
				[ 'off', 'выключена — обычный QUIC' ]
			]);
			const announce = select(h.announce_local === false ? 'off' : 'on', [
				[ 'on', 'включено — для подключения в домашней сети и по IPv6' ],
				[ 'off', 'выключено' ]
			]);
			const allowLan = select(h.allow_lan ? 'on' : 'off', [
				[ 'off', 'запрещён — клиент выходит только в интернет (рекомендуется)' ],
				[ 'on', 'разрешён — клиент видит устройства домашней сети' ]
			]);
			const rendezvousVia = select(h.rendezvous_via === 'vpn' ? 'vpn' : 'direct', [
				[ 'direct', 'Мимо VPN (напрямую через провайдера)' ],
				[ 'vpn', 'Внутри VPN (лучше, если служба знакомства за рубежом)' ]
			]);
			this.derivedBox = E('div', {}, this.renderDerivedKeys(h));

			const save = () => {
				const rvList = rendezvous.value.trim().split(/[\s,]+/).filter(Boolean).join(' ');
				const knList = known.value.trim().split(/[\s,]+/).filter(Boolean).join(' ');
				return ct.act([ 'home', 'set',
					'HOME_NAME', name.value.trim() || 'Дом',
					'HOME_PORT', port.value.trim() || '4433',
					'HOME_HOST', host.value.trim() || 'home.cattunnel.local',
					'HOME_RENDEZVOUS', rvList,
					'HOME_KNOWN', knList,
					'HOME_MASK', mask.value,
					'HOME_ANNOUNCE_LOCAL', announce.value,
					'HOME_ALLOW_LAN', allowLan.value,
					'HOME_RENDEZVOUS_VIA', rendezvousVia.value
				], 'Настройки дома (P2P) сохранены.').then(() => this.refresh());
			};

			sections.push(E('div', { 'class': 'cbi-section' }, [
				E('h3', {}, 'Настройки домашнего узла'),
				field('Название дома', name, 'Так этот узел отобразится в приложении после сканирования QR-кода.'),
				field('UDP-порт', port, 'Локальный UDP-порт для QUIC/HTTP3 и пакетов P2P (по умолчанию 4433).'),
				field('Имя хоста (SNI / сертификат)', host, 'Используется в самоподписанном сертификате. При смене сертификат перевыпустится автоматически.'),
				field('Службы знакомства (до 4)', E('div', {}, [ rendezvous, this.derivedBox ]),
					'UDP-адреса IP:порт служб cattunnel-rendezvous, по одному на строку. Службы только знакомят устройства и не видят трафик.'),
				field('Путь до службы знакомства (при VPN на роутере)', rendezvousVia,
					'Если на роутере включён VPN: для зарубежной службы знакомства лучше выбрать «Внутри VPN», чтобы провайдер не резал UDP. Для службы в РФ выбирайте «Мимо VPN» — тогда служба видит реальный домашний IP. После смены перезапустите VPN.'),
				field('Внешние адреса (необязательно, до 4)', known,
					'Если у вас белый IP или проброшенный UDP-порт (или глобальный IPv6), укажите IP:порт здесь — приложение постучится напрямую без службы знакомства.'),
				field('Маска QUIC', mask),
				field('Локальные адреса и IPv6', announce),
				field('Доступ в домашнюю сеть', allowLan, 'По умолчанию доступ к локальным адресам и самому роутеру закрыт для безопасности.'),
				E('div', { 'class': 'cbi-page-actions', 'style': 'text-align:left;margin-top:10px' }, [
					E('button', { 'class': 'btn cbi-button-save', 'click': ui.createHandlerFn(this, save) }, 'Сохранить настройки')
				])
			]));

			sections.push(E('div', { 'class': 'cbi-section' }, [
				E('h3', {}, 'Ключи и сертификат'),
				E('div', { 'class': 'cbi-section-descr' }, 'Смена ключей или сертификата отзывает старые QR-коды и ссылки. На службах знакомства нужно будет обновить keys.txt.'),
				E('div', { 'class': 'cbi-page-actions', 'style': 'text-align:left;margin-top:10px' }, [
					E('button', { 'class': 'btn cbi-button-negative', 'click': ui.createHandlerFn(this, () => {
						if (!confirm('Сменить P2P-ключ и пароль? Старые QR-коды и ключи на службах знакомства перестанут работать.')) return;
						return ct.act([ 'home', 'regen-key' ], 'P2P-ключ и пароль обновлены.').then(() => this.refresh());
					}) }, 'Сменить P2P-ключ и пароль'),
					' ',
					E('button', { 'class': 'btn cbi-button-negative', 'click': ui.createHandlerFn(this, () => {
						if (!confirm('Перевыпустить самоподписанный сертификат? Приложению понадобится новый QR-код.')) return;
						return ct.act([ 'home', 'regen-cert' ], 'Сертификат перевыпущен.').then(() => this.refresh());
					}) }, 'Перевыпустить сертификат'),
					' ',
					E('button', { 'class': 'btn cbi-button-negative', 'click': ui.createHandlerFn(this, () => {
						if (!confirm('Удалить пакет cattunnel-home с роутера? Настройки и ключи в /etc/cattunnel/home сохранятся.')) return;
						return ct.act([ 'home', 'uninstall' ], 'Модуль cattunnel-home удалён.').then(() => window.location.reload());
					}) }, 'Удалить модуль')
				])
			]));
		}

		return E('div', { 'class': 'cbi-map' }, sections);
	},

	handleSave: null, handleSaveApply: null, handleReset: null
});
