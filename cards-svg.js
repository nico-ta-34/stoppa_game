/* ============================================================================
   La Stoppa — Generatore SVG Carte Regionali Italiane (Zero-Build)
   Semi: Denari (oro), Coppe (rubino), Spade (blu/acciaio), Bastoni (smeraldo)
   Valori: 1 (Asso), 2..7, 8 (Fante), 9 (Cavallo), 10 (Re)
   ============================================================================ */
(function (global) {
  'use strict';

  const SUITS = {
    denari: {
      id: 'denari',
      label: 'Denari',
      short: 'D',
      color: '#b45309',
      accent: '#f59e0b',
      light: '#fef3c7',
      border: '#d97706',
      bgTint: '#fffbeb'
    },
    coppe: {
      id: 'coppe',
      label: 'Coppe',
      short: 'C',
      color: '#b91c1c',
      accent: '#ef4444',
      light: '#fee2e2',
      border: '#dc2626',
      bgTint: '#fef2f2'
    },
    spade: {
      id: 'spade',
      label: 'Spade',
      short: 'S',
      color: '#1e40af',
      accent: '#3b82f6',
      light: '#dbeafe',
      border: '#2563eb',
      bgTint: '#eff6ff'
    },
    bastoni: {
      id: 'bastoni',
      label: 'Bastoni',
      short: 'B',
      color: '#166534',
      accent: '#22c55e',
      light: '#dcfce7',
      border: '#16a34a',
      bgTint: '#f0fdf4'
    }
  };

  const SUIT_ORDER = ['denari', 'coppe', 'spade', 'bastoni'];

  const RANK_LABELS = {
    1: 'A',
    2: '2',
    3: '3',
    4: '4',
    5: '5',
    6: '6',
    7: '7',
    8: 'F',
    9: 'C',
    10: 'R'
  };

  const RANK_NAMES = {
    1: 'Asso',
    2: 'Due',
    3: 'Tre',
    4: 'Quattro',
    5: 'Cinque',
    6: 'Sei',
    7: 'Sette',
    8: 'Fante',
    9: 'Cavallo',
    10: 'Re'
  };

  const PRIMIERA = {
    7: 21,
    6: 18,
    1: 16,
    5: 15,
    4: 14,
    3: 13,
    2: 12,
    8: 10,
    9: 10,
    10: 10
  };

  function getSuitMeta(suit) {
    return SUITS[suit] || SUITS.denari;
  }

  function getRankLabel(rank) {
    return RANK_LABELS[rank] || String(rank);
  }

  function getRankName(rank) {
    return RANK_NAMES[rank] || String(rank);
  }

  function formatCardShort(card) {
    if (!card) return '';
    return getRankLabel(card.rank) + getSuitMeta(card.suit).short;
  }

  function formatCardFull(card) {
    if (!card) return '';
    return getRankName(card.rank) + ' di ' + getSuitMeta(card.suit).label;
  }

  /* ---- Mini icone dei 4 semi (viewBox -12 -12 24 24) ---- */
  function suitPipInner(suit, scale) {
    const s = scale || 1;
    if (suit === 'denari') {
      return (
        `<g transform="scale(${s})">` +
        `<circle cx="0" cy="0" r="9.5" fill="#f59e0b" stroke="#92400e" stroke-width="1.4"/>` +
        `<circle cx="0" cy="0" r="6.8" fill="#fde68a" stroke="#b45309" stroke-width="0.9"/>` +
        `<path d="M0 -6.4 L1.8 -1.8 L6.4 0 L1.8 1.8 L0 6.4 L-1.8 1.8 L-6.4 0 L-1.8 -1.8 Z" fill="#b45309"/>` +
        `<circle cx="0" cy="0" r="1.9" fill="#b91c1c"/>` +
        `</g>`
      );
    }
    if (suit === 'coppe') {
      return (
        `<g transform="scale(${s})">` +
        `<path d="M-6.8 -8.2 H6.8 L5.8 -1.8 C5.3 1.5 3.1 3.1 1.4 3.4 V6.7 H5.0 V8.6 H-5.0 V6.7 H-1.4 V3.4 C-3.1 3.1 -5.3 1.5 -5.8 -1.8 Z" fill="#dc2626" stroke="#7f1d1d" stroke-width="1.1" stroke-linejoin="round"/>` +
        `<path d="M-5.2 -6.6 H5.2 L4.6 -3.8 H-4.6 Z" fill="#fca5a5" opacity="0.65"/>` +
        `<ellipse cx="0" cy="-8.2" rx="6.8" ry="1.4" fill="#fbbf24" stroke="#7f1d1d" stroke-width="0.9"/>` +
        `<rect x="-2.2" y="4.2" width="4.4" height="1.4" rx="0.7" fill="#fbbf24"/>` +
        `</g>`
      );
    }
    if (suit === 'spade') {
      return (
        `<g transform="scale(${s})">` +
        `<path d="M0 -10.2 L2.6 -5.4 L1.9 3.6 L-1.9 3.6 L-2.6 -5.4 Z" fill="#2563eb" stroke="#1e3a8a" stroke-width="1.05" stroke-linejoin="round"/>` +
        `<line x1="0" y1="-8.2" x2="0" y2="2.6" stroke="#dbeafe" stroke-width="1.0" stroke-linecap="round"/>` +
        `<path d="M-6.6 3.5 C-3.2 2.4 3.2 2.4 6.6 3.5 L6.2 5.4 C2.8 4.6 -2.8 4.6 -6.2 5.4 Z" fill="#f59e0b" stroke="#78350f" stroke-width="0.9"/>` +
        `<rect x="-1.2" y="4.8" width="2.4" height="3.8" rx="0.6" fill="#78350f"/>` +
        `<circle cx="0" cy="9.4" r="1.6" fill="#f59e0b" stroke="#78350f" stroke-width="0.8"/>` +
        `</g>`
      );
    }
    // bastoni
    return (
      `<g transform="scale(${s})">` +
      `<path d="M-2.2 -9.4 C-3.6 -6.2 -2.8 1.8 -1.8 9.2 L1.8 9.2 C2.8 1.8 3.6 -6.2 2.2 -9.4 C0.8 -10.6 -0.8 -10.6 -2.2 -9.4 Z" fill="#16a34a" stroke="#14532d" stroke-width="1.1" stroke-linejoin="round"/>` +
      `<path d="M-0.7 -7.8 L0.6 -7.8 L0.3 7.8 L-0.4 7.8 Z" fill="#86efac" opacity="0.55"/>` +
      `<ellipse cx="-2.4" cy="-4.0" rx="1.6" ry="0.9" transform="rotate(-25 -2.4 -4.0)" fill="#15803d"/>` +
      `<ellipse cx="2.3" cy="-0.4" rx="1.6" ry="0.9" transform="rotate(20 2.3 -0.4)" fill="#15803d"/>` +
      `<ellipse cx="-2.0" cy="3.6" rx="1.5" ry="0.8" transform="rotate(-20 -2.0 3.6)" fill="#15803d"/>` +
      `<circle cx="0" cy="-6.4" r="1.2" fill="#facc15" opacity="0.85"/>` +
      `</g>`
    );
  }

  /* ---- Artwork centrale per Assi (1) ---- */
  function renderAceArtwork(suit) {
    if (suit === 'denari') {
      return (
        `<g transform="translate(36 52)">` +
        `<circle r="24" fill="#fef3c7" stroke="#b45309" stroke-width="1.5"/>` +
        `<g stroke="#b45309" stroke-width="1.2" stroke-linecap="round">` +
        `<line x1="0" y1="-22" x2="0" y2="22"/><line x1="-22" y1="0" x2="22" y2="0"/>` +
        `<line x1="-15.5" y1="-15.5" x2="15.5" y2="15.5"/><line x1="15.5" y1="-15.5" x2="-15.5" y2="15.5"/>` +
        `</g>` +
        suitPipInner('denari', 1.8) +
        `</g>`
      );
    }
    if (suit === 'coppe') {
      return (
        `<g transform="translate(36 53)">` +
        `<path d="M-19 -24 H19 L16 -4 C14.5 6 8.5 10.5 3.5 11.4 V21 H14.5 V26 H-14.5 V21 H-3.5 V11.4 C-8.5 10.5 -14.5 6 -16 -4 Z" fill="#dc2626" stroke="#7f1d1d" stroke-width="1.6" stroke-linejoin="round"/>` +
        `<ellipse cx="0" cy="-24" rx="19" ry="3.8" fill="#fbbf24" stroke="#7f1d1d" stroke-width="1.3"/>` +
        `<path d="M-14.5 -18 H14.5 L12.5 -8 H-12.5 Z" fill="#fecaca" opacity="0.5"/>` +
        `<path d="M-9 -12 Q0 -4 9 -12" fill="none" stroke="#fbbf24" stroke-width="1.8" stroke-linecap="round"/>` +
        `<rect x="-6.5" y="13.5" width="13" height="3.2" rx="1.6" fill="#fbbf24" stroke="#7f1d1d" stroke-width="0.9"/>` +
        `<circle cx="0" cy="-24" r="3" fill="#b91c1c"/>` +
        `</g>`
      );
    }
    if (suit === 'spade') {
      return (
        `<g transform="translate(36 52)">` +
        `<path d="M0 -30 L7.5 -17 L5.2 10 L-5.2 10 L-7.5 -17 Z" fill="#2563eb" stroke="#1e3a8a" stroke-width="1.6" stroke-linejoin="round"/>` +
        `<line x1="0" y1="-25" x2="0" y2="8" stroke="#dbeafe" stroke-width="2.1" stroke-linecap="round"/>` +
        `<path d="M-20 8 C-10 4 10 4 20 8 L18.5 14 C9 11 -9 11 -18.5 14 Z" fill="#f59e0b" stroke="#78350f" stroke-width="1.4"/>` +
        `<path d="M-15 11 C-21 15 -22 22 -14 24" fill="none" stroke="#b91c1c" stroke-width="1.6" stroke-linecap="round"/>` +
        `<path d="M15 11 C21 15 22 22 14 24" fill="none" stroke="#166534" stroke-width="1.6" stroke-linecap="round"/>` +
        `<rect x="-3.4" y="12.5" width="6.8" height="12" rx="1.6" fill="#78350f" stroke="#451a03" stroke-width="1.1"/>` +
        `<circle cx="0" cy="27.2" r="4.4" fill="#f59e0b" stroke="#78350f" stroke-width="1.2"/>` +
        `</g>`
      );
    }
    // Asso di bastoni
    return (
      `<g transform="translate(36 52)">` +
      `<path d="M-5.8 -28 C-9.8 -19 -8.2 4 -5.2 28 L5.2 28 C8.2 4 9.8 -19 5.8 -28 C2 -32 -2 -32 -5.8 -28 Z" fill="#16a34a" stroke="#14532d" stroke-width="1.6" stroke-linejoin="round"/>` +
      `<path d="M-2 -22 L1.8 -22 L1.0 23 L-1.2 23 Z" fill="#86efac" opacity="0.5"/>` +
      `<path d="M-8 -11 C-16 -14 -19 -6 -13 -3 C-10 -2 -8 -4 -7 -7 Z" fill="#15803d" stroke="#14532d" stroke-width="1"/>` +
      `<path d="M8 -2 C16 -5 19 3 13 6 C10 7 8 5 7 2 Z" fill="#15803d" stroke="#14532d" stroke-width="1"/>` +
      `<path d="M-7 10 C-15 8 -17 15 -11 18 C-8 19 -6 17 -5 14 Z" fill="#15803d" stroke="#14532d" stroke-width="1"/>` +
      `<path d="M7 -17 C14 -21 17 -14 11 -11 Z" fill="#22c55e" stroke="#14532d" stroke-width="0.9"/>` +
      `<circle cx="0" cy="-18" r="3.4" fill="#facc15" stroke="#854d0e" stroke-width="1"/>` +
      `</g>`
    );
  }

  /* ---- Figure regionali stilizzate (Fante=8, Cavallo=9, Re=10) ---- */
  function renderCourtArtwork(suit, rank) {
    const meta = getSuitMeta(suit);
    const badgeColor = meta.color;
    const accent = meta.accent;

    let figure = '';
    if (rank === 8) {
      // Fante: cappello piumato, tunica araldica, scudo del seme
      figure =
        `<g transform="translate(36 52)">` +
        `<rect x="-23" y="-29" width="46" height="58" rx="6" fill="${meta.bgTint}" stroke="${meta.border}" stroke-width="1.2" opacity="0.9"/>` +
        // Mantello / busto
        `<path d="M-16 27 L-13 5 C-12 -1 -6 -4 0 -4 C6 -4 12 -1 13 5 L16 27 Z" fill="${badgeColor}" stroke="#1f2937" stroke-width="1.2"/>` +
        `<path d="M-5 -4 L0 10 L5 -4 Z" fill="#fef3c7"/>` +
        // Cintura oro
        `<rect x="-13.5" y="12" width="27" height="4" rx="1.5" fill="#f59e0b" stroke="#78350f" stroke-width="0.8"/>` +
        // Testa
        `<circle cx="0" cy="-12" r="8.2" fill="#fde68a" stroke="#78350f" stroke-width="1.1"/>` +
        `<path d="M-7 -15 C-6 -22 6 -22 7 -15 Z" fill="${badgeColor}" stroke="#1f2937" stroke-width="1"/>` +
        // Cappello / piuma
        `<path d="M-11 -16 L11 -16 L8 -23 L-8 -23 Z" fill="${badgeColor}" stroke="#1f2937" stroke-width="1"/>` +
        `<path d="M7 -21 C14 -27 19 -22 15 -14" fill="none" stroke="#f59e0b" stroke-width="2.4" stroke-linecap="round"/>` +
        // Mini seme in mano
        `<g transform="translate(-14 4)">${suitPipInner(suit, 0.58)}</g>` +
        `</g>`;
    } else if (rank === 9) {
      // Cavallo: destriero stilizzato + cavaliere con stendardo/seme
      figure =
        `<g transform="translate(36 52)">` +
        `<rect x="-23" y="-29" width="46" height="58" rx="6" fill="${meta.bgTint}" stroke="${meta.border}" stroke-width="1.2" opacity="0.9"/>` +
        // Corpo cavallo
        `<path d="M-18 25 L-16 11 C-16 4 -8 1 2 2 C9 2 14 -3 15 -11 C15 -15 19 -17 20 -13 C19 -8 18 -3 16 1 C14 7 15 14 17 25 L12 25 L10 14 L-9 14 L-12 25 Z" fill="#92400e" stroke="#451a03" stroke-width="1.1" stroke-linejoin="round"/>` +
        // Criniera e redini
        `<path d="M12 -9 C9 -5 9 -1 11 3" fill="none" stroke="#fde68a" stroke-width="2.2" stroke-linecap="round"/>` +
        `<circle cx="15" cy="-12" r="1.2" fill="#fef3c7"/>` +
        // Cavaliere busto
        `<path d="M-8 6 L-6 -7 C-6 -11 5 -11 5 -7 L7 6 Z" fill="${badgeColor}" stroke="#1f2937" stroke-width="1.1"/>` +
        `<circle cx="0" cy="-15.5" r="5.5" fill="#fde68a" stroke="#78350f" stroke-width="1"/>` +
        `<path d="M-7 -18 L7 -18 L0 -25 Z" fill="#f59e0b" stroke="#78350f" stroke-width="0.9"/>` +
        // Scudo/seme sul fianco
        `<g transform="translate(-12 -4)">${suitPipInner(suit, 0.56)}</g>` +
        `</g>`;
    } else {
      // Re: corona d'oro maestosa, manto reale, emblema seme centrale
      figure =
        `<g transform="translate(36 52)">` +
        `<rect x="-23" y="-29" width="46" height="58" rx="6" fill="${meta.bgTint}" stroke="${meta.border}" stroke-width="1.2" opacity="0.9"/>` +
        // Manto reale
        `<path d="M-19 27 L-15 4 C-14 -3 -8 -6 0 -6 C8 -6 14 -3 15 4 L19 27 Z" fill="${badgeColor}" stroke="#1f2937" stroke-width="1.2"/>` +
        // Bordura ermellino / oro
        `<path d="M-5 -6 L-4 27 M5 -6 L4 27" stroke="#fef3c7" stroke-width="3.2"/>` +
        `<path d="M-5 -6 L-4 27 M5 -6 L4 27" stroke="${accent}" stroke-width="1.2" stroke-dasharray="3 3"/>` +
        // Testa e barba reale
        `<circle cx="0" cy="-12" r="7.5" fill="#fde68a" stroke="#78350f" stroke-width="1"/>` +
        `<path d="M-6.5 -9 C-5.5 -2.5 5.5 -2.5 6.5 -9 C3 -7 -3 -7 -6.5 -9 Z" fill="#f8fafc" stroke="#64748b" stroke-width="0.7"/>` +
        // Corona d'oro
        `<path d="M-10 -16 L-12 -25 L-5 -20 L0 -27 L5 -20 L12 -25 L10 -16 Z" fill="#f59e0b" stroke="#78350f" stroke-width="1.1" stroke-linejoin="round"/>` +
        `<circle cx="0" cy="-21" r="1.6" fill="#dc2626"/>` +
        `<circle cx="-6" cy="-18.5" r="1.2" fill="#2563eb"/>` +
        `<circle cx="6" cy="-18.5" r="1.2" fill="#16a34a"/>` +
        // Grande emblema seme sul petto
        `<g transform="translate(0 12)">${suitPipInner(suit, 0.72)}</g>` +
        `</g>`;
    }
    return figure;
  }

  /* ---- Layout semi per carte numeriche 2..7 ---- */
  const PIP_LAYOUTS = {
    2: [[36, 31], [36, 73]],
    3: [[36, 27], [36, 52], [36, 77]],
    4: [[23, 30], [49, 30], [23, 74], [49, 74]],
    5: [[22, 29], [50, 29], [36, 52], [22, 75], [50, 75]],
    6: [[22, 27], [50, 27], [22, 52], [50, 52], [22, 77], [50, 77]],
    7: [[22, 27], [50, 27], [36, 39], [22, 54], [50, 54], [22, 78], [50, 78]]
  };

  function renderNumberArtwork(suit, rank) {
    const pts = PIP_LAYOUTS[rank] || [];
    const scale = rank <= 3 ? 0.92 : (rank <= 5 ? 0.78 : 0.7);
    return pts
      .map(([x, y]) => `<g transform="translate(${x} ${y})">${suitPipInner(suit, scale)}</g>`)
      .join('');
  }

  function renderCardSVG(card) {
    const suit = card.suit;
    const rank = card.rank;
    const meta = getSuitMeta(suit);
    const label = getRankLabel(rank);

    let center = '';
    if (rank === 1) center = renderAceArtwork(suit);
    else if (rank >= 8) center = renderCourtArtwork(suit, rank);
    else center = renderNumberArtwork(suit, rank);

    return (
      `<svg viewBox="0 0 72 104" xmlns="http://www.w3.org/2000/svg" class="w-full h-full block select-none" aria-label="${formatCardFull(card)}">` +
      `<rect x="1" y="1" width="70" height="102" rx="7" fill="#fffdf6" stroke="${meta.border}" stroke-opacity="0.45" stroke-width="1.5"/>` +
      `<rect x="4" y="4" width="64" height="96" rx="5" fill="none" stroke="${meta.border}" stroke-opacity="0.18" stroke-width="0.9"/>` +
      // Angolo alto-sinistra
      `<text x="9" y="17.5" font-family="system-ui, -apple-system, sans-serif" font-size="14" font-weight="800" fill="${meta.color}" text-anchor="middle">${label}</text>` +
      `<g transform="translate(9 26)">${suitPipInner(suit, 0.42)}</g>` +
      // Artwork centrale
      center +
      // Angolo basso-destra (ruotato 180°)
      `<g transform="rotate(180 36 52)">` +
      `<text x="9" y="17.5" font-family="system-ui, -apple-system, sans-serif" font-size="14" font-weight="800" fill="${meta.color}" text-anchor="middle">${label}</text>` +
      `<g transform="translate(9 26)">${suitPipInner(suit, 0.42)}</g>` +
      `</g>` +
      `</svg>`
    );
  }

  function renderCardBackSVG() {
    return (
      `<svg viewBox="0 0 72 104" xmlns="http://www.w3.org/2000/svg" class="w-full h-full block select-none" aria-label="Carta coperta">` +
      `<rect x="1" y="1" width="70" height="102" rx="7" fill="#0d3b27" stroke="#d4af37" stroke-width="2"/>` +
      `<rect x="6" y="6" width="60" height="92" rx="4" fill="#0b2e1f" stroke="#d4af37" stroke-opacity="0.7" stroke-width="1"/>` +
      `<path d="M12 12 L60 92 M60 12 L12 92 M36 10 L36 94 M10 52 L62 52" stroke="#d4af37" stroke-opacity="0.16" stroke-width="1"/>` +
      `<polygon points="36,24 54,52 36,80 18,52" fill="#145338" stroke="#d4af37" stroke-width="1.3"/>` +
      `<circle cx="36" cy="52" r="9.5" fill="#d4af37" fill-opacity="0.9"/>` +
      `<circle cx="36" cy="52" r="6" fill="#0b2e1f"/>` +
      `<path d="M36 46.5 L37.7 50.3 L41.5 52 L37.7 53.7 L36 57.5 L34.3 53.7 L30.5 52 L34.3 50.3 Z" fill="#fde68a"/>` +
      `</svg>`
    );
  }

  const SIZE_CLASSES = {
    xs: 'w-9 h-[52px]',
    sm: 'w-12 h-[70px]',
    md: 'w-[58px] h-[84px]',
    lg: 'w-[70px] h-[102px]'
  };

  function renderCardHTML(card, options) {
    const opts = options || {};
    const sizeCls = SIZE_CLASSES[opts.size || 'md'] || SIZE_CLASSES.md;
    const isClickable = !!opts.clickable;
    const isHighlighted = !!opts.highlight;
    const isTrio = !!opts.trioHighlight;
    const isDisabled = !!opts.disabled;
    const showPrimiera = !!opts.showPrimiera;
    const extraCls = opts.className || '';
    const dataAttr = opts.dataCardId ? ` data-card-id="${opts.dataCardId}"` : '';

    let stateCls = 'transition-all duration-150 ';
    if (isHighlighted) {
      stateCls += 'ring-2 ring-amber-300 shadow-[0_0_16px_rgba(251,191,36,0.65)] -translate-y-1.5 ';
    } else if (isTrio) {
      stateCls += 'ring-2 ring-emerald-300 shadow-[0_0_12px_rgba(52,211,153,0.5)] ';
    } else {
      stateCls += 'shadow-md ';
    }
    if (isDisabled) stateCls += 'opacity-45 grayscale-[35%] ';
    if (isClickable) stateCls += 'cursor-pointer active:scale-95 hover:-translate-y-2 ';

    const pill = showPrimiera
      ? `<span class="absolute -top-2 -right-1.5 bg-emerald-950/95 text-amber-200 border border-amber-400/70 text-[9px] font-bold px-1 py-0.2 rounded-full leading-tight shadow">${PRIMIERA[card.rank] || 0}</span>`
      : '';

    const tag = isClickable ? 'button' : 'div';
    const typeAttr = isClickable ? ' type="button"' : '';
    const ariaAttr = ` title="${formatCardFull(card)}"`;

    return (
      `<${tag}${typeAttr}${dataAttr}${ariaAttr} class="relative inline-block shrink-0 rounded-[7px] ${sizeCls} ${stateCls} ${extraCls}">` +
      renderCardSVG(card) +
      pill +
      `</${tag}>`
    );
  }

  function renderCardBackHTML(options) {
    const opts = options || {};
    const sizeCls = SIZE_CLASSES[opts.size || 'xs'] || SIZE_CLASSES.xs;
    return `<div class="relative inline-block shrink-0 rounded-[7px] shadow-md ${sizeCls} ${opts.className || ''}">${renderCardBackSVG()}</div>`;
  }

  function renderSuitIconSVG(suit, sizePx) {
    const sz = sizePx || 16;
    return `<svg width="${sz}" height="${sz}" viewBox="-12 -12 24 24" class="inline-block align-middle shrink-0">${suitPipInner(suit, 1)}</svg>`;
  }

  global.StoppaCards = {
    SUITS,
    SUIT_ORDER,
    RANK_LABELS,
    RANK_NAMES,
    PRIMIERA,
    getSuitMeta,
    getRankLabel,
    getRankName,
    formatCardShort,
    formatCardFull,
    renderCardHTML,
    renderCardBackHTML,
    renderSuitIconSVG
  };
})(typeof window !== 'undefined' ? window : globalThis);
