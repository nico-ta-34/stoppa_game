/* ============================================================================
   La Stoppa — Motore di Gioco Puro e IA Bot (Zero dipendenze DOM / Firebase)
   Compatibile browser (window.StoppaGame) e test Node (module.exports).
   ============================================================================ */
(function (global) {
  'use strict';

  const SUITS = ['denari', 'coppe', 'spade', 'bastoni'];
  const SUIT_LABELS = {
    denari: 'Denari',
    coppe: 'Coppe',
    spade: 'Spade',
    bastoni: 'Bastoni'
  };
  const RANK_LABELS = {
    1: 'Asso',
    2: '2',
    3: '3',
    4: '4',
    5: '5',
    6: '6',
    7: '7',
    8: 'Fante',
    9: 'Cavallo',
    10: 'Re'
  };
  const RANK_SHORT = {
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

  const PRIMIERA_POINTS = {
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

  const DEAL_CONFIG = {
    3: { deckSize: 39, cardsPerPlayer: 13, deals: [3, 3, 3, 3, 1], removeKings: 1 },
    4: { deckSize: 40, cardsPerPlayer: 10, deals: [3, 3, 3, 1], removeKings: 0 },
    5: { deckSize: 40, cardsPerPlayer: 8, deals: [3, 3, 2], removeKings: 0 },
    6: { deckSize: 36, cardsPerPlayer: 6, deals: [3, 3], removeKings: 4 }
  };

  const MAX_LOG_ENTRIES = 40;
  const MIN_MISERA = 2;
  const MIN_STARTING_CHIPS_MULTIPLIER = 10;

  function clone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function shuffle(arr, rng) {
    const rand = rng || Math.random;
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy;
  }

  function addLog(room, text, tone) {
    if (!room.match) return;
    if (!Array.isArray(room.match.log)) room.match.log = [];
    room.match.log.unshift({
      ts: Date.now(),
      text: text,
      tone: tone || 'info'
    });
    if (room.match.log.length > MAX_LOG_ENTRIES) {
      room.match.log.length = MAX_LOG_ENTRIES;
    }
  }

  function getPlayerById(room, playerId) {
    return room.players.find((p) => p.id === playerId) || null;
  }

  function getPlayerName(room, playerId) {
    const p = getPlayerById(room, playerId);
    return p ? p.name : 'Giocatore';
  }

  function formatCard(card) {
    if (!card) return '';
    return RANK_LABELS[card.rank] + ' di ' + SUIT_LABELS[card.suit];
  }

  /* ---- Calcolo suddivisione automatica piatto ---- */
  function computeDefaultPotSplit(misera, playerCount) {
    const n = Math.max(3, Math.min(6, Number(playerCount) || 4));
    const m = Math.max(MIN_MISERA, Math.floor(Number(misera) || 10));
    const cfg = DEAL_CONFIG[n];
    const numSmall = cfg.deals.length;
    const totalPot = m * n;

    // Target ~12% del piatto totale per ciascun Punto Piccolo (almeno 1, lascia almeno ~40% al Punto Grosso)
    let smallPot = Math.max(1, Math.round(totalPot * 0.12));
    // Garantisce che il Punto Grosso sia >= smallPot e positivo
    while (numSmall * smallPot >= totalPot && smallPot > 1) {
      smallPot -= 1;
    }
    let bigPot = totalPot - numSmall * smallPot;
    while (bigPot < smallPot && smallPot > 1) {
      smallPot -= 1;
      bigPot = totalPot - numSmall * smallPot;
    }
    // Se bigPot supera troppo (es. 3 giocatori con 5 piccoli dove 5*smallPot > totalPot solo se smallPot alto)
    if (bigPot < 1) {
      smallPot = Math.floor((totalPot - 1) / numSmall);
      bigPot = totalPot - numSmall * smallPot;
    }
    return {
      totalPot,
      numSmall,
      smallPotValue: smallPot,
      bigPotValue: bigPot
    };
  }

  function validatePotSplit(misera, playerCount, smallPotValue, bigPotValue) {
    const n = Math.max(3, Math.min(6, Number(playerCount) || 4));
    const m = Math.floor(Number(misera) || 0);
    const s = Math.floor(Number(smallPotValue) || 0);
    const b = Math.floor(Number(bigPotValue) || 0);
    const numSmall = DEAL_CONFIG[n].deals.length;
    const totalPot = m * n;
    if (m < MIN_MISERA) return { valid: false, error: 'La misera deve essere almeno 2 (per coprire tutti i piatti).' };
    if (s < 1 || b < 1) return { valid: false, error: 'Le quote devono essere almeno 1.' };
    if (s * numSmall + b !== totalPot) {
      return {
        valid: false,
        error: `Somma non valida: ${numSmall}×${s} + ${b} = ${s * numSmall + b}, atteso ${totalPot}.`
      };
    }
    return { valid: true, totalPot, numSmall, smallPotValue: s, bigPotValue: b };
  }

  function createDefaultSettings(playerCount) {
    const misera = 10;
    const split = computeDefaultPotSplit(misera, playerCount || 4);
    return {
      startingChips: 100,
      misera: misera,
      smallPotValue: split.smallPotValue,
      bigPotValue: split.bigPotValue,
      durationMode: 'rounds',
      totalRounds: 2,
      totalHands: 1,
      turnTimerSeconds: 60,
      variants: {
        poverello: true,
        ricchezza: true,
        cancelThreeTwosNoKing: false,
        cancelThreeAcesNoKing: false,
        cancelFourAcesNoKing: false,
        playThreeAcesOutOfOrder: false
      }
    };
  }

  /* ---- Mazzo ---- */
  function buildDeck(playerCount, rng) {
    const cfg = DEAL_CONFIG[playerCount];
    if (!cfg) throw new Error('Numero giocatori non supportato: ' + playerCount);
    const deck = [];
    for (const suit of SUITS) {
      for (let rank = 1; rank <= 10; rank++) {
        deck.push({ id: `${suit}_${rank}`, suit, rank });
      }
    }
    let removedCards = [];
    if (cfg.removeKings === 4) {
      removedCards = deck.filter((c) => c.rank === 10);
      const remaining = deck.filter((c) => c.rank !== 10);
      return { deck: shuffle(remaining, rng), removedCards };
    }
    if (cfg.removeKings === 1) {
      const rand = rng || Math.random;
      const kingSuit = SUITS[Math.floor(rand() * SUITS.length)];
      const idx = deck.findIndex((c) => c.suit === kingSuit && c.rank === 10);
      removedCards = deck.splice(idx, 1);
      return { deck: shuffle(deck, rng), removedCards };
    }
    return { deck: shuffle(deck, rng), removedCards };
  }

  /* ---- Valutazione Primiera (Punto Piccolo / Punto Grosso) ---- */
  function evaluateBestGroup(cards) {
    if (!Array.isArray(cards) || cards.length === 0) {
      return { count: 0, points: 0, suit: null, cards: [] };
    }
    const bySuit = {};
    for (const c of cards) {
      if (!bySuit[c.suit]) bySuit[c.suit] = [];
      bySuit[c.suit].push(c);
    }
    let best = { count: 0, points: 0, suit: null, cards: [] };
    for (const suit of SUITS) {
      const list = bySuit[suit];
      if (!list || list.length === 0) continue;
      const sorted = list.slice().sort((a, b) => PRIMIERA_POINTS[b.rank] - PRIMIERA_POINTS[a.rank]);
      const picked = sorted.slice(0, Math.min(3, sorted.length));
      const pts = picked.reduce((acc, c) => acc + PRIMIERA_POINTS[c.rank], 0);
      if (
        picked.length > best.count ||
        (picked.length === best.count && pts > best.points)
      ) {
        best = {
          count: picked.length,
          points: pts,
          suit: suit,
          cards: picked
        };
      }
    }
    return best;
  }

  // Ritorna > 0 se A batte B, < 0 se B batte A, 0 se identici
  function compareHands(evalA, priorityA, evalB, priorityB) {
    if (evalA.count !== evalB.count) return evalA.count - evalB.count;
    if (evalA.points !== evalB.points) return evalA.points - evalB.points;
    // Priorità minore = servito prima = vince spareggio
    return priorityB - priorityA;
  }

  /* ---- Helper ordine giocatori ---- */
  function getSeatSortedPlayers(room) {
    return room.players.slice().sort((a, b) => a.seatIndex - b.seatIndex);
  }

  function buildActiveOrder(room, dealerId) {
    const seats = getSeatSortedPlayers(room);
    const eligible = seats.filter((p) => !p.eliminated);
    const dIdx = eligible.findIndex((p) => p.id === dealerId);
    const startIdx = dIdx >= 0 ? dIdx : 0;
    const order = [];
    // Senso antiorario partendo dal giocatore subito dopo il mazziere (priorità 0)
    // fino al mazziere stesso (priorità N - 1)
    for (let i = 1; i <= eligible.length; i++) {
      order.push(eligible[(startIdx + i) % eligible.length].id);
    }
    return order;
  }

  function getNextEligibleDealerId(room, currentDealerId) {
    const seats = getSeatSortedPlayers(room);
    const curIdx = seats.findIndex((p) => p.id === currentDealerId);
    const start = curIdx >= 0 ? curIdx : 0;
    for (let i = 1; i <= seats.length; i++) {
      const candidate = seats[(start + i) % seats.length];
      if (!candidate.eliminated && candidate.chips >= room.settings.misera) {
        return candidate.id;
      }
    }
    return null;
  }

  /* ---- Creazione stato stanza iniziale ---- */
  function createRoomState(roomCode, hostPlayer, settingsOverride) {
    const players = [{
      id: hostPlayer.id,
      name: hostPlayer.name,
      isBot: false,
      seatIndex: 0,
      chips: 100,
      eliminated: false
    }];
    const settings = settingsOverride || createDefaultSettings(3);
    return {
      roomCode: roomCode,
      hostId: hostPlayer.id,
      status: 'lobby',
      version: 1,
      updatedAtMs: Date.now(),
      updatedBy: hostPlayer.id,
      settings: settings,
      players: players,
      match: null,
      finishReason: null
    };
  }

  /* ---- Avvio partita (scelta random primo mazziere) ---- */
  function startMatch(room, rng) {
    if (room.players.length < 3 || room.players.length > 6) {
      throw new Error('Servono da 3 a 6 giocatori per iniziare.');
    }
    const rand = rng || Math.random;
    const m = Math.max(MIN_MISERA, Math.floor(Number(room.settings.misera) || 10));
    const minStartChips = m * MIN_STARTING_CHIPS_MULTIPLIER;
    const startChips = Math.max(minStartChips, Math.floor(Number(room.settings.startingChips) || minStartChips));
    room.settings.misera = m;
    room.settings.startingChips = startChips;

    // Controlla che la suddivisione piatto sia valida per il numero di giocatori iniziale
    const check = validatePotSplit(m, room.players.length, room.settings.smallPotValue, room.settings.bigPotValue);
    if (!check.valid) {
      const split = computeDefaultPotSplit(m, room.players.length);
      room.settings.smallPotValue = split.smallPotValue;
      room.settings.bigPotValue = split.bigPotValue;
    }

    // Assegna stack iniziale uguale a tutti e normalizza seatIndex
    room.players.forEach((p, idx) => {
      p.seatIndex = idx;
      p.chips = startChips;
      p.eliminated = false;
    });

    // Primo mazziere estratto casualmente (nessuna estrazione visuale Asso di Denari)
    const dealerIdx = Math.floor(rand() * room.players.length);
    const dealerId = room.players[dealerIdx].id;

    room.status = 'playing';
    room.finishReason = null;
    room.match = {
      roundNumber: 1,
      handNumber: 1,
      dealerId: dealerId,
      dealersDoneThisRound: [],
      activeOrder: [],
      phase: 'punto_piccolo',
      iteration: 0,
      deals: [],
      deck: [],
      removedCards: [],
      coveredCards: [],
      smallPotValue: room.settings.smallPotValue,
      bigPotValue: room.settings.bigPotValue,
      smallPotsRemaining: 0,
      bigPotRemaining: 0,
      currentBatch: {},
      hands: {},
      betting: null,
      stoppata: null,
      lastResolution: null,
      awaitingContinue: false,
      turnStartedAtMs: null,
      handSummary: null,
      log: []
    };

    addLog(room, `Partita avviata! Mazziere estratto a caso: ${getPlayerName(room, dealerId)}.`, 'gold');
    return startNewHand(room, rng, true);
  }

  /* ---- Avvio di una singola mano ---- */
  function startNewHand(room, rng, isFirstHand) {
    const m = room.settings.misera;
    // Aggiorna eliminati
    const newlyEliminated = [];
    for (const p of room.players) {
      if (!p.eliminated && p.chips < m) {
        p.eliminated = true;
        newlyEliminated.push(p.name);
      }
    }
    const eligible = room.players.filter((p) => !p.eliminated && p.chips >= m);
    if (eligible.length < 3) {
      room.status = 'finished';
      room.finishReason = 'insufficient_players';
      addLog(room, 'Partita terminata: meno di 3 giocatori con fiches sufficienti per la misera.', 'gold');
      return room;
    }

    // Assicura che il mazziere sia attivo
    const dealerPlayer = getPlayerById(room, room.match.dealerId);
    if (!dealerPlayer || dealerPlayer.eliminated) {
      room.match.dealerId = getNextEligibleDealerId(room, room.match.dealerId);
    }

    const activeOrder = buildActiveOrder(room, room.match.dealerId);
    const n = activeOrder.length;
    const cfg = DEAL_CONFIG[n];

    // Se è la prima mano o se è cambiato il numero di giocatori, usa la quota valida
    const check = validatePotSplit(m, n, room.settings.smallPotValue, room.settings.bigPotValue);
    let smallPotVal, bigPotVal;
    if (isFirstHand && check.valid) {
      smallPotVal = room.settings.smallPotValue;
      bigPotVal = room.settings.bigPotValue;
    } else if (n === room.players.length && check.valid) {
      smallPotVal = room.settings.smallPotValue;
      bigPotVal = room.settings.bigPotValue;
    } else {
      const recalc = computeDefaultPotSplit(m, n);
      smallPotVal = recalc.smallPotValue;
      bigPotVal = recalc.bigPotValue;
    }

    // Deduce la misera da ogni giocatore attivo
    for (const pid of activeOrder) {
      const p = getPlayerById(room, pid);
      p.chips -= m;
    }

    const built = buildDeck(n, rng);

    room.status = 'playing';
    room.match.activeOrder = activeOrder;
    room.match.deals = cfg.deals.slice();
    room.match.deck = built.deck;
    room.match.removedCards = built.removedCards;
    room.match.coveredCards = [];
    room.match.smallPotValue = smallPotVal;
    room.match.bigPotValue = bigPotVal;
    room.match.smallPotsRemaining = cfg.deals.length;
    room.match.bigPotRemaining = 1;
    room.match.iteration = 0;
    room.match.phase = 'punto_piccolo';
    room.match.currentBatch = {};
    room.match.hands = {};
    room.match.stoppata = null;
    room.match.lastResolution = null;
    room.match.awaitingContinue = false;
    room.match.handSummary = null;
    room.match.handStartChips = {};
    room.match.handChipsDelta = {};
    for (const pid of activeOrder) {
      const p = getPlayerById(room, pid);
      room.match.currentBatch[pid] = [];
      room.match.hands[pid] = [];
      room.match.handStartChips[pid] = p.chips + m;
      room.match.handChipsDelta[pid] = -m;
    }

    if (newlyEliminated.length > 0) {
      addLog(room, `Eliminati per fiches insufficienti: ${newlyEliminated.join(', ')}.`, 'warn');
    }
    const removedNote = built.removedCards.length > 0
      ? ` (${built.removedCards.length === 1 ? 'rimosso ' + formatCard(built.removedCards[0]) : 'rimossi tutti e 4 i Re'})`
      : '';
    const adaptNote = (!isFirstHand && n < room.players.length)
      ? ` Mazzo adattato a ${n} gioc. (${cfg.deckSize} carte, giri ${cfg.deals.join('-')}).`
      : '';
    addLog(
      room,
      `Giro ${room.match.roundNumber}/${room.settings.totalRounds} · Mano ${room.match.handNumber}: misera ${m} pagata${removedNote}.${adaptNote} Mazziere: ${getPlayerName(room, room.match.dealerId)}.`,
      'info'
    );

    dealPuntoPiccoloIteration(room, 0);
    return room;
  }

  function dealPuntoPiccoloIteration(room, iterationIndex) {
    const match = room.match;
    const count = match.deals[iterationIndex];
    match.phase = 'punto_piccolo';
    match.iteration = iterationIndex;
    match.lastResolution = null;
    match.awaitingContinue = false;

    for (const pid of match.activeOrder) {
      const batch = [];
      for (let i = 0; i < count; i++) {
        batch.push(match.deck.shift());
      }
      match.currentBatch[pid] = batch;
      match.hands[pid] = match.hands[pid].concat(batch);
    }

    addLog(
      room,
      `Punto Piccolo ${iterationIndex + 1}/${match.deals.length} (${count} ${count === 1 ? 'carta' : 'carte'} · piatto ${match.smallPotValue}).`,
      'info'
    );

    initBettingRound(room, 'small', match.smallPotValue);
  }

  function startPuntoGrosso(room) {
    const match = room.match;
    match.phase = 'punto_grosso';
    match.lastResolution = null;
    match.awaitingContinue = false;
    addLog(room, `Punto Grosso! Piatto in palio: ${match.bigPotValue}.`, 'gold');
    initBettingRound(room, 'big', match.bigPotValue);
  }

  function initBettingRound(room, potType, basePot) {
    const match = room.match;
    const participants = {};
    for (const pid of match.activeOrder) {
      participants[pid] = {
        folded: false,
        contributed: 0,
        hasActed: false,
        isAllIn: false,
        lastAction: null
      };
    }
    match.betting = {
      potType: potType,
      basePot: basePot,
      betPot: 0,
      currentBet: 0,
      betCap: null,
      turnIndex: 0,
      participants: participants
    };
    match.turnStartedAtMs = Date.now();
    advanceAutoFoldsIfNeeded(room);
  }

  function getCurrentTurnPlayerId(room) {
    if (!room || room.status !== 'playing' || !room.match) return null;
    if (room.match.awaitingContinue) return null;
    if (room.match.phase === 'punto_piccolo' || room.match.phase === 'punto_grosso') {
      const b = room.match.betting;
      if (!b) return null;
      return room.match.activeOrder[b.turnIndex] || null;
    }
    if (room.match.phase === 'stoppata') {
      const s = room.match.stoppata;
      if (!s) return null;
      return room.match.activeOrder[s.turnIndex] || null;
    }
    return null;
  }

  function getActiveHandCardsForBetting(room, playerId) {
    if (room.match.phase === 'punto_piccolo') {
      return room.match.currentBatch[playerId] || [];
    }
    return room.match.hands[playerId] || [];
  }

  /* ---- Azioni legali nel giro di puntate ---- */
  function getLegalBetActions(room, playerId) {
    const match = room.match;
    const b = match.betting;
    const player = getPlayerById(room, playerId);
    const part = b && b.participants[playerId];
    if (!b || !player || !part || part.folded) return null;

    const toCall = Math.max(0, b.currentBet - part.contributed);
    const maxTotal = player.chips + part.contributed;

    const canCheck = toCall === 0;
    const canFold = toCall > 0;
    const canCall = toCall > 0 && player.chips >= toCall;
    const canAllInCall = toCall > 0 && player.chips > 0 && maxTotal < b.currentBet;
    const canBetOrRaise = b.betCap === null && maxTotal > b.currentBet;
    const minRaiseTo = b.currentBet + 1;

    return {
      toCall,
      maxTotal,
      currentBet: b.currentBet,
      betCap: b.betCap,
      playerChips: player.chips,
      contributed: part.contributed,
      canCheck,
      canFold,
      canCall,
      canAllInCall,
      canBetOrRaise,
      minRaiseTo,
      isOpening: b.currentBet === 0
    };
  }

  function creditChips(room, playerId, amount) {
    const p = getPlayerById(room, playerId);
    if (!p || amount <= 0) return;
    p.chips += amount;
    if (room.match && room.match.handChipsDelta) {
      room.match.handChipsDelta[playerId] = (room.match.handChipsDelta[playerId] || 0) + amount;
    }
  }

  function debitChips(room, playerId, amount) {
    const p = getPlayerById(room, playerId);
    if (!p || amount <= 0) return 0;
    const actual = Math.min(p.chips, amount);
    p.chips -= actual;
    if (room.match && room.match.handChipsDelta) {
      room.match.handChipsDelta[playerId] = (room.match.handChipsDelta[playerId] || 0) - actual;
    }
    return actual;
  }

  /* ---- Applicazione azione di puntata (con All-in Table-Cap & rimborso eccesso) ---- */
  function applyBetAction(room, playerId, action) {
    const match = room.match;
    const b = match.betting;
    if (!b || match.awaitingContinue) {
      throw new Error('Nessuna puntata attesa in questo momento.');
    }
    const turnPid = match.activeOrder[b.turnIndex];
    if (turnPid !== playerId) {
      throw new Error('Non è il tuo turno.');
    }

    const player = getPlayerById(room, playerId);
    const part = b.participants[playerId];
    const legal = getLegalBetActions(room, playerId);
    if (!legal) throw new Error('Azione non consentita.');

    const type = action && action.type;

    if (type === 'check') {
      if (!legal.canCheck) throw new Error('Non puoi fare Passo: devi vedere, fare All-in o lasciare.');
      part.hasActed = true;
      part.lastAction = 'Passo';
      addLog(room, `${player.name} fa Passo.`, 'info');
    } else if (type === 'fold') {
      if (!legal.canFold && !legal.canCheck) throw new Error('Non puoi lasciare.');
      part.folded = true;
      part.hasActed = true;
      part.lastAction = 'Lascia';
      addLog(room, `${player.name} lascia.`, 'muted');
    } else if (type === 'bet' || type === 'raise') {
      if (!legal.canBetOrRaise) {
        throw new Error(b.betCap !== null ? `Puntata bloccata dal cap All-in a ${b.betCap}.` : 'Non hai abbastanza fiches per puntare/rilanciare.');
      }
      const rawAmount = Math.floor(Number(action.amount));
      if (!Number.isFinite(rawAmount) || rawAmount <= b.currentBet) {
        throw new Error(`La puntata deve essere maggiore di ${b.currentBet}.`);
      }
      if (rawAmount > legal.maxTotal) {
        throw new Error(`Non puoi puntare più delle tue fiches disponibili (${legal.maxTotal}).`);
      }
      const wasZero = b.currentBet === 0;
      const delta = rawAmount - part.contributed;
      debitChips(room, playerId, delta);
      part.contributed = rawAmount;
      b.betPot += delta;
      b.currentBet = rawAmount;
      part.hasActed = true;
      if (player.chips === 0) {
        part.isAllIn = true;
        b.betCap = rawAmount;
        part.lastAction = `All-in ${rawAmount}`;
        addLog(room, `${player.name} va All-in a ${rawAmount}! Puntata massima bloccata a ${rawAmount}.`, 'gold');
      } else {
        part.lastAction = `${wasZero ? 'Punta' : 'Rilancia'} ${rawAmount}`;
        addLog(room, `${player.name} ${wasZero ? 'punta' : 'rilancia a'} ${rawAmount}.`, 'info');
      }
      // Tutti gli altri giocatori ancora in gioco devono agire sul nuovo importo
      for (const pid of match.activeOrder) {
        if (pid === playerId) continue;
        const otherPart = b.participants[pid];
        if (!otherPart.folded) {
          otherPart.hasActed = false;
        }
      }
    } else if (type === 'call') {
      if (!legal.canCall) throw new Error('Non puoi vedere questa puntata.');
      const delta = b.currentBet - part.contributed;
      debitChips(room, playerId, delta);
      part.contributed = b.currentBet;
      b.betPot += delta;
      part.hasActed = true;
      if (player.chips === 0) {
        part.isAllIn = true;
        b.betCap = b.betCap === null ? b.currentBet : Math.min(b.betCap, b.currentBet);
        part.lastAction = `All-in ${b.currentBet}`;
        addLog(room, `${player.name} vede in All-in a ${b.currentBet}!`, 'gold');
      } else {
        part.lastAction = `Vede ${b.currentBet}`;
        addLog(room, `${player.name} vede (${b.currentBet}).`, 'info');
      }
    } else if (type === 'all_in') {
      if (legal.playerChips <= 0) {
        throw new Error('Non hai fiches per andare All-in.');
      }
      const newCap = legal.maxTotal;
      if (b.currentBet === 0) {
        // Apertura all-in
        return applyBetAction(room, playerId, { type: 'bet', amount: newCap });
      }
      if (newCap >= b.currentBet) {
        if (newCap === b.currentBet) {
          return applyBetAction(room, playerId, { type: 'call' });
        }
        return applyBetAction(room, playerId, { type: 'raise', amount: newCap });
      }
      // Regola Table-Cap All-in: la puntata del tavolo scende a newCap e l'eccesso torna ai giocatori
      const putIn = player.chips;
      debitChips(room, playerId, putIn);
      part.contributed = newCap;
      b.betPot += putIn;
      part.isAllIn = true;
      part.hasActed = true;
      part.lastAction = `All-in ${newCap}`;

      b.currentBet = newCap;
      b.betCap = newCap;

      let refundedTotal = 0;
      const refundNames = [];
      for (const pid of match.activeOrder) {
        const otherPart = b.participants[pid];
        if (otherPart.contributed > newCap) {
          const refund = otherPart.contributed - newCap;
          creditChips(room, pid, refund);
          otherPart.contributed = newCap;
          b.betPot -= refund;
          refundedTotal += refund;
          if (otherPart.isAllIn && getPlayerById(room, pid).chips > 0) {
            otherPart.isAllIn = false;
          }
          refundNames.push(`${getPlayerName(room, pid)} (+${refund})`);
        }
      }
      const refundNote = refundedTotal > 0 ? ` Rimborso eccesso: ${refundNames.join(', ')}.` : '';
      addLog(
        room,
        `${player.name} gioca in All-in a ${newCap}: puntata pareggiata a ${newCap}!${refundNote}`,
        'gold'
      );
    } else {
      throw new Error('Tipo di azione puntata non valido: ' + type);
    }

    afterBetActionStep(room);
    return room;
  }

  function afterBetActionStep(room) {
    const match = room.match;
    const b = match.betting;
    const order = match.activeOrder;
    const nonFolded = order.filter((pid) => !b.participants[pid].folded);

    // 1. Resta 1 solo giocatore -> vince subito senza showdown
    if (nonFolded.length === 1) {
      resolveBettingRound(room, 'last_standing', nonFolded[0], []);
      return;
    }

    // 2. Tutti i non-mazziere hanno fatto Passo (currentBet === 0) -> vince il mazziere senza showdown
    const dealerId = order[order.length - 1];
    if (b.currentBet === 0) {
      const allNonDealerActed = order
        .slice(0, order.length - 1)
        .every((pid) => b.participants[pid].folded || b.participants[pid].hasActed);
      if (allNonDealerActed && !b.participants[dealerId].folded) {
        resolveBettingRound(room, 'all_check_dealer', dealerId, []);
        return;
      }
    }

    // 3. Tutti i non-foldati hanno agito e pareggiato currentBet -> showdown
    const allSettled = nonFolded.every(
      (pid) => b.participants[pid].hasActed && b.participants[pid].contributed === b.currentBet
    );
    if (allSettled) {
      runShowdown(room, nonFolded);
      return;
    }

    // Altrimenti avanza al prossimo giocatore non foldato che deve ancora agire/pareggiare
    for (let step = 1; step <= order.length; step++) {
      const idx = (b.turnIndex + step) % order.length;
      const pid = order[idx];
      const part = b.participants[pid];
      if (!part.folded && (!part.hasActed || part.contributed < b.currentBet)) {
        b.turnIndex = idx;
        match.turnStartedAtMs = Date.now();
        break;
      }
    }
    advanceAutoFoldsIfNeeded(room);
  }

  function advanceAutoFoldsIfNeeded(room) {
    const match = room.match;
    const b = match.betting;
    if (!b || match.awaitingContinue) return;

    let guard = 0;
    while (guard < match.activeOrder.length + 2) {
      guard++;
      const pid = match.activeOrder[b.turnIndex];
      const player = getPlayerById(room, pid);
      const part = b.participants[pid];
      if (!part || part.folded) break;

      // Auto-fold se c'è una puntata da coprire e il giocatore ha 0 fiches
      if (b.currentBet > part.contributed && player.chips === 0) {
        part.folded = true;
        part.hasActed = true;
        part.lastAction = 'Auto-fold (0 fiches)';
        addLog(room, `${player.name} folda automaticamente (0 fiches disponibili).`, 'muted');

        const nonFolded = match.activeOrder.filter((id) => !b.participants[id].folded);
        if (nonFolded.length === 1) {
          resolveBettingRound(room, 'last_standing', nonFolded[0], []);
          return;
        }
        const allSettled = nonFolded.every(
          (id) => b.participants[id].hasActed && b.participants[id].contributed === b.currentBet
        );
        if (allSettled) {
          runShowdown(room, nonFolded);
          return;
        }
        // Passa al prossimo che deve agire
        let foundNext = false;
        for (let step = 1; step <= match.activeOrder.length; step++) {
          const idx = (b.turnIndex + step) % match.activeOrder.length;
          const nextId = match.activeOrder[idx];
          const nextPart = b.participants[nextId];
          if (!nextPart.folded && (!nextPart.hasActed || nextPart.contributed < b.currentBet)) {
            b.turnIndex = idx;
            foundNext = true;
            break;
          }
        }
        if (!foundNext) break;
      } else {
        break;
      }
    }
  }

  function runShowdown(room, contenders) {
    const match = room.match;
    const entries = contenders.map((pid) => {
      const cards = getActiveHandCardsForBetting(room, pid);
      const evaluation = evaluateBestGroup(cards);
      const priority = match.activeOrder.indexOf(pid);
      return {
        playerId: pid,
        name: getPlayerName(room, pid),
        priority: priority,
        cards: cards.slice(),
        evaluation: evaluation
      };
    });

    entries.sort((a, b) => compareHands(b.evaluation, b.priority, a.evaluation, a.priority));
    const winner = entries[0];
    resolveBettingRound(room, 'showdown', winner.playerId, entries);
  }

  function resolveBettingRound(room, reason, winnerId, entries) {
    const match = room.match;
    const b = match.betting;
    const totalWon = b.basePot + b.betPot;
    creditChips(room, winnerId, totalWon);

    if (b.potType === 'small') {
      match.smallPotsRemaining = Math.max(0, match.smallPotsRemaining - 1);
    } else {
      match.bigPotRemaining = 0;
    }

    const label = b.potType === 'small'
      ? `Punto Piccolo ${match.iteration + 1}/${match.deals.length}`
      : 'Punto Grosso';

    let reasonText = '';
    if (reason === 'all_check_dealer') {
      const roleLabel = winnerId === match.dealerId ? 'il mazziere' : 'l\'ultimo di mano';
      reasonText = `Tutti hanno passato: ${roleLabel} ${getPlayerName(room, winnerId)} incassa ${totalWon} senza mostrare le carte.`;
    } else if (reason === 'last_standing') {
      reasonText = `${getPlayerName(room, winnerId)} resta l'unico in gioco e incassa ${totalWon}.`;
    } else {
      const w = entries[0];
      const runner = entries[1];
      let tieBreakNote = '';
      if (runner && runner.evaluation.count === w.evaluation.count && runner.evaluation.points === w.evaluation.points) {
        tieBreakNote = ' (vince per priorità di mano!)';
      }
      reasonText = `${w.name} vince il ${label} con ${w.evaluation.count} di ${SUIT_LABELS[w.evaluation.suit]} (${w.evaluation.points} pt)${tieBreakNote} e incassa ${totalWon}!`;
    }

    addLog(room, reasonText, 'gold');

    const bustedIds = match.activeOrder.filter((pid) => {
      const p = getPlayerById(room, pid);
      return p && p.chips <= 0;
    });

    match.lastResolution = {
      potType: b.potType,
      label: label,
      reason: reason,
      reasonText: reasonText,
      winnerId: winnerId,
      winnerName: getPlayerName(room, winnerId),
      basePot: b.basePot,
      betPot: b.betPot,
      totalWon: totalWon,
      entries: entries,
      bustedIds: bustedIds
    };
    match.awaitingContinue = true;
    match.turnStartedAtMs = null;
  }

  /* ---- Eliminazione immediata a 0 fiches durante la mano (carte coperte) ---- */
  function eliminateZeroChipPlayersMidHand(room) {
    const match = room.match;
    if (!match) return [];
    if (!Array.isArray(match.coveredCards)) match.coveredCards = [];
    const eliminated = [];
    for (const pid of match.activeOrder.slice()) {
      const p = getPlayerById(room, pid);
      if (!p || p.chips > 0) continue;
      p.eliminated = true;
      const held = match.hands[pid] || [];
      if (held.length > 0) {
        match.coveredCards = match.coveredCards.concat(held);
      }
      match.hands[pid] = [];
      match.currentBatch[pid] = [];
      match.activeOrder = match.activeOrder.filter((id) => id !== pid);
      eliminated.push(pid);
      addLog(
        room,
        `${p.name} è rimasto a 0 fiches ed è eliminato: le sue carte vengono coperte.`,
        'warn'
      );
    }
    return eliminated;
  }

  /* ---- Avanzamento dopo risoluzione Punto Piccolo / Punto Grosso ---- */
  function continueAfterResolution(room) {
    const match = room.match;
    if (!match || !match.awaitingContinue) return room;

    match.awaitingContinue = false;
    const prevPhase = match.phase;
    match.lastResolution = null;

    eliminateZeroChipPlayersMidHand(room);

    // Se resta 1 solo giocatore con fiches -> incassa i piatti base residui e la partita termina
    if (match.activeOrder.length === 1) {
      const soleId = match.activeOrder[0];
      const remainingPot =
        (match.smallPotsRemaining * match.smallPotValue) +
        (match.bigPotRemaining * match.bigPotValue);
      if (remainingPot > 0) {
        creditChips(room, soleId, remainingPot);
      }
      match.smallPotsRemaining = 0;
      match.bigPotRemaining = 0;
      match.betting = null;
      match.stoppata = null;
      match.turnStartedAtMs = null;
      room.status = 'finished';
      room.finishReason = 'last_player_standing';
      addLog(
        room,
        `Resta solo ${getPlayerName(room, soleId)} con fiches: vince la mano${remainingPot > 0 ? ' (+' + remainingPot + ' dai piatti residui)' : ''} e la partita termina automaticamente!`,
        'gold'
      );
      return room;
    }

    if (prevPhase === 'punto_piccolo') {
      if (match.iteration + 1 < match.deals.length) {
        dealPuntoPiccoloIteration(room, match.iteration + 1);
      } else {
        startPuntoGrosso(room);
      }
      return room;
    }

    if (prevPhase === 'punto_grosso') {
      startStoppataOrSpecial(room);
      return room;
    }
    return room;
  }

  /* ---- Fase 4: Controllo casi particolari pre-Stoppata & Stoppata ---- */
  function checkPreStoppataSpecials(room) {
    const match = room.match;
    const vars = room.settings.variants || {};
    const order = match.activeOrder;
    const isSix = Boolean((match.removedCards && match.removedCards.length === 4) || order.length === 6);

    const countRank = (cards, rank) => cards.filter((c) => c.rank === rank).length;
    const countFigures = (cards) => cards.filter((c) => c.rank >= 8).length;

    // 1. Ricchezza (4 Re) — precede Poverello; disattiva automaticamente a 6 giocatori
    if (vars.ricchezza && !isSix) {
      for (const pid of order) {
        if (countRank(match.hands[pid], 10) === 4) {
          return { type: 'ricchezza', title: 'Ricchezza! (4 Re)', winnerId: pid, paysMisera: true };
        }
      }
    }

    // 2. Poverello / Misera (0 figure)
    if (vars.poverello) {
      for (const pid of order) {
        if (countFigures(match.hands[pid]) === 0) {
          return { type: 'poverello', title: 'Poverello / Misera! (0 figure)', winnerId: pid, paysMisera: true };
        }
      }
    }

    // 3. Varianti di annullamento senza Re (non applicabili a 6 giocatori dove non ci sono Re)
    if (!isSix) {
      if (vars.cancelThreeTwosNoKing) {
        for (const pid of order) {
          const h = match.hands[pid];
          if (countRank(h, 2) >= 3 && countRank(h, 10) === 0) {
            return { type: 'cancel_3_twos', title: 'Stoppata annullata (3 Due senza Re)', winnerId: pid, paysMisera: false };
          }
        }
      }
      if (vars.cancelFourAcesNoKing) {
        for (const pid of order) {
          const h = match.hands[pid];
          if (countRank(h, 1) === 4 && countRank(h, 10) === 0) {
            return { type: 'cancel_4_aces', title: 'Stoppata annullata (4 Assi senza Re)', winnerId: pid, paysMisera: false };
          }
        }
      }
      if (vars.cancelThreeAcesNoKing) {
        for (const pid of order) {
          const h = match.hands[pid];
          if (countRank(h, 1) >= 3 && countRank(h, 10) === 0) {
            return { type: 'cancel_3_aces', title: 'Stoppata annullata (3 Assi senza Re)', winnerId: pid, paysMisera: false };
          }
        }
      }
    }

    return null;
  }

  function startStoppataOrSpecial(room) {
    const match = room.match;
    match.betting = null;
    match.phase = 'stoppata';

    const special = checkPreStoppataSpecials(room);
    if (special) {
      const winnerName = getPlayerName(room, special.winnerId);
      const rows = [];
      let totalCollected = 0;

      let winnerStakeCap = 0;
      let winnerCapped = false;

      if (special.paysMisera) {
        const fee = room.settings.misera;
        const winnerPlayer = getPlayerById(room, special.winnerId);
        winnerStakeCap = winnerPlayer ? winnerPlayer.chips : fee;
        const effectiveFee = Math.min(fee, winnerStakeCap);
        winnerCapped = effectiveFee < fee;
        for (const pid of match.activeOrder) {
          const p = getPlayerById(room, pid);
          if (pid === special.winnerId) continue;
          const paid = debitChips(room, pid, effectiveFee);
          totalCollected += paid;
          rows.push({
            playerId: pid,
            name: p.name,
            remainingCards: (match.hands[pid] || []).length,
            pairs: 0,
            rawOwed: fee,
            owed: effectiveFee,
            paid: paid,
            capped: paid < effectiveFee,
            winnerCapped: winnerCapped,
            winnerStakeCap: winnerStakeCap,
            strusht: false,
            hand: (match.hands[pid] || []).slice()
          });
        }
        creditChips(room, special.winnerId, totalCollected);
        const capNote = winnerCapped
          ? ` (tetto All-in vincitore: max ${winnerStakeCap} a giocatore)`
          : '';
        addLog(room, `${special.title} di ${winnerName}! Ogni altro giocatore versa la misera (${fee})${capNote}. Totale incassato: ${totalCollected}.`, 'gold');
      } else {
        for (const pid of match.activeOrder) {
          const p = getPlayerById(room, pid);
          rows.push({
            playerId: pid,
            name: p.name,
            remainingCards: (match.hands[pid] || []).length,
            pairs: 0,
            rawOwed: 0,
            owed: 0,
            paid: 0,
            capped: false,
            winnerCapped: false,
            winnerStakeCap: 0,
            strusht: false,
            hand: (match.hands[pid] || []).slice()
          });
        }
        addLog(room, `${special.title} dichiarata da ${winnerName}. Nessun pagamento.`, 'gold');
      }

      finalizeHandSummary(room, {
        outcomeType: special.type,
        title: special.title,
        subtitle: special.paysMisera
          ? `${winnerName} riceve la misera (${room.settings.misera}) da ogni altro giocatore (fino al saldo disponibile).${winnerCapped ? ` Tetto All-in attivo: avendo ${winnerStakeCap} fiches, ${winnerName} incassa al massimo ${winnerStakeCap} da ciascun avversario.` : ''}`
          : `Dichiarata da ${winnerName}: la Stoppata non viene giocata.`,
        winnerId: special.winnerId,
        winnerName: winnerName,
        winnerHand: (match.hands[special.winnerId] || []).slice(),
        totalCollected: totalCollected,
        rows: rows,
        stoppataDiMano: false
      });
      return;
    }

    // Inizio normale della Stoppata
    const allRanks = getInitialRanksInPlay(room);
    match.stoppata = {
      turnIndex: 0,
      sequenceOpen: true,
      currentRank: null,
      lastPlayedCards: [],
      lastPlayedBy: null,
      pile: [],
      turnPassCount: 0,
      totalMoves: 0,
      initialRanks: allRanks,
      exhaustedRanks: []
    };
    match.turnStartedAtMs = Date.now();

    const maxRank = allRanks[allRanks.length - 1];
    const kingNote = maxRank < 10 ? ` Carta massima attiva: ${RANK_LABELS[maxRank]}.` : '';
    addLog(room, `Inizia la Stoppata! È di mano ${getPlayerName(room, match.activeOrder[0])}.${kingNote}`, 'gold');
  }

  function getInitialRanksInPlay(room) {
    const present = {};
    for (const pid of room.match.activeOrder) {
      for (const c of room.match.hands[pid] || []) {
        present[c.rank] = true;
      }
    }
    return Object.keys(present).map(Number).sort((a, b) => a - b);
  }

  function getRemainingRanksInHands(room) {
    const present = {};
    for (const pid of room.match.activeOrder) {
      for (const c of room.match.hands[pid] || []) {
        present[c.rank] = true;
      }
    }
    return Object.keys(present).map(Number).sort((a, b) => a - b);
  }

  function getNextExpectedRank(currentRank, remainingRanks) {
    for (const r of remainingRanks) {
      if (r > currentRank) return r;
    }
    return null;
  }

  function getExhaustedRanks(room) {
    const initial = (room.match.stoppata && room.match.stoppata.initialRanks) || [];
    const remainingSet = {};
    for (const r of getRemainingRanksInHands(room)) remainingSet[r] = true;
    return initial.filter((r) => !remainingSet[r]);
  }

  function getLegalStoppataMoves(room, playerId) {
    const match = room.match;
    const s = match.stoppata;
    if (!s || match.phase !== 'stoppata') return null;

    const hand = match.hands[playerId] || [];
    const isSix = Boolean((match.removedCards && match.removedCards.length === 4) || match.activeOrder.length === 6);
    const vars = room.settings.variants || {};
    const remainingRanks = getRemainingRanksInHands(room);

    const byRank = {};
    for (const c of hand) {
      if (!byRank[c.rank]) byRank[c.rank] = [];
      byRank[c.rank].push(c);
    }
    const aces = byRank[1] || [];
    const kings = byRank[10] || [];

    const hasThreeAcesSpecial = Boolean(
      vars.playThreeAcesOutOfOrder && !isSix && aces.length >= 3 && kings.length === 0
    );

    if (s.sequenceOpen) {
      const fourOfAKindRanks = Object.keys(byRank)
        .map(Number)
        .filter((r) => byRank[r].length === 4)
        .sort((a, b) => a - b);
      return {
        isOpening: true,
        expectedRank: null,
        skippedRanks: [],
        allowAceContinuation: false,
        playableCardIds: hand.map((c) => c.id),
        canPlayAllAces: aces.length >= 2,
        aceCount: aces.length,
        fourOfAKindRanks: fourOfAKindRanks,
        canPlayThreeAcesOutOfOrder: false,
        canPass: false,
        remainingRanks: remainingRanks
      };
    }

    const nextRank = getNextExpectedRank(s.currentRank, remainingRanks);
    const skippedRanks = [];
    if (nextRank !== null && nextRank > s.currentRank + 1) {
      for (let r = s.currentRank + 1; r < nextRank; r++) skippedRanks.push(r);
    }
    const allowAceContinuation = s.currentRank === 1 && aces.length > 0;

    const playableCards = hand.filter((c) => {
      if (nextRank !== null && c.rank === nextRank) return true;
      if (allowAceContinuation && c.rank === 1) return true;
      return false;
    });

    const fourOfAKindRanks = [];
    if (nextRank !== null && (byRank[nextRank] || []).length === 4) {
      fourOfAKindRanks.push(nextRank);
    }
    if (allowAceContinuation && aces.length === 4 && !fourOfAKindRanks.includes(1)) {
      fourOfAKindRanks.push(1);
    }

    const canPlayAllAces = allowAceContinuation && aces.length >= 2;
    const canPlayThreeAcesOutOfOrder = hasThreeAcesSpecial && !allowAceContinuation && nextRank !== 1;

    return {
      isOpening: false,
      expectedRank: nextRank,
      skippedRanks: skippedRanks,
      allowAceContinuation: allowAceContinuation,
      playableCardIds: playableCards.map((c) => c.id),
      canPlayAllAces: canPlayAllAces,
      aceCount: aces.length,
      fourOfAKindRanks: fourOfAKindRanks,
      canPlayThreeAcesOutOfOrder: canPlayThreeAcesOutOfOrder,
      canPass: playableCards.length === 0 && !canPlayThreeAcesOutOfOrder,
      remainingRanks: remainingRanks
    };
  }

  function applyStoppataAction(room, playerId, action) {
    const match = room.match;
    const s = match.stoppata;
    if (!s || match.phase !== 'stoppata') {
      throw new Error('La Stoppata non è attiva.');
    }
    if (match.activeOrder[s.turnIndex] !== playerId) {
      throw new Error('Non è il tuo turno.');
    }

    const player = getPlayerById(room, playerId);
    const hand = match.hands[playerId] || [];
    const legal = getLegalStoppataMoves(room, playerId);
    const type = action && action.type;

    if (type === 'pass') {
      if (!legal.canPass) {
        throw new Error('Hai ancora carte giocabili: devi calare almeno una carta.');
      }
      s.turnPassCount += 1;
      const nextIdx = (s.turnIndex + 1) % match.activeOrder.length;
      s.turnIndex = nextIdx;
      match.turnStartedAtMs = Date.now();
      addLog(room, `${player.name} passa il turno.`, 'muted');
      return room;
    }

    let played = [];
    let keepSequenceState = false;

    if (type === 'play_card') {
      const cardId = action.cardId;
      if (!legal.playableCardIds.includes(cardId)) {
        throw new Error('Questa carta non è giocabile ora.');
      }
      const idx = hand.findIndex((c) => c.id === cardId);
      played = hand.splice(idx, 1);
      addLog(room, `${player.name} cala ${formatCard(played[0])}.`, 'info');
    } else if (type === 'play_all_aces') {
      if (!legal.canPlayAllAces) {
        throw new Error('Non puoi calare tutti gli Assi in questo momento.');
      }
      played = hand.filter((c) => c.rank === 1);
      match.hands[playerId] = hand.filter((c) => c.rank !== 1);
      addLog(room, `${player.name} cala tutti gli Assi (${played.length})!`, 'gold');
    } else if (type === 'play_four_of_a_kind') {
      const rank = Number(action.rank);
      if (!legal.fourOfAKindRanks.includes(rank)) {
        throw new Error('Non possiedi tutti e 4 i semi giocabili di questo valore.');
      }
      played = hand.filter((c) => c.rank === rank);
      match.hands[playerId] = hand.filter((c) => c.rank !== rank);
      addLog(room, `${player.name} cala tutti e 4 i ${RANK_LABELS[rank]}!`, 'gold');
    } else if (type === 'play_three_aces_special') {
      if (!legal.canPlayThreeAcesOutOfOrder) {
        throw new Error('Regola 3 Assi senza Re non disponibile.');
      }
      played = hand.filter((c) => c.rank === 1);
      match.hands[playerId] = hand.filter((c) => c.rank !== 1);
      // Mantiene la sequenza corrente invariata se era aperta su altro valore
      keepSequenceState = !s.sequenceOpen;
      addLog(room, `${player.name} cala ${played.length} Assi senza Re fuori sequenza!`, 'gold');
    } else {
      throw new Error('Azione Stoppata non valida.');
    }

    s.totalMoves += 1;
    for (const c of played) s.pile.push(c);
    s.lastPlayedCards = played.slice();
    s.lastPlayedBy = playerId;

    // Verifica immediata vittoria (0 carte in mano!)
    if ((match.hands[playerId] || []).length === 0) {
      const stoppataDiMano = (s.turnPassCount === 0 && playerId === match.activeOrder[0]);
      const fee = room.settings.misera;
      const winnerStakeCap = player.chips;
      let anyWinnerCapped = false;
      const rows = [];
      let totalCollected = 0;

      for (const pid of match.activeOrder) {
        if (pid === playerId) continue;
        const p = getPlayerById(room, pid);
        const remHand = match.hands[pid] || [];
        const remCount = remHand.length;
        const pairs = Math.floor(remCount / 2);
        const rawOwed = pairs * fee;
        const effectiveOwed = Math.min(rawOwed, winnerStakeCap);
        const winnerCapped = effectiveOwed < rawOwed;
        if (winnerCapped) anyWinnerCapped = true;
        const paid = debitChips(room, pid, effectiveOwed);
        const strusht = remCount % 2 === 1;
        totalCollected += paid;
        rows.push({
          playerId: pid,
          name: p.name,
          remainingCards: remCount,
          pairs: pairs,
          rawOwed: rawOwed,
          owed: effectiveOwed,
          paid: paid,
          capped: paid < effectiveOwed,
          winnerCapped: winnerCapped,
          winnerStakeCap: winnerStakeCap,
          strusht: strusht,
          hand: remHand.slice()
        });
      }
      creditChips(room, playerId, totalCollected);

      const title = stoppataDiMano ? 'Stoppata di Mano!' : 'Stoppata!';
      const capLogNote = anyWinnerCapped
        ? ` (tetto All-in vincitore: max ${winnerStakeCap} a giocatore)`
        : '';
      addLog(
        room,
        `${player.name} fa ${title} e incassa ${totalCollected} (1 misera ogni coppia di carte)${capLogNote}.`,
        'gold'
      );

      finalizeHandSummary(room, {
        outcomeType: stoppataDiMano ? 'stoppata_di_mano' : 'stoppata',
        title: title,
        subtitle: `${player.name} ha terminato tutte le carte${stoppataDiMano ? ' al primo turno (Stoppa filante!)' : ''}! Pagamento: 1 misera (${fee}) ogni coppia di carte rimaste.${anyWinnerCapped ? ` Tetto All-in attivo: avendo ${winnerStakeCap} fiches, ${player.name} incassa al massimo ${winnerStakeCap} da ciascun avversario.` : ''}`,
        winnerId: playerId,
        winnerName: player.name,
        winnerHand: [],
        totalCollected: totalCollected,
        rows: rows,
        stoppataDiMano: stoppataDiMano
      });
      return room;
    }

    // Aggiorna stato sequenza & valori esauriti
    s.exhaustedRanks = getExhaustedRanks(room);

    if (!keepSequenceState) {
      const playedRank = played[0].rank;
      const remainingRanks = getRemainingRanksInHands(room);
      const nextAfterPlayed = getNextExpectedRank(playedRank, remainingRanks);

      // Se non esiste più alcun valore superiore ancora presente nelle mani
      // (es. calato un Re, oppure calato un Cavallo quando non ci sono più Re),
      // la sequenza si chiude e lo stesso giocatore riapre subito!
      if (nextAfterPlayed === null) {
        s.sequenceOpen = true;
        s.currentRank = null;
        addLog(
          room,
          `${RANK_LABELS[playedRank]} chiude la sequenza! ${player.name} riapre con qualsiasi carta.`,
          'gold'
        );
      } else {
        s.sequenceOpen = false;
        s.currentRank = playedRank;
      }
    }

    match.turnStartedAtMs = Date.now();
    return room;
  }

  function finalizeHandSummary(room, summary) {
    const match = room.match;
    match.handSummary = summary;
    room.status = 'hand_summary';
    match.awaitingContinue = false;
    match.turnStartedAtMs = null;
    // Aggiorna delta finali della mano per ogni giocatore attivo
    summary.netDeltas = {};
    for (const p of room.players) {
      if (match.handStartChips && match.handStartChips[p.id] !== undefined) {
        summary.netDeltas[p.id] = p.chips - match.handStartChips[p.id];
      }
    }
    // Verifica quali giocatori resteranno eliminati dalla prossima mano
    summary.upcomingEliminatedIds = room.players
      .filter((p) => !p.eliminated && p.chips < room.settings.misera)
      .map((p) => p.id);
    summary.willFinishMatch = checkWillFinishAfterSummary(room);
  }

  function checkWillFinishAfterSummary(room) {
    const match = room.match;
    const m = room.settings.misera;
    const surviving = room.players.filter((p) => !p.eliminated && p.chips >= m);
    if (surviving.length < 3) return 'insufficient_players';

    const mode = room.settings.durationMode || 'rounds';
    if (mode === 'hands') {
      const targetHands = Math.max(1, Math.floor(Number(room.settings.totalHands) || 1));
      if (match.handNumber >= targetHands) return 'hands_completed';
      return null;
    }

    const done = match.dealersDoneThisRound.slice();
    if (!done.includes(match.dealerId)) done.push(match.dealerId);
    const allDone = surviving.every((p) => done.includes(p.id));
    if (allDone && match.roundNumber >= room.settings.totalRounds) {
      return 'rounds_completed';
    }
    return null;
  }

  /* ---- Avanzamento da Riepilogo Mano ---- */
  function advanceFromHandSummary(room, rng) {
    if (room.status !== 'hand_summary' || !room.match) return room;
    const match = room.match;
    const m = room.settings.misera;

    // Registra il mazziere appena concluso
    if (!match.dealersDoneThisRound.includes(match.dealerId)) {
      match.dealersDoneThisRound.push(match.dealerId);
    }

    // Elimina chi non può più pagare la misera
    for (const p of room.players) {
      if (!p.eliminated && p.chips < m) {
        p.eliminated = true;
      }
    }

    const surviving = room.players.filter((p) => !p.eliminated);
    if (surviving.length < 3) {
      room.status = 'finished';
      room.finishReason = 'insufficient_players';
      addLog(room, 'Partita conclusa: meno di 3 giocatori rimasti con la misera.', 'gold');
      return room;
    }

    const mode = room.settings.durationMode || 'rounds';
    const allDone = surviving.every((p) => match.dealersDoneThisRound.includes(p.id));

    if (mode === 'hands') {
      const targetHands = Math.max(1, Math.floor(Number(room.settings.totalHands) || 1));
      if (match.handNumber >= targetHands) {
        room.status = 'finished';
        room.finishReason = 'hands_completed';
        addLog(
          room,
          targetHands === 1 ? 'Partita conclusa dopo 1 mano!' : `Partita conclusa dopo ${targetHands} mani!`,
          'gold'
        );
        return room;
      }
      if (allDone) {
        match.roundNumber += 1;
        match.dealersDoneThisRound = [];
      }
    } else if (allDone) {
      if (match.roundNumber >= room.settings.totalRounds) {
        room.status = 'finished';
        room.finishReason = 'rounds_completed';
        addLog(room, `Partita conclusa dopo ${room.settings.totalRounds} giri completi!`, 'gold');
        return room;
      }
      match.roundNumber += 1;
      match.dealersDoneThisRound = [];
      addLog(room, `Inizia il giro ${match.roundNumber} di ${room.settings.totalRounds}!`, 'gold');
    }

    match.dealerId = getNextEligibleDealerId(room, match.dealerId);
    match.handNumber += 1;
    startNewHand(room, rng, false);
    return room;
  }

  function isBotReplacedPlayer(player) {
    return Boolean(player && (player.botReplaced || player.abandoned || player.disconnected));
  }

  function resetToLobby(room) {
    room.status = 'lobby';
    room.match = null;
    room.finishReason = null;
    // Rimuove eventuali giocatori abbandonati/disconnessi che non sono rientrati prima della fine partita
    room.players = (room.players || []).filter((p) => !isBotReplacedPlayer(p));
    const startChips = room.settings.startingChips || 100;
    room.players.forEach((p, idx) => {
      p.seatIndex = idx;
      p.chips = startChips;
      p.eliminated = false;
    });
    const hostStillPresent = room.players.some((p) => p.id === room.hostId && !p.isBot);
    if (!hostStillPresent) {
      const firstHuman = room.players.find((p) => !p.isBot);
      if (firstHuman) room.hostId = firstHuman.id;
    }
    if (room.players.length >= 3) {
      const check = validatePotSplit(
        room.settings.misera,
        room.players.length,
        room.settings.smallPotValue,
        room.settings.bigPotValue
      );
      if (!check.valid) {
        const split = computeDefaultPotSplit(room.settings.misera, room.players.length);
        room.settings.smallPotValue = split.smallPotValue;
        room.settings.bigPotValue = split.bigPotValue;
      }
    }
    return room;
  }

  function endMatchEarly(room) {
    if (!room) return room;
    room.status = 'finished';
    room.finishReason = 'ended_by_host';
    if (room.match) {
      room.match.awaitingContinue = false;
      room.match.lastResolution = null;
      room.match.turnStartedAtMs = null;
      addLog(room, 'Partita interrotta dall\'host.', 'gold');
    }
    return room;
  }

  function replacePlayerWithBot(room, playerId, reason, preferredNewHostId) {
    if (!room) return { replaced: false, transferredHostId: null, remainingHumans: 0 };
    if (room.status !== 'playing' && room.status !== 'hand_summary') {
      return { replaced: false, transferredHostId: room.hostId, remainingHumans: 0 };
    }
    const player = getPlayerById(room, playerId);
    if (!player || player.isBot) {
      const remaining = (room.players || []).filter((p) => !p.isBot).length;
      return { replaced: false, transferredHostId: room.hostId, remainingHumans: remaining };
    }

    const otherHumans = room.players.filter((p) => !p.isBot && p.id !== playerId);
    const cleanBaseName = (player.originalName || player.name || 'Giocatore').replace(/ \(Bot\)$/, '');
    const replaceReason = reason === 'disconnected' ? 'disconnected' : 'abandoned';

    // Mantiene player.id invariato per preservare tutte le mappe di room.match
    player.originalName = cleanBaseName;
    player.isBot = true;
    player.botReplaced = true;
    player.abandoned = replaceReason === 'abandoned';
    player.disconnected = replaceReason === 'disconnected';
    player.name = cleanBaseName + ' (Bot)';

    const actionPhrase = replaceReason === 'disconnected'
      ? 'si è disconnesso'
      : 'ha abbandonato';

    let newHost = null;
    if (room.hostId === playerId && otherHumans.length > 0) {
      newHost = otherHumans.find((p) => p.id === preferredNewHostId) || otherHumans[0];
      room.hostId = newHost.id;
    }

    if (newHost) {
      addLog(
        room,
        `${cleanBaseName} ${actionPhrase}: subentra un Bot finché non rientra. Nuovo host: ${newHost.name}.`,
        'warn'
      );
    } else {
      addLog(
        room,
        `${cleanBaseName} ${actionPhrase}: subentra un Bot finché non rientra.`,
        'warn'
      );
    }

    return { replaced: true, transferredHostId: room.hostId, remainingHumans: otherHumans.length };
  }

  function reclaimBotReplacedPlayer(room, playerId, fallbackName) {
    if (!room) return { reclaimed: false, becameHost: false };
    const player = getPlayerById(room, playerId);
    if (!player || !isBotReplacedPlayer(player)) {
      return { reclaimed: false, becameHost: false };
    }

    const restoredName = (
      player.originalName ||
      fallbackName ||
      (player.name || 'Giocatore').replace(/ \(Bot\)$/, '')
    ).trim() || 'Giocatore';

    player.isBot = false;
    player.botReplaced = false;
    player.abandoned = false;
    player.disconnected = false;
    player.name = restoredName;

    let becameHost = false;
    const currentHost = getPlayerById(room, room.hostId);
    if (!currentHost || currentHost.isBot) {
      room.hostId = playerId;
      becameHost = true;
    }

    if (
      room.status === 'playing' &&
      room.match &&
      !room.match.awaitingContinue &&
      getCurrentTurnPlayerId(room) === playerId
    ) {
      room.match.turnStartedAtMs = Date.now();
    }

    if (room.match && (room.status === 'playing' || room.status === 'hand_summary')) {
      addLog(
        room,
        `${restoredName} è rientrato in partita e riprende il controllo dal Bot!${becameHost ? ' Torna Host.' : ''}`,
        'gold'
      );
    }

    return { reclaimed: true, becameHost: becameHost };
  }

  function leavePlayerDuringMatch(room, playerId) {
    if (!room) return { removed: false, transferredHostId: null, remainingHumans: 0 };
    const player = getPlayerById(room, playerId);
    if (!player) return { removed: false, transferredHostId: room.hostId, remainingHumans: 0 };

    const otherHumans = room.players.filter((p) => !p.isBot && p.id !== playerId);

    if (room.status === 'lobby') {
      room.players = room.players.filter((p) => p.id !== playerId);
      room.players.forEach((p, idx) => { p.seatIndex = idx; });
      if (room.hostId === playerId && otherHumans.length > 0) {
        room.hostId = otherHumans[0].id;
      }
      if (room.players.length >= 3) {
        const split = computeDefaultPotSplit(room.settings.misera, room.players.length);
        room.settings.smallPotValue = split.smallPotValue;
        room.settings.bigPotValue = split.bigPotValue;
      }
      return { removed: true, transferredHostId: room.hostId, remainingHumans: otherHumans.length };
    }

    if (room.status === 'playing' || room.status === 'hand_summary') {
      const res = replacePlayerWithBot(room, playerId, 'abandoned');
      return { removed: false, transferredHostId: res.transferredHostId, remainingHumans: res.remainingHumans };
    }

    if (room.hostId === playerId && otherHumans.length > 0) {
      room.hostId = otherHumans[0].id;
    }
    return { removed: false, transferredHostId: room.hostId, remainingHumans: otherHumans.length };
  }

  function applyTurnTimeout(room, playerId) {
    if (!room || room.status !== 'playing' || !room.match || room.match.awaitingContinue) {
      return false;
    }
    if (getCurrentTurnPlayerId(room) !== playerId) return false;
    const player = getPlayerById(room, playerId);
    if (!player || player.isBot) return false;

    if (room.match.phase === 'punto_piccolo' || room.match.phase === 'punto_grosso') {
      const legal = getLegalBetActions(room, playerId);
      if (!legal) return false;
      const actionType = legal.canCheck ? 'check' : 'fold';
      addLog(
        room,
        `⏱ Tempo scaduto per ${player.name}: ${actionType === 'check' ? 'Passo automatico' : 'Lascia automatico'}.`,
        'warn'
      );
      applyBetAction(room, playerId, { type: actionType });
      return room;
    }

    if (room.match.phase === 'stoppata') {
      const action = decideBotAction(room, playerId);
      if (!action) return false;
      addLog(room, `⏱ Tempo scaduto per ${player.name}: mossa automatica.`, 'warn');
      applyStoppataAction(room, playerId, action);
      return room;
    }

    return false;
  }

  /* ---- IA Bot ---- */
  function decideBotAction(room, botId, rng) {
    const rand = rng || Math.random;
    const match = room.match;
    if (!match || room.status !== 'playing') return null;

    if (match.phase === 'punto_piccolo' || match.phase === 'punto_grosso') {
      const legal = getLegalBetActions(room, botId);
      if (!legal) return null;

      const cards = getActiveHandCardsForBetting(room, botId);
      const ev = evaluateBestGroup(cards);
      const potBase = match.betting.basePot;
      const strength =
        (ev.count === 3 ? 0.65 : ev.count === 2 ? 0.35 : 0.1) +
        (ev.points / 55) * 0.35;

      // Nessuna puntata aperta
      if (legal.canCheck) {
        if (legal.canBetOrRaise && strength >= 0.58 && rand() < 0.7) {
          const ideal = Math.max(1, Math.min(
            legal.maxTotal,
            Math.round(potBase * (strength >= 0.8 ? 0.5 : 0.3))
          ));
          if (ideal >= 1) return { type: 'bet', amount: ideal };
        }
        return { type: 'check' };
      }

      // C'è una puntata da affrontare
      const costRatio = legal.toCall / Math.max(1, legal.playerChips + legal.contributed);
      if (legal.canCall) {
        if (legal.canBetOrRaise && strength >= 0.86 && costRatio < 0.35 && rand() < 0.45) {
          const target = Math.min(legal.maxTotal, legal.currentBet + Math.max(2, Math.round(potBase * 0.25)));
          if (target > legal.currentBet) return { type: 'raise', amount: target };
        }
        if (strength >= 0.62 || (strength >= 0.46 && costRatio <= 0.3) || (ev.count === 3 && costRatio <= 0.65)) {
          return { type: 'call' };
        }
        if (legal.toCall <= Math.max(2, Math.round(potBase * 0.15)) && rand() < 0.35) {
          return { type: 'call' };
        }
        return { type: 'fold' };
      }

      // Short stack: può solo andare All-in o Fold
      if (legal.canAllInCall) {
        if (strength >= 0.68 || (ev.count === 3 && ev.points >= 38)) {
          return { type: 'all_in' };
        }
        return { type: 'fold' };
      }

      return { type: 'fold' };
    }

    if (match.phase === 'stoppata') {
      const legal = getLegalStoppataMoves(room, botId);
      if (!legal) return null;
      if (legal.canPass) return { type: 'pass' };

      // Priorità 1: cala 4 dello stesso valore (smaltisce più carte possibile)
      if (legal.fourOfAKindRanks.length > 0) {
        return { type: 'play_four_of_a_kind', rank: legal.fourOfAKindRanks[0] };
      }
      // Priorità 2: cala tutti gli Assi in apertura o continuazione su Asso
      if (legal.canPlayAllAces) {
        return { type: 'play_all_aces' };
      }
      // Priorità 3: 3+ Assi fuori sequenza se abilitati
      if (legal.canPlayThreeAcesOutOfOrder) {
        return { type: 'play_three_aces_special' };
      }

      const hand = match.hands[botId] || [];
      const playable = hand.filter((c) => legal.playableCardIds.includes(c.id));
      if (playable.length === 0) return { type: 'pass' };

      if (legal.isOpening) {
        // Preferisce aprire una catena continua più lunga possibile (oppure buttare un valore massimo per riaprire)
        const rankCounts = {};
        for (const c of hand) rankCounts[c.rank] = (rankCounts[c.rank] || 0) + 1;
        const maxRemaining = legal.remainingRanks[legal.remainingRanks.length - 1];

        let bestCard = playable[0];
        let bestScore = -999;
        for (const c of playable) {
          let score = 0;
          if (c.rank === maxRemaining && hand.length > 1) score += 20; // chiude e riapre subito
          if (c.rank === 1) score += 10 + (rankCounts[1] || 0) * 3;
          // Quanti step consecutivi ha in mano a partire da c.rank
          let chain = 0;
          for (let r = c.rank; r <= 10; r++) {
            if (rankCounts[r]) chain += 1;
            else break;
          }
          score += chain * 4;
          score += (rankCounts[c.rank] || 0) * 1.5;
          score -= c.rank * 0.1;
          if (score > bestScore) {
            bestScore = score;
            bestCard = c;
          }
        }
        return { type: 'play_card', cardId: bestCard.id };
      }

      // Se ci sono più carte dello stesso valore giocabili (es. due 5), gioca la prima
      return { type: 'play_card', cardId: playable[0].id };
    }

    return null;
  }

  function getStandings(room) {
    return room.players
      .slice()
      .sort((a, b) => {
        if (b.chips !== a.chips) return b.chips - a.chips;
        if (a.eliminated !== b.eliminated) return a.eliminated ? 1 : -1;
        return a.seatIndex - b.seatIndex;
      });
  }

  const StoppaGame = {
    SUITS,
    SUIT_LABELS,
    RANK_LABELS,
    RANK_SHORT,
    PRIMIERA_POINTS,
    DEAL_CONFIG,
    MIN_MISERA,
    MIN_STARTING_CHIPS_MULTIPLIER,
    computeDefaultPotSplit,
    validatePotSplit,
    createDefaultSettings,
    buildDeck,
    evaluateBestGroup,
    compareHands,
    createRoomState,
    startMatch,
    startNewHand,
    getCurrentTurnPlayerId,
    getLegalBetActions,
    applyBetAction,
    continueAfterResolution,
    checkPreStoppataSpecials,
    getRemainingRanksInHands,
    getNextExpectedRank,
    getExhaustedRanks,
    getLegalStoppataMoves,
    applyStoppataAction,
    advanceFromHandSummary,
    isBotReplacedPlayer,
    resetToLobby,
    endMatchEarly,
    replacePlayerWithBot,
    reclaimBotReplacedPlayer,
    leavePlayerDuringMatch,
    applyTurnTimeout,
    decideBotAction,
    getStandings,
    getPlayerById,
    getPlayerName,
    addLog,
    clone
  };

  global.StoppaGame = StoppaGame;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = StoppaGame;
  }
})(typeof window !== 'undefined' ? window : globalThis);
