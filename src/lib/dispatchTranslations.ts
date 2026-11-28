import type { LanguageCode } from './i18nTypes.ts';

export interface LocalizedDispatchEntry {
  title: string;
  summary: string;
  publishedAt?: string;
}

export const SEEDED_DISPATCH_TRANSLATIONS: Record<
  LanguageCode,
  Record<'disp-01' | 'disp-02' | 'disp-03', LocalizedDispatchEntry>
> = {
  en: {
    'disp-01': {
      title: '114 unique AI robotic fleet units live across global European, Asian & GCC hubs',
      summary:
        'Expanded throughput contracts across Munich, Singapore, Basel, Hamburg, and Tokyo lifted fleet utilization above 96% with dedicated one-to-one hardware allocation across all 114 unique deployed robots.',
      publishedAt: 'Nov 2026',
    },
    'disp-02': {
      title: 'Kestrel H2 & Nexus H4 firmware 4.2 cuts pick cycle latency by 22%',
      summary:
        'Over-the-air embodied neural updates are now live across all Zurich and Tokyo humanoid assembly units without halting shift hours.',
      publishedAt: 'Nov 2026',
    },
    'disp-03': {
      title: 'Binance multi-network settlement expanded to 16 global cryptocurrencies',
      summary:
        'Finance Department settlement desk now supports USDT, USDC, FDUSD, SOL, BNB, BTC, ETH, TON, XRP, TRX, LTC, DOGE, ADA, AVAX, POL, and XLM with same-day yield payouts.',
      publishedAt: 'Nov 2026',
    },
  },
  fr: {
    'disp-01': {
      title: '114 unités robotiques IA actives dans nos hubs d’Europe, d’Asie et du CCG',
      summary:
        'L’extension des contrats à Munich, Singapour, Bâle, Hambourg et Tokyo a porté l’utilisation de la flotte au-dessus de 96 % avec une allocation matérielle dédiée sur les 114 robots déployés.',
      publishedAt: 'Nov. 2026',
    },
    'disp-02': {
      title: 'Le micrologiciel 4.2 des Kestrel H2 & Nexus H4 réduit la latence de cycle de 22 %',
      summary:
        'Les mises à jour neuronales OTA sont désormais actives sur toutes les unités humanoïdes de Zurich et Tokyo sans interruption des rotations.',
      publishedAt: 'Nov. 2026',
    },
    'disp-03': {
      title: 'Le règlement multi-réseaux Binance étendu à 16 cryptomonnaies mondiales',
      summary:
        'Le bureau de règlement Finance prend désormais en charge USDT, USDC, FDUSD, SOL, BNB, BTC, ETH, TON, XRP, TRX, LTC, DOGE, ADA, AVAX, POL et XLM avec retraits le jour même.',
      publishedAt: 'Nov. 2026',
    },
  },
  es: {
    'disp-01': {
      title: '114 unidades robóticas IA activas en centros de Europa, Asia y GCC',
      summary:
        'Los nuevos contratos en Múnich, Singapur, Basilea, Hamburgo y Tokio elevaron la utilización de la flota por encima del 96 % con asignación 1 a 1 en los 114 robots desplegados.',
      publishedAt: 'Nov 2026',
    },
    'disp-02': {
      title: 'El firmware 4.2 de Kestrel H2 y Nexus H4 reduce un 22 % la latencia de ciclo',
      summary:
        'Las actualizaciones neuronales OTA ya están activas en todas las unidades humanoides de Zúrich y Tokio sin detener los turnos operativos.',
      publishedAt: 'Nov 2026',
    },
    'disp-03': {
      title: 'Liquidación multired Binance ampliada a 16 criptomonedas globales',
      summary:
        'La mesa de Finanzas admite ahora USDT, USDC, FDUSD, SOL, BNB, BTC, ETH, TON, XRP, TRX, LTC, DOGE, ADA, AVAX, POL y XLM con pagos de rendimiento el mismo día.',
      publishedAt: 'Nov 2026',
    },
  },
  sw: {
    'disp-01': {
      title: 'Roboti 114 za kipekee za AI sasa zinafanya kazi Ulaya, Asia na GCC',
      summary:
        'Mikataba iliyopanuliwa mjini Munich, Singapore, Basel, Hamburg na Tokyo imeongeza matumizi ya kikosi juu ya 96% na mgao kamili wa roboti zote 114.',
      publishedAt: 'Nov 2026',
    },
    'disp-02': {
      title: 'Toleo jipya 4.2 la Kestrel H2 & Nexus H4 lapunguza ucheleweshaji kwa 22%',
      summary:
        'Masasisho ya akili ya neural kupitia mtandao sasa yanafanya kazi Zurich na Tokyo bila kusimamisha saa za kazi.',
      publishedAt: 'Nov 2026',
    },
    'disp-03': {
      title: 'Malipo ya mitandao mingi ya Binance yamepanuliwa hadi sarafu 16 za dunia',
      summary:
        'Idara ya Fedha sasa inasaidia USDT, USDC, FDUSD, SOL, BNB, BTC, ETH, TON, XRP, TRX, LTC, DOGE, ADA, AVAX, POL na XLM kwa malipo ya siku hiyohiyo.',
      publishedAt: 'Nov 2026',
    },
  },
  de: {
    'disp-01': {
      title: '114 einzigartige KI-Robotereinheiten in Europa, Asien & GCC im Live-Betrieb',
      summary:
        'Erweiterte Verträge in München, Singapur, Basel, Hamburg und Tokio hoben die Flottenauslastung auf über 96 % mit 1:1-Hardwarezuweisung über alle 114 Roboter.',
      publishedAt: 'Nov. 2026',
    },
    'disp-02': {
      title: 'Firmware 4.2 für Kestrel H2 & Nexus H4 senkt Zykluslatenz um 22 %',
      summary:
        'Over-the-Air-Updates laufen jetzt auf allen humanoiden Montageeinheiten in Zürich und Tokio ohne Schichtunterbrechung.',
      publishedAt: 'Nov. 2026',
    },
    'disp-03': {
      title: 'Binance Multi-Netzwerk-Abwicklung auf 16 globale Kryptowährungen erweitert',
      summary:
        'Die Finanzabteilung unterstützt nun USDT, USDC, FDUSD, SOL, BNB, BTC, ETH, TON, XRP, TRX, LTC, DOGE, ADA, AVAX, POL und XLM inklusive Tag-gleicher Auszahlungen.',
      publishedAt: 'Nov. 2026',
    },
  },
  pt: {
    'disp-01': {
      title: '114 unidades robóticas IA ativas nos centros da Europa, Ásia e GCC',
      summary:
        'Novos contratos em Munique, Singapura, Basileia, Hamburgo e Tóquio elevaram a utilização da frota acima de 96% com alocação dedicada para todos os 114 robôs.',
      publishedAt: 'Nov 2026',
    },
    'disp-02': {
      title: 'Firmware 4.2 dos Kestrel H2 e Nexus H4 reduz latência de ciclo em 22%',
      summary:
        'Atualizações neurais OTA já estão ativas em todas as unidades humanoides de Zurique e Tóquio sem interromper os turnos.',
      publishedAt: 'Nov 2026',
    },
    'disp-03': {
      title: 'Liquidação multirrede Binance expandida para 16 criptomoedas globais',
      summary:
        'A mesa financeira agora suporta USDT, USDC, FDUSD, SOL, BNB, BTC, ETH, TON, XRP, TRX, LTC, DOGE, ADA, AVAX, POL e XLM com saques no mesmo dia.',
      publishedAt: 'Nov 2026',
    },
  },
  ar: {
    'disp-01': {
      title: '114 وحدة روبوتية ذكية تعمل مباشرة عبر مراكز أوروبا وآسيا والخليج',
      summary:
        'رفعت العقود الموسعة في ميونخ وسنغافورة وبازل وهامبورغ وطوكيو نسبة تشغيل الأسطول فوق 96% مع تخصيص مباشر لجميع الروبوتات الـ 114.',
      publishedAt: 'نوفمبر 2026',
    },
    'disp-02': {
      title: 'التحديث البرمجي 4.2 لروبوتات Kestrel H2 و Nexus H4 يخفض التأخير بنسبة 22%',
      summary:
        'التحديثات العصبية اللاسلكية أصبحت نشطة الآن في جميع وحدات التجميع البشرية في زيورخ وطوكيو دون إيقاف ساعات العمل.',
      publishedAt: 'نوفمبر 2026',
    },
    'disp-03': {
      title: 'توسيع تسوية Binance متعددة الشبكات لتشمل 16 عملة رقمية عالمية',
      summary:
        'يدعم مكتب التسوية المالية الآن USDT و USDC و FDUSD و SOL و BNB و BTC و ETH و TON و XRP و TRX و LTC و DOGE و ADA و AVAX و POL و XLM مع سحوبات في نفس اليوم.',
      publishedAt: 'نوفمبر 2026',
    },
  },
  zh: {
    'disp-01': {
      title: '114 台独特 AI 机器人已在欧洲、亚洲及海湾合作区枢纽上线运行',
      summary:
        '慕尼黑、新加坡、巴塞尔、汉堡与东京扩容合同推动机队利用率突破 96%，实现全部 114 台在役机器人的专机专用配置。',
      publishedAt: '2026年11月',
    },
    'disp-02': {
      title: 'Kestrel H2 与 Nexus H4 固件 4.2 将抓取周期延迟降低 22%',
      summary:
        '苏黎世与东京所有人形装配单元已完成无线神经网络升级，全程零停机运行。',
      publishedAt: '2026年11月',
    },
    'disp-03': {
      title: '币安多网络结算扩展至 16 种全球主流加密货币',
      summary:
        '财务结算台现已全面支持 USDT、USDC、FDUSD、SOL、BNB、BTC、ETH、TON、XRP、TRX、LTC、DOGE、ADA、AVAX、POL 及 XLM，支持收益当日提现。',
      publishedAt: '2026年11月',
    },
  },
  hi: {
    'disp-01': {
      title: 'यूरोप, एशिया व GCC हब में 114 अद्वितीय AI रोबोटिक इकाइयां लाइव',
      summary:
        'म्यूनिख, सिंगापुर, बेसल, हैम्बर्ग और टोक्यो में विस्तारित अनुबंधों ने 96% से अधिक उपयोग के साथ सभी 114 रोबोटों पर समर्पित आवंटन प्रदान किया।',
      publishedAt: 'नवंबर 2026',
    },
    'disp-02': {
      title: 'Kestrel H2 और Nexus H4 फ़र्मवेयर 4.2 ने पिक चक्र विलंबता 22% घटाई',
      summary:
        'ज़्यूरिख और टोक्यो के सभी ह्यूमनॉइड असेंबली यूनिट्स पर बिना शिफ्ट रोके ओवर-द-एयर न्यूरल अपडेट लाइव हो गए हैं।',
      publishedAt: 'नवंबर 2026',
    },
    'disp-03': {
      title: 'Binance मल्टी-नेटवर्क निपटान 16 वैश्विक क्रिप्टोकरेंसी तक विस्तारित',
      summary:
        'वित्त विभाग अब उसी दिन भुगतान के साथ USDT, USDC, FDUSD, SOL, BNB, BTC, ETH, TON, XRP, TRX, LTC, DOGE, ADA, AVAX, POL और XLM का समर्थन करता है।',
      publishedAt: 'नवंबर 2026',
    },
  },
  it: {
    'disp-01': {
      title: '114 unità robotiche IA operative negli hub di Europa, Asia e GCC',
      summary:
        'I nuovi contratti a Monaco, Singapore, Basilea, Amburgo e Tokyo hanno portato l’utilizzo della flotta oltre il 96% con allocazione dedicata 1:1 su tutti i 114 robot.',
      publishedAt: 'Nov 2026',
    },
    'disp-02': {
      title: 'Il firmware 4.2 di Kestrel H2 e Nexus H4 riduce la latenza del 22%',
      summary:
        'Gli aggiornamenti neurali OTA sono ora attivi su tutte le unità umanoidi di Zurigo e Tokyo senza fermare i turni.',
      publishedAt: 'Nov 2026',
    },
    'disp-03': {
      title: 'Regolamento multirete Binance esteso a 16 criptovalute globali',
      summary:
        'Il Dipartimento Finanza supporta ora USDT, USDC, FDUSD, SOL, BNB, BTC, ETH, TON, XRP, TRX, LTC, DOGE, ADA, AVAX, POL e XLM con pagamenti in giornata.',
      publishedAt: 'Nov 2026',
    },
  },
  ja: {
    'disp-01': {
      title: '114台の独自AIロボットが欧州・アジア・GCC拠点で稼働開始',
      summary:
        'ミュンヘン、シンガポール、バーゼル、ハンブルク、東京での契約拡大によりフリート稼働率は96%を超え、114台すべてで専有割り当てを実現しました。',
      publishedAt: '2026年11月',
    },
    'disp-02': {
      title: 'Kestrel H2 & Nexus H4 ファームウェア4.2でサイクル遅延を22%削減',
      summary:
        'チューリッヒおよび東京のすべてのヒューマノイド組立機で、稼働を止めることなくOTAニューラルアップデートが完了しました。',
      publishedAt: '2026年11月',
    },
    'disp-03': {
      title: 'Binanceマルチネットワーク決済が世界16銘柄の暗号資産に対応拡大',
      summary:
        '財務決済デスクは現在、USDT, USDC, FDUSD, SOL, BNB, BTC, ETH, TON, XRP, TRX, LTC, DOGE, ADA, AVAX, POL, XLMの当日出金をサポートしています。',
      publishedAt: '2026年11月',
    },
  },
  ru: {
    'disp-01': {
      title: '114 уникальных ИИ-роботов работают в хабах Европы, Азии и GCC',
      summary:
        'Расширение контрактов в Мюнхене, Сингапуре, Базеле, Гамбурге и Токио подняло загрузку флота выше 96% с индивидуальным выделением оборудования по всем 114 роботам.',
      publishedAt: 'Ноя 2026',
    },
    'disp-02': {
      title: 'Прошивка 4.2 для Kestrel H2 и Nexus H4 снизила задержку цикла на 22%',
      summary:
        'Беспроводные нейросетевые обновления запущены на всех гуманоидных модулях в Цюрихе и Токио без остановки рабочих смен.',
      publishedAt: 'Ноя 2026',
    },
    'disp-03': {
      title: 'Мультисетевые расчёты Binance расширены до 16 мировых криптовалют',
      summary:
        'Финансовый отдел теперь поддерживает USDT, USDC, FDUSD, SOL, BNB, BTC, ETH, TON, XRP, TRX, LTC, DOGE, ADA, AVAX, POL и XLM с выводом в тот же день.',
      publishedAt: 'Ноя 2026',
    },
  },
};
