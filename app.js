/* ============================================================================
   La Stoppa — Controller UI & Orchestrazione Partita (Zero-Build)
   Schermate: Home, Lobby, Tavolo (Fasi 2, 3, 4), Showdown, Riepilogo, Podio
   ============================================================================ */
(function () {
  'use strict';

  const Game = window.StoppaGame;
  const Cards = window.StoppaCards;
  const Sync = window.StoppaSync;

  const appEl = document.getElementById('app');
  const modalRoot = document.getElementById('modal-root');
  const toastRoot = document.getElementById('toast-root');

  const BOT_NAMES = ['Beppe', 'Carla', 'Gino', 'Marta', 'Nino', 'Lina'];
  const HEARTBEAT_INTERVAL_MS = 10000;
  const PRESENCE_CHECK_INTERVAL_MS = 3000;
  const DISCONNECT_TIMEOUT_MS = 25000;

  const state = {
    view: 'home', // 'home' | 'room'
    roomCode: '',
    room: null,
    localPlayerId: Sync.getOrCreatePlayerId(),
    nickname: Sync.getSavedNickname(),
    joinCodeInput: '',
    savedRoomCode: Sync.getSavedRoomCode(),
    connStatus: Sync.getConnectionStatus(),
    loading: false,
    isSubmittingMove: false,
    lobbySettingsQueue: Promise.resolve(),
    dirtyLobbyInputId: '',
    dirtyLobbyInputVal: '',
    errorMsg: '',
    betAmountDraft: null,
    stoppataSort: 'rank', // 'rank' | 'suit'
    showAccumulatedInPiccolo: false,
    activeModal: null, // null | 'rules' | 'standings'
    toastTimer: null,
    botTimer: null,
    botTimerKey: '',
    turnTimerInterval: null,
    turnTimerKey: '',
    turnTimerDeadlineMs: 0,
    turnTimerDurationMs: 0,
    turnTimerTriggeredKey: '',
    heartbeatInterval: null,
    presenceCheckInterval: null,
    presenceRoomCode: '',
    peerPresenceSeenAt: {},
    peerPresenceLastVal: {},
    disconnectInFlight: {},
    isReclaimingControl: false
  };

  /* ---- Helper sicurezza e rendering ---- */
  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function refreshIcons() {
    if (window.lucide && typeof window.lucide.createIcons === 'function') {
      try { window.lucide.createIcons(); } catch (e) {}
    }
  }

  function showToast(msg, tone) {
    if (state.toastTimer) clearTimeout(state.toastTimer);
    const colors = {
      ok: 'bg-emerald-950/95 border-amber-400/70 text-amber-100',
      error: 'bg-red-950/95 border-red-400/70 text-red-100',
      info: 'bg-slate-950/95 border-emerald-400/60 text-emerald-100'
    };
    toastRoot.innerHTML =
      `<div class="toast-anim rounded-full border px-4 py-2 text-xs font-semibold shadow-2xl whitespace-nowrap max-w-[90vw] truncate ${colors[tone] || colors.ok}">${esc(msg)}</div>`;
    state.toastTimer = setTimeout(() => {
      toastRoot.innerHTML = '';
    }, 2800);
  }

  function isHost() {
    return Boolean(state.room && state.room.hostId === state.localPlayerId);
  }

  function getLocalPlayer() {
    if (!state.room) return null;
    return Game.getPlayerById(state.room, state.localPlayerId);
  }

  function connectionBadgeHTML() {
    const map = {
      online: { dot: 'bg-emerald-400', label: 'Online' },
      local: { dot: 'bg-sky-400', label: 'Locale (Bot)' },
      syncing: { dot: 'bg-amber-400 animate-pulse', label: 'Sync' },
      offline: { dot: 'bg-red-400', label: 'Offline' }
    };
    const info = map[state.connStatus] || map.offline;
    return (
      `<span class="inline-flex items-center gap-1 rounded-full bg-black/30 border border-white/10 px-2 py-0.5 text-[10px] font-medium text-emerald-100/90">` +
      `<span class="h-1.5 w-1.5 rounded-full ${info.dot}"></span>${info.label}</span>`
    );
  }

  function sortCards(cards, mode) {
    const suitIdx = { denari: 0, coppe: 1, spade: 2, bastoni: 3 };
    const copy = (cards || []).slice();
    if (mode === 'suit') {
      copy.sort((a, b) => {
        if (suitIdx[a.suit] !== suitIdx[b.suit]) return suitIdx[a.suit] - suitIdx[b.suit];
        return Cards.PRIMIERA[b.rank] - Cards.PRIMIERA[a.rank];
      });
    } else {
      copy.sort((a, b) => {
        if (a.rank !== b.rank) return a.rank - b.rank;
        return suitIdx[a.suit] - suitIdx[b.suit];
      });
    }
    return copy;
  }

  /* ---- Orchestrazione Bot lato Host ---- */
  function clearBotTimer() {
    if (state.botTimer) {
      clearTimeout(state.botTimer);
      state.botTimer = null;
      state.botTimerKey = '';
    }
  }

  function scheduleBotTurnIfNeeded() {
    const room = state.room;
    if (!room || !isHost() || room.status !== 'playing' || !room.match) {
      clearBotTimer();
      return;
    }
    if (room.match.awaitingContinue) {
      clearBotTimer();
      return;
    }
    const turnPid = Game.getCurrentTurnPlayerId(room);
    if (!turnPid) {
      clearBotTimer();
      return;
    }
    const turnPlayer = Game.getPlayerById(room, turnPid);
    if (!turnPlayer || !turnPlayer.isBot) {
      clearBotTimer();
      return;
    }

    const key = `${room.roomCode}:${room.version}:${turnPid}`;
    if (state.botTimerKey === key) return;

    clearBotTimer();
    state.botTimerKey = key;

    const delay = room.match.phase === 'stoppata' ? 450 : 600;
    const isTemporaryBot = Game.isBotReplacedPlayer(turnPlayer);
    state.botTimer = setTimeout(async () => {
      state.botTimer = null;
      state.botTimerKey = '';
      if (!state.room || !isHost()) return;
      try {
        const mutateOpts = isTemporaryBot ? undefined : { fast: true, baseState: state.room };
        await Sync.mutateRoom(state.roomCode, (cur) => {
          if (cur.status !== 'playing' || !cur.match || cur.match.awaitingContinue) return false;
          const activePid = Game.getCurrentTurnPlayerId(cur);
          if (activePid !== turnPid) return false;
          const p = Game.getPlayerById(cur, activePid);
          if (!p || !p.isBot) return false;
          const action = Game.decideBotAction(cur, activePid);
          if (!action) return false;
          if (cur.match.phase === 'punto_piccolo' || cur.match.phase === 'punto_grosso') {
            Game.applyBetAction(cur, activePid, action);
          } else if (cur.match.phase === 'stoppata') {
            Game.applyStoppataAction(cur, activePid, action);
          }
          return cur;
        }, mutateOpts);
      } catch (err) {
        console.warn('[Bot] Errore mossa bot:', err);
      }
    }, delay);
  }

  /* ---- Presenza, disconnessione automatica & rientro dal Bot ---- */
  function isActiveOnlineMatch(room) {
    return Boolean(
      room &&
      !room.isLocal &&
      (room.status === 'playing' || room.status === 'hand_summary')
    );
  }

  function clearPresenceTimers(resetTracking) {
    if (state.heartbeatInterval) {
      clearInterval(state.heartbeatInterval);
      state.heartbeatInterval = null;
    }
    if (state.presenceCheckInterval) {
      clearInterval(state.presenceCheckInterval);
      state.presenceCheckInterval = null;
    }
    if (resetTracking) {
      state.presenceRoomCode = '';
      state.peerPresenceSeenAt = {};
      state.peerPresenceLastVal = {};
      state.disconnectInFlight = {};
      state.isReclaimingControl = false;
    }
  }

  function recordPeerPresence(presenceMap, roomData) {
    const room = roomData || state.room;
    if (!isActiveOnlineMatch(room)) return;
    const now = Date.now();
    const map = presenceMap && typeof presenceMap === 'object' ? presenceMap : {};

    for (const p of room.players || []) {
      if (p.id === state.localPlayerId) continue;
      if (p.isBot) {
        delete state.peerPresenceSeenAt[p.id];
        delete state.peerPresenceLastVal[p.id];
        continue;
      }
      const rawVal = map[p.id];
      const val = rawVal != null ? Number(rawVal) : null;
      if (val === 0) {
        state.peerPresenceLastVal[p.id] = 0;
        state.peerPresenceSeenAt[p.id] = 0;
      } else if (val !== null && Number.isFinite(val) && val > 0) {
        if (state.peerPresenceLastVal[p.id] !== val) {
          state.peerPresenceLastVal[p.id] = val;
          state.peerPresenceSeenAt[p.id] = now;
        }
      } else if (state.peerPresenceSeenAt[p.id] == null) {
        state.peerPresenceSeenAt[p.id] = now;
      }
    }
  }

  function sendOwnHeartbeat(forceValue) {
    if (state.view !== 'room' || !state.roomCode || !isActiveOnlineMatch(state.room)) return;
    const me = getLocalPlayer();
    if (!me) return;
    if (forceValue === 0) {
      if (!me.isBot) {
        Sync.sendPresenceHeartbeat(state.roomCode, state.localPlayerId, 0);
      }
      return;
    }
    if (me.isBot || !navigator.onLine || document.visibilityState !== 'visible') return;
    Sync.sendPresenceHeartbeat(state.roomCode, state.localPlayerId, Date.now());
  }

  async function reclaimLocalPlayerControl() {
    if (state.isReclaimingControl) return;
    if (state.view !== 'room' || !state.roomCode || !isActiveOnlineMatch(state.room)) return;
    if (!navigator.onLine || document.visibilityState !== 'visible') return;
    const me = getLocalPlayer();
    if (!me || !me.isBot || !Game.isBotReplacedPlayer(me)) return;

    state.isReclaimingControl = true;
    try {
      let reclaimed = false;
      await Sync.mutateRoom(state.roomCode, (cur) => {
        if (cur.status !== 'playing' && cur.status !== 'hand_summary') return false;
        const res = Game.reclaimBotReplacedPlayer(cur, state.localPlayerId, state.nickname);
        if (!res.reclaimed) return false;
        cur.presence = Object.assign({}, cur.presence || {}, { [state.localPlayerId]: Date.now() });
        reclaimed = true;
        return cur;
      });
      if (reclaimed) {
        showToast('Sei rientrato in partita: hai ripreso il controllo dal Bot!', 'ok');
      }
    } catch (err) {
      console.warn('[Presence] Errore ripresa controllo dal Bot:', err);
    } finally {
      state.isReclaimingControl = false;
    }
  }

  async function checkDisconnectedPlayers() {
    const room = state.room;
    if (state.view !== 'room' || !state.roomCode || !isActiveOnlineMatch(room)) {
      clearPresenceTimers(false);
      return;
    }
    if (!navigator.onLine || document.visibilityState !== 'visible') return;
    const me = getLocalPlayer();
    if (!me || me.isBot) return;

    const now = Date.now();
    const amHost = isHost();
    let targets = [];
    let hostStaggerMs = 0;

    if (amHost) {
      targets = (room.players || []).filter((p) => !p.isBot && p.id !== state.localPlayerId);
    } else {
      const hostPlayer = Game.getPlayerById(room, room.hostId);
      if (hostPlayer && !hostPlayer.isBot && hostPlayer.id !== state.localPlayerId) {
        const activeNonHostHumans = (room.players || [])
          .filter((p) => !p.isBot && p.id !== room.hostId)
          .sort((a, b) => a.seatIndex - b.seatIndex);
        const myRank = Math.max(0, activeNonHostHumans.findIndex((p) => p.id === state.localPlayerId));
        hostStaggerMs = myRank * 3000;
        targets = [hostPlayer];
      }
    }

    for (const target of targets) {
      const seenAt = state.peerPresenceSeenAt[target.id];
      if (seenAt == null) {
        state.peerPresenceSeenAt[target.id] = now;
        continue;
      }

      const explicitUnload = seenAt === 0;
      const threshold = explicitUnload ? hostStaggerMs : (DISCONNECT_TIMEOUT_MS + hostStaggerMs);
      const elapsed = explicitUnload ? (hostStaggerMs + 1) : (now - seenAt);
      if (elapsed < threshold) continue;

      const lastAttempt = state.disconnectInFlight[target.id] || 0;
      if (now - lastAttempt < 6000) continue;
      state.disconnectInFlight[target.id] = now;

      const expectedLastVal = state.peerPresenceLastVal[target.id];
      const preferredNewHostId = target.id === room.hostId ? state.localPlayerId : null;

      try {
        await Sync.mutateRoom(state.roomCode, (cur) => {
          if (cur.status !== 'playing' && cur.status !== 'hand_summary') return false;
          const p = Game.getPlayerById(cur, target.id);
          if (!p || p.isBot) return false;
          const serverPresence = cur.presence && cur.presence[target.id] != null
            ? Number(cur.presence[target.id])
            : null;
          if (serverPresence !== null && serverPresence > 0 && serverPresence !== expectedLastVal) {
            // Il giocatore ha appena inviato un battito valido sul server
            return false;
          }
          const res = Game.replacePlayerWithBot(cur, target.id, 'disconnected', preferredNewHostId);
          return res.replaced ? cur : false;
        });
      } catch (err) {
        console.warn('[Presence] Errore sostituzione Bot per disconnessione:', err);
      }
    }
  }

  function syncPresenceMonitoring() {
    const room = state.room;
    if (state.view !== 'room' || !state.roomCode || !isActiveOnlineMatch(room)) {
      clearPresenceTimers(true);
      return;
    }

    if (state.presenceRoomCode !== state.roomCode) {
      clearPresenceTimers(true);
      state.presenceRoomCode = state.roomCode;
    }

    recordPeerPresence(Sync.getLatestPresence(), room);

    if (!state.heartbeatInterval) {
      sendOwnHeartbeat();
      state.heartbeatInterval = setInterval(() => sendOwnHeartbeat(), HEARTBEAT_INTERVAL_MS);
    }
    if (!state.presenceCheckInterval) {
      state.presenceCheckInterval = setInterval(() => checkDisconnectedPlayers(), PRESENCE_CHECK_INTERVAL_MS);
    }
  }

  /* ---- Timer di turno sincronizzato ---- */
  function getTurnTimerSeconds(room) {
    if (!room || !room.settings || room.settings.turnTimerSeconds == null) return 60;
    const val = Math.floor(Number(room.settings.turnTimerSeconds));
    if (!Number.isFinite(val) || val <= 0) return 0;
    return val;
  }

  function clearTurnTimer() {
    if (state.turnTimerInterval) {
      clearInterval(state.turnTimerInterval);
      state.turnTimerInterval = null;
    }
    state.turnTimerKey = '';
    state.turnTimerDeadlineMs = 0;
    state.turnTimerDurationMs = 0;
    state.turnTimerTriggeredKey = '';
  }

  function getTurnTimerSnapshot() {
    const room = state.room;
    if (!room || room.status !== 'playing' || !room.match || room.match.awaitingContinue) return null;
    const secs = getTurnTimerSeconds(room);
    if (!secs) return null;
    const turnPid = Game.getCurrentTurnPlayerId(room);
    const turnPlayer = turnPid ? Game.getPlayerById(room, turnPid) : null;
    if (!turnPid || !turnPlayer || turnPlayer.isBot) return null;

    const key = `${room.roomCode}:${room.version}:${turnPid}`;
    const durationMs = secs * 1000;
    const remainingMs = state.turnTimerKey === key
      ? Math.max(0, state.turnTimerDeadlineMs - Date.now())
      : durationMs;
    const remainingSec = Math.ceil(remainingMs / 1000);
    const pct = durationMs > 0
      ? Math.max(0, Math.min(100, (remainingMs / durationMs) * 100))
      : 0;
    const warnSec = Math.min(20, Math.max(12, Math.round(secs * 0.4)));
    const tier = remainingSec <= 10 ? 'danger' : remainingSec <= warnSec ? 'warn' : 'ok';
    const barColor = tier === 'danger'
      ? 'bg-red-500 animate-pulse'
      : tier === 'warn'
        ? 'bg-amber-400'
        : 'bg-emerald-400';
    const pillTone = tier === 'danger'
      ? 'border-red-400/80 bg-red-950/85 text-red-200 animate-pulse'
      : tier === 'warn'
        ? 'border-amber-400/65 bg-amber-950/70 text-amber-200'
        : 'border-emerald-400/45 bg-black/40 text-emerald-100';

    return {
      key,
      secs,
      durationMs,
      remainingMs,
      remainingSec,
      pct,
      tier,
      barColor,
      pillTone
    };
  }

  function updateTurnTimerUI() {
    const snap = getTurnTimerSnapshot();
    if (!snap) return;

    const textLabel = snap.remainingMs <= 0 ? '⏱ 0s' : `⏱ ${snap.remainingSec}s`;
    document.querySelectorAll('[data-turn-timer-text]').forEach((el) => {
      el.textContent = textLabel;
    });
    document.querySelectorAll('[data-turn-timer-bar]').forEach((el) => {
      el.style.width = `${snap.pct}%`;
      el.className = `h-full rounded-full transition-[width] duration-200 ease-linear ${snap.barColor}`;
    });
    document.querySelectorAll('[data-turn-timer-pill]').forEach((el) => {
      const sizeCls = el.getAttribute('data-timer-size') === 'xs'
        ? 'px-1.5 py-0.5 text-[9px]'
        : 'px-2 py-0.5 text-[10px]';
      el.className = `inline-flex items-center gap-1 rounded-full border font-black tabular-nums ${sizeCls} ${snap.pillTone}`;
    });
  }

  function tickTurnTimer() {
    const room = state.room;
    if (!room || room.status !== 'playing' || !room.match || room.match.awaitingContinue) {
      clearTurnTimer();
      return;
    }
    const secs = getTurnTimerSeconds(room);
    const turnPid = Game.getCurrentTurnPlayerId(room);
    const turnPlayer = turnPid ? Game.getPlayerById(room, turnPid) : null;
    if (!secs || !turnPid || !turnPlayer || turnPlayer.isBot) {
      clearTurnTimer();
      return;
    }

    updateTurnTimerUI();

    const diffMs = state.turnTimerDeadlineMs - Date.now();
    let graceMs = -4000; // non-host fallback (+4s)
    if (turnPid === state.localPlayerId) {
      graceMs = 0; // active player triggers immediately at 0s
    } else if (isHost()) {
      graceMs = -2000; // host fallback (+2s)
    }

    if (diffMs <= graceMs && state.turnTimerTriggeredKey !== state.turnTimerKey) {
      state.turnTimerTriggeredKey = state.turnTimerKey;
      const expectedVersion = room.version;
      const targetPid = turnPid;
      Sync.mutateRoom(state.roomCode, (cur) => {
        if (cur.status !== 'playing' || !cur.match || cur.match.awaitingContinue) return false;
        if (cur.version !== expectedVersion) return false;
        if (Game.getCurrentTurnPlayerId(cur) !== targetPid) return false;
        const res = Game.applyTurnTimeout(cur, targetPid);
        return res || false;
      }).catch((err) => {
        console.warn('[Timer] Errore timeout mossa:', err);
      });
    }
  }

  function syncTurnTimer() {
    const room = state.room;
    if (!room || room.status !== 'playing' || !room.match || room.match.awaitingContinue) {
      clearTurnTimer();
      return;
    }
    const secs = getTurnTimerSeconds(room);
    const turnPid = Game.getCurrentTurnPlayerId(room);
    const turnPlayer = turnPid ? Game.getPlayerById(room, turnPid) : null;
    if (!secs || !turnPid || !turnPlayer || turnPlayer.isBot) {
      clearTurnTimer();
      return;
    }

    const key = `${room.roomCode}:${room.version}:${turnPid}`;
    if (state.turnTimerKey !== key) {
      const durationMs = secs * 1000;
      const startedAt = Number(room.match.turnStartedAtMs || 0);
      const elapsedFromDoc = startedAt > 0 ? Math.max(0, Date.now() - startedAt) : 0;
      // Assorbe piccoli scarti di orologio sui turni appena ricevuti; riallinea se si rientra a metà turno
      const remainingMs = elapsedFromDoc > 3000
        ? Math.max(0, durationMs - elapsedFromDoc)
        : durationMs;
      state.turnTimerKey = key;
      state.turnTimerDurationMs = durationMs;
      state.turnTimerDeadlineMs = Date.now() + remainingMs;
      state.turnTimerTriggeredKey = '';
    }

    if (!state.turnTimerInterval) {
      state.turnTimerInterval = setInterval(tickTurnTimer, 250);
    }
    updateTurnTimerUI();
  }

  function renderTurnTimerHTML(variant) {
    const snap = getTurnTimerSnapshot();
    if (!snap) return '';
    const mode = variant || 'center';
    const textLabel = snap.remainingMs <= 0 ? '⏱ 0s' : `⏱ ${snap.remainingSec}s`;

    if (mode === 'local') {
      const label = state.room && state.room.match && state.room.match.phase === 'stoppata'
        ? 'Tempo per calare'
        : 'Tempo per puntare';
      return `
        <div class="w-full rounded-2xl border border-white/10 bg-black/30 px-3 py-2 space-y-1.5">
          <div class="flex items-center justify-between gap-2">
            <span class="text-[10px] font-bold uppercase tracking-wider text-emerald-200/85">${label}</span>
            <span data-turn-timer-pill class="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-black tabular-nums ${snap.pillTone}">
              <span data-turn-timer-text>${textLabel}</span>
            </span>
          </div>
          <div class="h-2.5 w-full overflow-hidden rounded-full bg-black/55 border border-white/10">
            <div data-turn-timer-bar class="h-full rounded-full transition-[width] duration-200 ease-linear ${snap.barColor}" style="width: ${snap.pct}%"></div>
          </div>
        </div>
      `;
    }

    if (mode === 'opponent') {
      return `
        <div class="w-full pt-0.5 space-y-1">
          <div class="flex items-center justify-end">
            <span data-turn-timer-pill data-timer-size="xs" class="inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[9px] font-black tabular-nums ${snap.pillTone}">
              <span data-turn-timer-text>${textLabel}</span>
            </span>
          </div>
          <div class="h-1.5 w-full overflow-hidden rounded-full bg-black/55 border border-white/10">
            <div data-turn-timer-bar class="h-full rounded-full transition-[width] duration-200 ease-linear ${snap.barColor}" style="width: ${snap.pct}%"></div>
          </div>
        </div>
      `;
    }

    return `
      <div class="mx-auto flex w-full max-w-[260px] flex-col items-center gap-1 pt-0.5">
        <span data-turn-timer-pill class="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-black tabular-nums ${snap.pillTone}">
          <span data-turn-timer-text>${textLabel}</span>
        </span>
        <div class="h-2 w-full overflow-hidden rounded-full bg-black/50 border border-white/10">
          <div data-turn-timer-bar class="h-full rounded-full transition-[width] duration-200 ease-linear ${snap.barColor}" style="width: ${snap.pct}%"></div>
        </div>
      </div>
    `;
  }

  /* ---- Azioni Stanza ---- */
  function attachRoomListener(code) {
    Sync.subscribeRoom(
      code,
      (data) => {
        state.room = data;
        state.roomCode = code;
        state.view = 'room';
        state.errorMsg = '';
        if (data && data.updatedBy && data.updatedBy !== state.localPlayerId) {
          state.peerPresenceSeenAt[data.updatedBy] = Date.now();
        }
        // Aggiorna draft puntata se cambia turno/fase
        if (data.status === 'playing' && data.match && (data.match.phase === 'punto_piccolo' || data.match.phase === 'punto_grosso')) {
          const legal = Game.getLegalBetActions(data, state.localPlayerId);
          if (legal && Game.getCurrentTurnPlayerId(data) === state.localPlayerId) {
            const minVal = legal.minRaiseTo;
            if (state.betAmountDraft === null || state.betAmountDraft < minVal || state.betAmountDraft > legal.maxTotal) {
              state.betAmountDraft = Math.min(legal.maxTotal, Math.max(minVal, legal.isOpening ? Math.min(data.settings.misera, legal.maxTotal) : minVal));
            }
          } else {
            state.betAmountDraft = null;
          }
        } else {
          state.betAmountDraft = null;
        }
        render();
        scheduleBotTurnIfNeeded();
        syncTurnTimer();
        syncPresenceMonitoring();
        reclaimLocalPlayerControl();
      },
      (err) => {
        showToast(err.message || 'Errore connessione stanza', 'error');
      },
      (presenceMap, rawData) => {
        recordPeerPresence(presenceMap, rawData || state.room);
      }
    );
  }

  async function handleCreateRoom() {
    const nick = (document.getElementById('inp-nick')?.value || state.nickname).trim();
    if (!nick) {
      state.errorMsg = 'Inserisci il tuo nickname prima di creare una partita.';
      render();
      return;
    }
    state.nickname = nick;
    state.loading = true;
    state.errorMsg = '';
    render();
    try {
      const res = await Sync.createRoom(nick);
      state.roomCode = res.roomCode;
      state.room = res.state;
      state.savedRoomCode = res.roomCode;
      state.view = 'room';
      attachRoomListener(res.roomCode);
      showToast(`Stanza ${res.roomCode} creata!`, 'ok');
    } catch (err) {
      state.errorMsg = err.message || 'Errore nella creazione della stanza.';
    } finally {
      state.loading = false;
      render();
    }
  }

  async function handleJoinRoom(codeOverride) {
    const nick = (document.getElementById('inp-nick')?.value || state.nickname).trim();
    const rawCode = codeOverride || document.getElementById('inp-code')?.value || state.joinCodeInput;
    const cleanCode = Sync.sanitizeRoomCode(rawCode);
    if (!nick) {
      state.errorMsg = 'Inserisci il tuo nickname per entrare nella stanza.';
      render();
      return;
    }
    if (!Sync.isValidRoomCode(cleanCode)) {
      state.errorMsg = 'Codice stanza non valido (es. STOP-4K9P).';
      render();
      return;
    }
    state.nickname = nick;
    state.joinCodeInput = cleanCode;
    state.loading = true;
    state.errorMsg = '';
    render();
    try {
      const res = await Sync.joinRoom(cleanCode, nick);
      state.roomCode = res.roomCode;
      state.room = res.state;
      state.savedRoomCode = res.roomCode;
      state.view = 'room';
      attachRoomListener(res.roomCode);
      showToast(`Connesso a ${res.roomCode}!`, 'ok');
    } catch (err) {
      state.errorMsg = err.message || 'Impossibile entrare nella stanza.';
    } finally {
      state.loading = false;
      render();
    }
  }

  function handleLeaveRoom(options) {
    const keepSavedCode = Boolean(options && options.keepSavedCode);
    clearBotTimer();
    clearTurnTimer();
    clearPresenceTimers(true);
    Sync.unsubscribeRoom();
    if (!keepSavedCode) {
      Sync.saveRoomCode('');
      state.savedRoomCode = '';
    } else {
      state.savedRoomCode = Sync.getSavedRoomCode();
    }
    Sync.updateUrlRoomParam('');
    state.room = null;
    state.roomCode = '';
    state.view = 'home';
    state.isSubmittingMove = false;
    state.dirtyLobbyInputId = '';
    state.dirtyLobbyInputVal = '';
    state.activeModal = null;
    state.errorMsg = '';
    render();
  }

  async function handleStartLocalBotRoom() {
    const nick = (document.getElementById('inp-nick')?.value || state.nickname).trim() || 'Giocatore';
    state.nickname = nick;
    state.errorMsg = '';
    const res = Sync.createLocalRoom(nick, 3);
    state.roomCode = res.roomCode;
    state.room = res.state;
    state.view = 'room';
    attachRoomListener(res.roomCode);
    showToast('Modalità prova offline pronta! Puoi avviare subito.', 'ok');
    render();
  }

  async function handleShareAppLink() {
    const res = await Sync.shareAppLink();
    if (res.ok) {
      if (res.method === 'share') showToast('Link del gioco condiviso!', 'ok');
      else showToast('Link del gioco copiato negli appunti!', 'ok');
    } else if (res.method !== 'cancelled') {
      showToast('Impossibile copiare automaticamente il link.', 'error');
    }
  }

  async function handleCopyRoomCode() {
    if (!state.roomCode) return;
    const res = await Sync.copyText(state.roomCode);
    if (res.ok) showToast(`Codice ${state.roomCode} copiato!`, 'ok');
    else showToast('Impossibile copiare il codice.', 'error');
  }

  async function handleShareLink() {
    if (!state.roomCode) return;
    if (state.room && state.room.isLocal) {
      showToast('Modalità offline: per invitare amici configura Firebase.', 'info');
      return;
    }
    const res = await Sync.shareRoomLink(state.roomCode);
    if (res.ok) {
      if (res.method === 'share') showToast('Link stanza condiviso!', 'ok');
      else showToast('Link copiato negli appunti!', 'ok');
    } else if (res.method !== 'cancelled') {
      showToast('Impossibile copiare automaticamente il link.', 'error');
    }
  }

  /* ---- Azioni Host in Lobby ---- */
  async function handleAddBot() {
    if (!isHost()) return;
    try {
      await Sync.mutateRoom(state.roomCode, (cur) => {
        if (cur.status !== 'lobby' || cur.players.length >= 6) return false;
        const used = cur.players.map((p) => p.name);
        const name = BOT_NAMES.find((n) => !used.includes('Bot ' + n)) || ('Bot ' + (cur.players.length + 1));
        cur.players.push({
          id: 'bot_' + Math.random().toString(36).slice(2, 9),
          name: 'Bot ' + name,
          isBot: true,
          seatIndex: cur.players.length,
          chips: cur.settings.startingChips || 100,
          eliminated: false
        });
        if (cur.players.length >= 3) {
          const split = Game.computeDefaultPotSplit(cur.settings.misera, cur.players.length);
          cur.settings.smallPotValue = split.smallPotValue;
          cur.settings.bigPotValue = split.bigPotValue;
        }
        return cur;
      });
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function handleRemovePlayer(pid) {
    if (!isHost()) return;
    try {
      await Sync.mutateRoom(state.roomCode, (cur) => {
        if (cur.status !== 'lobby' || pid === cur.hostId) return false;
        cur.players = cur.players.filter((p) => p.id !== pid);
        cur.players.forEach((p, idx) => { p.seatIndex = idx; });
        if (cur.players.length >= 3) {
          const split = Game.computeDefaultPotSplit(cur.settings.misera, cur.players.length);
          cur.settings.smallPotValue = split.smallPotValue;
          cur.settings.bigPotValue = split.bigPotValue;
        }
        return cur;
      });
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function updateLobbySettings(patchFn) {
    if (!isHost()) return Promise.resolve();
    const nextTask = state.lobbySettingsQueue.then(async () => {
      if (!isHost() || !state.roomCode) return;
      try {
        await Sync.mutateRoom(state.roomCode, (cur) => {
          if (cur.status !== 'lobby') return false;
          patchFn(cur);
          return cur;
        });
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
    state.lobbySettingsQueue = nextTask.catch(() => {});
    return nextTask;
  }

  async function handleStartMatch() {
    if (!isHost() || state.isSubmittingMove) return;
    state.isSubmittingMove = true;
    try {
      const active = document.activeElement;
      if (active && /^set-(chips|misera|small-pot|big-pot)$/.test(active.id)) {
        active.blur();
      }
      await state.lobbySettingsQueue;
      if (!state.room || state.room.status !== 'lobby') return;
      const s = state.room.settings;
      const minMult = Game.MIN_STARTING_CHIPS_MULTIPLIER || 10;
      const minStartChips = s.misera * minMult;
      if (s.startingChips < minStartChips) {
        showToast(`Il budget iniziale deve essere almeno ${minMult}× la misera (min. ${minStartChips}).`, 'error');
        return;
      }
      const potCheck = Game.validatePotSplit(s.misera, state.room.players.length, s.smallPotValue, s.bigPotValue);
      if (!potCheck.valid) {
        showToast(potCheck.error, 'error');
        return;
      }
      await Sync.mutateRoom(state.roomCode, (cur) => {
        if (cur.status !== 'lobby') return false;
        Game.startMatch(cur);
        return cur;
      });
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      state.isSubmittingMove = false;
    }
  }

  /* ---- Azioni di Gioco ---- */
  async function handleBetAction(action) {
    if (state.isSubmittingMove) return;
    state.isSubmittingMove = true;
    try {
      await Sync.mutateRoom(state.roomCode, (cur) => {
        Game.applyBetAction(cur, state.localPlayerId, action);
        return cur;
      }, { fast: true, baseState: state.room });
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      state.isSubmittingMove = false;
    }
  }

  async function handleContinueShowdown() {
    if (state.isSubmittingMove) return;
    state.isSubmittingMove = true;
    const btn = document.getElementById('btn-continue-showdown');
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Attendere...';
    }
    try {
      await Sync.mutateRoom(state.roomCode, (cur) => {
        if (!cur.match || !cur.match.awaitingContinue) return false;
        Game.continueAfterResolution(cur);
        return cur;
      });
    } catch (err) {
      if (btn && btn.isConnected) {
        btn.disabled = false;
        btn.textContent = 'Continua';
      }
      showToast(err.message, 'error');
    } finally {
      state.isSubmittingMove = false;
    }
  }

  async function handleStoppataAction(action) {
    if (state.isSubmittingMove) return;
    state.isSubmittingMove = true;
    try {
      await Sync.mutateRoom(state.roomCode, (cur) => {
        Game.applyStoppataAction(cur, state.localPlayerId, action);
        return cur;
      }, { fast: true, baseState: state.room });
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      state.isSubmittingMove = false;
    }
  }

  async function handleNextHand() {
    if (!isHost() || state.isSubmittingMove) return;
    state.isSubmittingMove = true;
    try {
      await Sync.mutateRoom(state.roomCode, (cur) => {
        if (cur.status !== 'hand_summary') return false;
        Game.advanceFromHandSummary(cur);
        return cur;
      }, { fast: true, baseState: state.room });
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      state.isSubmittingMove = false;
    }
  }

  function formatMatchProgress(room) {
    const match = room.match;
    const s = room.settings || {};
    if ((s.durationMode || 'rounds') === 'hands') {
      const target = Math.max(1, Math.floor(Number(s.totalHands) || 1));
      return `Mano ${match.handNumber}/${target}`;
    }
    return `Giro ${match.roundNumber}/${s.totalRounds} · Mano ${match.handNumber}`;
  }

  async function handleBackToLobby() {
    if (!isHost() || state.isSubmittingMove) return;
    state.isSubmittingMove = true;
    try {
      await Sync.mutateRoom(state.roomCode, (cur) => {
        Game.resetToLobby(cur);
        return cur;
      }, { fast: true, baseState: state.room });
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      state.isSubmittingMove = false;
    }
  }

  async function handleEndMatchEarly() {
    if (!isHost() || state.isSubmittingMove) return;
    state.activeModal = null;
    state.isSubmittingMove = true;
    try {
      await Sync.mutateRoom(state.roomCode, (cur) => {
        Game.endMatchEarly(cur);
        return cur;
      });
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      state.isSubmittingMove = false;
    }
  }

  async function handleAbortToLobby() {
    if (!isHost() || state.isSubmittingMove) return;
    state.activeModal = null;
    state.isSubmittingMove = true;
    try {
      await Sync.mutateRoom(state.roomCode, (cur) => {
        Game.resetToLobby(cur);
        return cur;
      });
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      state.isSubmittingMove = false;
    }
  }

  async function handleAbandonMatch() {
    if (state.isSubmittingMove) return;
    state.activeModal = null;
    const keepSavedCode = Boolean(
      state.room &&
      !state.room.isLocal &&
      state.roomCode &&
      (state.room.status === 'playing' || state.room.status === 'hand_summary')
    );
    if (state.room && !state.room.isLocal && state.roomCode) {
      state.isSubmittingMove = true;
      try {
        await Sync.mutateRoom(state.roomCode, (cur) => {
          Game.leavePlayerDuringMatch(cur, state.localPlayerId);
          return cur;
        });
      } catch (err) {
        console.warn('[Leave] Errore uscita partita:', err);
      } finally {
        state.isSubmittingMove = false;
      }
    }
    handleLeaveRoom({ keepSavedCode });
  }

  async function handleLeaveLobby() {
    if (state.room && !state.room.isLocal && state.roomCode && state.room.status === 'lobby') {
      try {
        await Sync.mutateRoom(state.roomCode, (cur) => {
          Game.leavePlayerDuringMatch(cur, state.localPlayerId);
          return cur;
        });
      } catch (err) {
        console.warn('[Leave] Errore uscita lobby:', err);
      }
    }
    handleLeaveRoom();
  }

  /* ---- Rendering principale ---- */
  function render() {
    if (state.view === 'home' || !state.room) {
      renderHome();
    } else if (state.room.status === 'lobby') {
      renderLobby();
    } else if (state.room.status === 'playing') {
      renderTable();
    } else if (state.room.status === 'hand_summary') {
      renderHandSummary();
    } else if (state.room.status === 'finished') {
      renderFinished();
    }
    renderModal();
    refreshIcons();
  }

  /* ---- 1. HOME ---- */
  function renderHome() {
    const fbReady = Sync.isFirebaseConfigured();
    const savedCode = state.savedRoomCode;

    appEl.innerHTML = `
      <div class="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-4 py-6">
        <div class="mb-6 text-center">
          <div class="mx-auto mb-3 flex h-20 w-20 items-center justify-center rounded-2xl border-2 border-amber-400/60 bg-felt-900 shadow-2xl overflow-hidden">
            <img src="./icon-192.png" alt="La Stoppa" class="h-full w-full object-cover" onerror="this.style.display='none'" />
          </div>
          <h1 class="text-4xl font-black tracking-tight text-amber-300 drop-shadow">La Stoppa</h1>
          <p class="mt-1 text-xs font-medium uppercase tracking-[0.2em] text-emerald-200/80">Gioco di Carte Italiano · 3–6 Giocatori</p>
        </div>

        ${!fbReady ? `
          <div class="mb-4 rounded-2xl border border-amber-400/60 bg-amber-950/75 p-3.5 text-xs text-amber-100 shadow-lg">
            <div class="flex items-start gap-2.5">
              <i data-lucide="alert-triangle" class="mt-0.5 h-4 w-4 shrink-0 text-amber-300"></i>
              <div>
                <p class="font-bold text-amber-200">Configurazione Firebase richiesta per l'online</p>
                <p class="mt-0.5 text-amber-100/90 leading-relaxed">Per giocare online con gli amici inserisci <code class="rounded bg-black/40 px-1">firebaseConfig</code> in <code class="rounded bg-black/40 px-1">firebase-sync.js</code> (vedi <code class="rounded bg-black/40 px-1">FIREBASE_SETUP.md</code>). Intanto puoi provare subito tutto il gioco qui sotto contro i Bot!</p>
              </div>
            </div>
          </div>
        ` : ''}

        ${savedCode ? `
          <div class="mb-4 gold-card rounded-2xl p-3.5 flex items-center justify-between gap-3">
            <div class="min-w-0">
              <p class="text-[11px] uppercase tracking-wider text-amber-300 font-bold">Partita salvata</p>
              <p class="text-base font-black text-white truncate">${esc(savedCode)}</p>
            </div>
            <div class="flex items-center gap-2 shrink-0">
              <button type="button" id="btn-forget-room" class="rounded-xl border border-white/15 px-2.5 py-2 text-xs font-semibold text-emerald-200 hover:bg-white/10">Esci</button>
              <button type="button" id="btn-resume-room" class="gold-btn rounded-xl px-4 py-2 text-xs font-extrabold">Riprendi</button>
            </div>
          </div>
        ` : ''}

        <div class="gold-card rounded-3xl p-5 space-y-4">
          <div>
            <label for="inp-nick" class="mb-1.5 block text-xs font-bold uppercase tracking-wider text-amber-200/90">Il tuo nickname</label>
            <input id="inp-nick" type="text" maxlength="20" value="${esc(state.nickname)}" placeholder="Es. Marco"
              class="w-full rounded-xl border border-amber-400/30 bg-black/35 px-4 py-3 text-base font-semibold text-white placeholder-emerald-200/40 outline-none focus:border-amber-300 focus:ring-2 focus:ring-amber-400/25" />
          </div>

          ${state.errorMsg ? `
            <div class="rounded-xl border border-red-400/50 bg-red-950/70 px-3 py-2 text-xs font-medium text-red-100">${esc(state.errorMsg)}</div>
          ` : ''}

          ${!fbReady ? `
            <button type="button" id="btn-local-bots"
              class="gold-btn w-full flex items-center justify-center gap-2 rounded-2xl py-3.5 text-sm font-black tracking-wide">
              <i data-lucide="bot" class="h-4 w-4"></i>
              Prova Offline con i Bot
            </button>
            <button type="button" id="btn-create-room" ${state.loading ? 'disabled' : ''}
              class="w-full flex items-center justify-center gap-2 rounded-2xl border border-amber-400/40 bg-emerald-900/70 py-3 text-xs font-extrabold text-amber-200 hover:bg-emerald-800 active:scale-95">
              <i data-lucide="plus-circle" class="h-4 w-4"></i>
              ${state.loading ? 'Connessione...' : 'Crea Nuova Partita (Online)'}
            </button>
          ` : `
            <button type="button" id="btn-create-room" ${state.loading ? 'disabled' : ''}
              class="gold-btn w-full flex items-center justify-center gap-2 rounded-2xl py-3.5 text-sm font-black tracking-wide">
              <i data-lucide="plus-circle" class="h-4 w-4"></i>
              ${state.loading ? 'Connessione...' : 'Crea Nuova Partita'}
            </button>
          `}

          <div class="flex items-center gap-3 py-1">
            <div class="h-px flex-1 bg-amber-400/20"></div>
            <span class="text-[10px] font-bold uppercase tracking-widest text-emerald-200/60">oppure</span>
            <div class="h-px flex-1 bg-amber-400/20"></div>
          </div>

          <div class="flex gap-2">
            <input id="inp-code" type="text" maxlength="9" value="${esc(state.joinCodeInput)}" placeholder="STOP-4K9P"
              class="flex-1 min-w-0 rounded-xl border border-amber-400/30 bg-black/35 px-3.5 py-3 text-sm font-mono font-bold uppercase tracking-widest text-amber-200 placeholder-emerald-200/35 outline-none focus:border-amber-300" />
            <button type="button" id="btn-join-room" ${state.loading ? 'disabled' : ''}
              class="shrink-0 rounded-xl border border-amber-400/50 bg-emerald-900/80 px-4 py-3 text-xs font-extrabold text-amber-200 hover:bg-emerald-800 active:scale-95">
              Entra
            </button>
          </div>

          ${fbReady ? `
            <button type="button" id="btn-local-bots"
              class="w-full flex items-center justify-center gap-2 rounded-xl border border-sky-400/50 bg-sky-950/60 py-2.5 text-xs font-bold text-sky-100 hover:bg-sky-900/60 active:scale-95">
              <i data-lucide="bot" class="h-3.5 w-3.5"></i>
              Prova Offline con i Bot
            </button>
          ` : ''}
        </div>

        <div class="mt-5 flex flex-wrap items-center justify-center gap-2.5 text-xs">
          <button type="button" id="btn-share-app" class="inline-flex items-center gap-1.5 rounded-full border border-amber-400/50 bg-emerald-900/75 px-4 py-2 font-bold text-amber-200 hover:bg-emerald-800 active:scale-95">
            <i data-lucide="share-2" class="h-3.5 w-3.5 text-amber-300"></i> Condividi Link del Gioco
          </button>
          <button type="button" data-open-modal="rules" class="inline-flex items-center gap-1.5 rounded-full border border-amber-400/25 bg-black/25 px-3.5 py-2 font-semibold text-emerald-100 hover:bg-black/40">
            <i data-lucide="book-open" class="h-3.5 w-3.5 text-amber-300"></i> Regolamento
          </button>
          ${connectionBadgeHTML()}
        </div>

        <div class="mt-6 flex justify-center gap-1.5 opacity-90">
          ${Cards.renderCardHTML({ id: 'd1', suit: 'denari', rank: 1 }, { size: 'xs' })}
          ${Cards.renderCardHTML({ id: 'c7', suit: 'coppe', rank: 7 }, { size: 'xs' })}
          ${Cards.renderCardHTML({ id: 's6', suit: 'spade', rank: 6 }, { size: 'xs' })}
          ${Cards.renderCardHTML({ id: 'b10', suit: 'bastoni', rank: 10 }, { size: 'xs' })}
        </div>

        <div class="mt-5 rounded-2xl border border-white/10 bg-black/25 px-3.5 py-2.5 text-center text-[10px] leading-relaxed text-emerald-100/75">
          <div class="mb-1 inline-flex items-center gap-1.5 font-bold text-amber-200/95">
            <span class="rounded-md border border-amber-400/50 bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-black text-amber-300">18+</span>
            <span>Solo fiches virtuali · Nessun denaro reale</span>
          </div>
          <p>
            Gioco a puro scopo ricreativo: le fiches sono virtuali, prive di valore economico e non convertibili in denaro o premi.
            Non è un gioco d'azzardo reale; gioca responsabilmente.
          </p>
        </div>
      </div>
    `;

    document.getElementById('btn-local-bots')?.addEventListener('click', handleStartLocalBotRoom);
    document.getElementById('btn-share-app')?.addEventListener('click', handleShareAppLink);
    document.getElementById('btn-create-room')?.addEventListener('click', handleCreateRoom);
    document.getElementById('btn-join-room')?.addEventListener('click', () => handleJoinRoom());
    document.getElementById('inp-code')?.addEventListener('input', (e) => {
      state.joinCodeInput = e.target.value.toUpperCase();
    });
    document.getElementById('inp-nick')?.addEventListener('input', (e) => {
      state.nickname = e.target.value;
    });
    document.getElementById('btn-resume-room')?.addEventListener('click', () => {
      handleJoinRoom(savedCode);
    });
    document.getElementById('btn-forget-room')?.addEventListener('click', () => {
      Sync.saveRoomCode('');
      Sync.updateUrlRoomParam('');
      state.savedRoomCode = '';
      render();
    });
    bindCommonModalTriggers();
  }

  /* ---- 2. LOBBY ---- */
  function renderLobby() {
    const activeEl = document.activeElement;
    const focusedInputId = activeEl && /^set-(chips|misera|small-pot|big-pot)$/.test(activeEl.id)
      ? activeEl.id
      : '';
    const room = state.room;
    const host = isHost();
    const s = room.settings;
    const n = room.players.length;
    const potCount = Math.max(3, Math.min(6, n));
    const dealCfg = Game.DEAL_CONFIG[potCount];
    const potCheck = Game.validatePotSplit(s.misera, potCount, s.smallPotValue, s.bigPotValue);
    const totalPot = s.misera * potCount;
    const minMult = Game.MIN_STARTING_CHIPS_MULTIPLIER || 10;
    const minStartingChips = s.misera * minMult;
    const chipsCheckValid = s.startingChips >= minStartingChips;
    const canStart = host && n >= 3 && n <= 6 && potCheck.valid && chipsCheckValid;
    const durationMode = s.durationMode || 'rounds';
    const totalHands = Math.max(1, Math.floor(Number(s.totalHands) || 1));
    const turnTimerSec = getTurnTimerSeconds(room);
    const vars = s.variants || {};

    const variantRows = [
      { key: 'poverello', title: 'Poverello / Misera', desc: '0 figure in mano: annulla Stoppata, gli altri pagano la misera' },
      { key: 'ricchezza', title: 'Ricchezza (4 Re)', desc: '4 Re in mano: annulla Stoppata, gli altri pagano la misera (off a 6 gioc.)' },
      { key: 'cancelThreeTwosNoKing', title: 'Annulla con 3 Due senza Re', desc: 'Se hai ≥3 Due e nessun Re, la Stoppata non si gioca' },
      { key: 'cancelThreeAcesNoKing', title: 'Annulla con 3 Assi senza Re', desc: 'Se hai ≥3 Assi e nessun Re, la Stoppata non si gioca' },
      { key: 'cancelFourAcesNoKing', title: 'Annulla con 4 Assi senza Re', desc: 'Se hai 4 Assi e nessun Re, la Stoppata non si gioca' },
      { key: 'playThreeAcesOutOfOrder', title: '3 Assi senza Re fuori sequenza', desc: 'Permette di calare ≥3 Assi (senza Re) anche fuori sequenza' }
    ];

    appEl.innerHTML = `
      <div class="mx-auto flex w-full max-w-lg flex-1 flex-col px-3.5 py-3 pb-24 space-y-3">
        <!-- Header stanza -->
        <div class="flex items-center justify-between gap-2">
          <button type="button" id="btn-leave-room" class="inline-flex items-center gap-1 rounded-xl border border-white/15 bg-black/25 px-3 py-2 text-xs font-semibold text-emerald-100">
            <i data-lucide="arrow-left" class="h-3.5 w-3.5"></i> Esci
          </button>
          <div class="flex items-center gap-2">
            ${connectionBadgeHTML()}
            <button type="button" data-open-modal="rules" class="rounded-xl border border-white/15 bg-black/25 p-2 text-amber-300" title="Regolamento">
              <i data-lucide="book-open" class="h-4 w-4"></i>
            </button>
          </div>
        </div>

        <!-- Codice Stanza & Condivisione -->
        <div class="gold-card rounded-3xl p-4 text-center">
          ${room.isLocal ? `
            <p class="text-[10px] font-bold uppercase tracking-[0.22em] text-sky-300">Modalità Prova Offline</p>
            <p class="mt-0.5 text-xl font-black text-amber-300">Tavolo Locale con Bot</p>
            <p class="mt-1 text-[11px] text-emerald-200/80">Partita locale sul tuo dispositivo (nessun Firebase richiesto).</p>
          ` : `
            <p class="text-[10px] font-bold uppercase tracking-[0.22em] text-amber-200/80">Codice Stanza</p>
            <div class="mt-0.5 flex items-center justify-center gap-2">
              <p class="text-3xl font-mono font-black tracking-[0.14em] text-amber-300">${esc(room.roomCode)}</p>
              <button type="button" id="btn-copy-code" class="rounded-xl border border-amber-400/35 bg-black/30 p-2 text-amber-200 hover:bg-black/50 active:scale-95" title="Copia codice stanza">
                <i data-lucide="copy" class="h-4 w-4"></i>
              </button>
            </div>
            <button type="button" id="btn-share-room" class="gold-btn mt-3 w-full inline-flex items-center justify-center gap-2 rounded-2xl py-2.5 text-xs font-black">
              <i data-lucide="share-2" class="h-4 w-4"></i> Condividi Link Partita
            </button>
          `}
        </div>

        <!-- Giocatori (3-6) -->
        <div class="gold-card rounded-3xl p-4">
          <div class="mb-3 flex items-center justify-between">
            <h2 class="text-sm font-black text-amber-200">Giocatori (${n}/6)</h2>
            ${host && n < 6 ? `
              <button type="button" id="btn-add-bot" class="inline-flex items-center gap-1 rounded-xl border border-amber-400/50 bg-emerald-900/80 px-3 py-1.5 text-xs font-bold text-amber-200 hover:bg-emerald-800">
                <i data-lucide="bot" class="h-3.5 w-3.5"></i> Aggiungi Bot
              </button>
            ` : ''}
          </div>
          <div class="grid grid-cols-2 gap-2">
            ${room.players.map((p) => {
              const isMe = p.id === state.localPlayerId;
              const isP_Host = p.id === room.hostId;
              return `
                <div class="flex items-center justify-between gap-2 rounded-2xl border ${isMe ? 'border-amber-300/70 bg-emerald-900/60' : 'border-white/10 bg-black/25'} px-3 py-2.5">
                  <div class="min-w-0">
                    <div class="flex items-center gap-1.5">
                      ${isP_Host ? '<i data-lucide="crown" class="h-3.5 w-3.5 text-amber-300 shrink-0"></i>' : ''}
                      ${p.isBot ? '<i data-lucide="cpu" class="h-3.5 w-3.5 text-sky-300 shrink-0"></i>' : ''}
                      <span class="truncate text-xs font-bold text-white">${esc(p.name)}</span>
                    </div>
                    <p class="text-[10px] text-emerald-200/70">${isP_Host ? 'Host' : p.isBot ? 'Bot' : 'Giocatore'}${isMe ? ' · Tu' : ''}</p>
                  </div>
                  ${host && !isP_Host ? `
                    <button type="button" data-remove-player="${esc(p.id)}" class="rounded-lg p-1 text-red-300/80 hover:bg-red-950/60" title="Rimuovi">
                      <i data-lucide="x" class="h-3.5 w-3.5"></i>
                    </button>
                  ` : ''}
                </div>
              `;
            }).join('')}
          </div>
          ${n < 3 ? `<p class="mt-2.5 text-center text-[11px] font-medium text-amber-200/85">Servono almeno <strong>3 giocatori</strong> (o Bot) per iniziare.</p>` : ''}
        </div>

        <!-- Impostazioni Partita -->
        <div class="gold-card rounded-3xl p-4 space-y-4">
          <div class="flex items-center justify-between">
            <h2 class="text-sm font-black text-amber-200">Regole Tavolo</h2>
            <span class="text-[10px] font-semibold uppercase tracking-wider text-emerald-200/70">${host ? 'Modificabile (Host)' : 'Solo lettura'}</span>
          </div>

          <div class="grid grid-cols-2 gap-3">
            <div>
              <label class="mb-1 block text-[11px] font-bold text-emerald-100/90">Budget iniziale</label>
              <input id="set-chips" type="number" min="${minStartingChips}" max="50000" step="10" value="${s.startingChips}" ${host ? '' : 'disabled'}
                class="w-full rounded-xl border border-amber-400/25 bg-black/35 px-3 py-2 text-sm font-bold text-white outline-none focus:border-amber-300 disabled:opacity-60" />
            </div>
            <div>
              <label class="mb-1 block text-[11px] font-bold text-emerald-100/90">Misera (entrata)</label>
              <input id="set-misera" type="number" min="${Game.MIN_MISERA || 2}" max="5000" step="1" value="${s.misera}" ${host ? '' : 'disabled'}
                class="w-full rounded-xl border border-amber-400/25 bg-black/35 px-3 py-2 text-sm font-bold text-white outline-none focus:border-amber-300 disabled:opacity-60" />
            </div>
          </div>
          <p class="-mt-2 text-[10px] ${chipsCheckValid ? 'text-emerald-200/70' : 'font-bold text-red-300'}">
            Il budget iniziale deve essere almeno ${minMult}× la misera (min. ${minStartingChips} fiches).
          </p>

          <!-- Suddivisione Piatto -->
          <div class="rounded-2xl border border-amber-400/20 bg-black/25 p-3 space-y-2">
            <div class="flex items-center justify-between text-[11px]">
              <span class="font-bold text-amber-200">Piatto (${potCount} gioc.): <strong class="text-white">${totalPot}</strong> fiches</span>
              ${host ? `<button type="button" id="btn-auto-split" class="text-[10px] font-bold text-amber-300 underline">Auto</button>` : ''}
            </div>
            <div class="grid grid-cols-2 gap-2.5">
              <div>
                <label class="mb-1 block text-[10px] text-emerald-200/80">${dealCfg.deals.length} Punti Piccoli (cad.)</label>
                <input id="set-small-pot" type="number" min="1" value="${s.smallPotValue}" ${host ? '' : 'disabled'}
                  class="w-full rounded-lg border border-white/15 bg-black/40 px-2.5 py-1.5 text-sm font-bold text-white outline-none focus:border-amber-300 disabled:opacity-60" />
              </div>
              <div>
                <label class="mb-1 block text-[10px] text-emerald-200/80">1 Punto Grosso</label>
                <input id="set-big-pot" type="number" min="1" value="${s.bigPotValue}" ${host ? '' : 'disabled'}
                  class="w-full rounded-lg border border-white/15 bg-black/40 px-2.5 py-1.5 text-sm font-bold text-white outline-none focus:border-amber-300 disabled:opacity-60" />
              </div>
            </div>
            <p class="text-[10px] text-emerald-200/75">Sequenza carte: <strong>${dealCfg.deals.join('-')}</strong> (${dealCfg.cardsPerPlayer} carte/gioc.${dealCfg.removeKings ? ', ' + (dealCfg.removeKings === 1 ? '−1 Re' : '−4 Re') : ''})</p>
            ${!potCheck.valid ? `<p class="text-[10px] font-bold text-red-300">${esc(potCheck.error)}</p>` : ''}
          </div>

          <!-- Durata partita -->
          <div class="space-y-2">
            <label class="block text-[11px] font-bold text-emerald-100/90">Durata partita</label>
            <div class="grid grid-cols-2 gap-1.5 rounded-xl bg-black/30 p-1 border border-white/10">
              <button type="button" data-set-duration-mode="rounds" ${host ? '' : 'disabled'}
                class="rounded-lg py-1.5 text-[11px] font-extrabold transition ${durationMode === 'rounds' ? 'bg-amber-400 text-felt-950 shadow' : 'text-emerald-100/80'} disabled:opacity-70">
                Giri di mazzieri
              </button>
              <button type="button" data-set-duration-mode="hands" ${host ? '' : 'disabled'}
                class="rounded-lg py-1.5 text-[11px] font-extrabold transition ${durationMode === 'hands' ? 'bg-amber-400 text-felt-950 shadow' : 'text-emerald-100/80'} disabled:opacity-70">
                Numero di mani
              </button>
            </div>
            ${durationMode === 'rounds' ? `
              <div class="grid grid-cols-4 gap-2">
                ${[1, 2, 3, 5].map((g) => `
                  <button type="button" data-set-rounds="${g}" ${host ? '' : 'disabled'}
                    class="rounded-xl border py-1.5 px-1 text-center transition ${s.totalRounds === g ? 'border-amber-300 bg-amber-400/20 text-amber-200' : 'border-white/10 bg-black/25 text-emerald-100/80'} disabled:opacity-60">
                    <span class="block text-xs font-extrabold">${g} ${g === 1 ? 'giro' : 'giri'}</span>
                    <span class="block text-[9px] opacity-75">${g * potCount} mani</span>
                  </button>
                `).join('')}
              </div>
            ` : `
              <div class="grid grid-cols-4 gap-2">
                ${[1, 3, 5, 10].map((h) => `
                  <button type="button" data-set-hands="${h}" ${host ? '' : 'disabled'}
                    class="rounded-xl border py-2 text-xs font-extrabold transition ${totalHands === h ? 'border-amber-300 bg-amber-400/20 text-amber-200' : 'border-white/10 bg-black/25 text-emerald-100/80'} disabled:opacity-60">
                    ${h} ${h === 1 ? 'mano' : 'mani'}
                  </button>
                `).join('')}
              </div>
              <p class="text-[10px] text-emerald-200/75 text-center">La partita termina dopo <strong>${totalHands} ${totalHands === 1 ? 'mano' : 'mani'}</strong>.</p>
            `}
          </div>

          <!-- Timer per mossa -->
          <div class="space-y-1.5">
            <label class="block text-[11px] font-bold text-emerald-100/90">Timer per mossa</label>
            <div class="grid grid-cols-4 gap-2">
              ${[0, 30, 60, 90].map((sec) => `
                <button type="button" data-set-turn-timer="${sec}" ${host ? '' : 'disabled'}
                  class="rounded-xl border py-2 text-xs font-extrabold transition ${turnTimerSec === sec ? 'border-amber-300 bg-amber-400/20 text-amber-200' : 'border-white/10 bg-black/25 text-emerald-100/80'} disabled:opacity-60">
                  ${sec === 0 ? 'Off' : sec + 's'}
                </button>
              `).join('')}
            </div>
            ${turnTimerSec > 0 ? `
              <p class="text-[10px] text-emerald-200/70 text-center">Allo scadere: Passo/Lascia nelle puntate, mossa automatica nella Stoppata.</p>
            ` : ''}
          </div>

          <!-- Chiusura Stoppata (FISSA) -->
          <div class="rounded-2xl border border-emerald-400/25 bg-emerald-950/60 px-3 py-2.5 flex items-start gap-2.5">
            <i data-lucide="lock" class="mt-0.5 h-4 w-4 shrink-0 text-amber-300"></i>
            <div class="text-[11px] leading-snug text-emerald-100/90">
              <p class="font-bold text-amber-200">Pagamento chiusura Stoppata (fisso)</p>
              <p class="mt-0.5">Ogni coppia di carte rimaste paga <strong>1 misera (${s.misera})</strong>. L'eventuale carta dispari non si paga (badge <strong>"Strush't!"</strong>).</p>
            </div>
          </div>

          <!-- Varianti regionali -->
          <div class="space-y-2">
            <p class="text-[11px] font-bold text-amber-200">Varianti regionali Stoppata</p>
            ${variantRows.map((v) => {
              const on = Boolean(vars[v.key]);
              return `
                <button type="button" data-toggle-variant="${v.key}" ${host ? '' : 'disabled'}
                  class="w-full flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-left disabled:opacity-75">
                  <div class="min-w-0">
                    <p class="text-xs font-bold text-white">${v.title}</p>
                    <p class="text-[10px] text-emerald-200/70 leading-tight">${v.desc}</p>
                  </div>
                  <span class="switch-track shrink-0 ${on ? 'on' : ''}"><span class="switch-thumb"></span></span>
                </button>
              `;
            }).join('')}
          </div>

          <p class="text-[10px] text-emerald-200/65 text-center leading-relaxed">
            Fiches puramente virtuali (nessun denaro reale, 18+ · solo intrattenimento). Nessun debito e nessuna ricarica. Il primo mazziere è estratto a caso. All-in: la puntata scende al saldo inferiore con rimborso dell'eccesso.
          </p>
        </div>

        <!-- CTA Avvia -->
        <div class="fixed bottom-0 left-0 right-0 z-20 border-t border-amber-400/20 bg-felt-950/95 px-4 pt-3 pb-[calc(env(safe-area-inset-bottom)+12px)] backdrop-blur">
          <div class="mx-auto max-w-lg">
            ${host ? `
              <button type="button" id="btn-start-match" ${canStart ? '' : 'disabled'}
                class="gold-btn w-full flex items-center justify-center gap-2 rounded-2xl py-3.5 text-sm font-black tracking-wide">
                <i data-lucide="play" class="h-4 w-4"></i> Avvia Partita (${n} giocatori)
              </button>
            ` : `
              <div class="rounded-2xl border border-amber-400/25 bg-black/30 py-3 text-center text-xs font-semibold text-amber-200">
                In attesa che l'host avvii la partita...
              </div>
            `}
          </div>
        </div>
      </div>
    `;

    document.getElementById('btn-leave-room')?.addEventListener('click', handleLeaveLobby);
    document.getElementById('btn-copy-code')?.addEventListener('click', handleCopyRoomCode);
    document.getElementById('btn-share-room')?.addEventListener('click', handleShareLink);
    document.getElementById('btn-add-bot')?.addEventListener('click', handleAddBot);
    document.getElementById('btn-start-match')?.addEventListener('click', handleStartMatch);
    document.querySelectorAll('[data-remove-player]').forEach((btn) => {
      btn.addEventListener('click', () => handleRemovePlayer(btn.getAttribute('data-remove-player')));
    });

    if (host) {
      ['set-chips', 'set-misera', 'set-small-pot', 'set-big-pot'].forEach((id) => {
        document.getElementById(id)?.addEventListener('input', (e) => {
          state.dirtyLobbyInputId = e.target.id;
          state.dirtyLobbyInputVal = e.target.value;
        });
      });
      document.getElementById('set-chips')?.addEventListener('change', (e) => {
        state.dirtyLobbyInputId = '';
        state.dirtyLobbyInputVal = '';
        const val = Math.max(Game.MIN_MISERA || 2, Math.floor(Number(e.target.value) || 100));
        const minAllowed = (state.room && state.room.settings ? state.room.settings.misera : 10) * minMult;
        if (val < minAllowed) {
          showToast(`Budget minimo: ${minAllowed} fiches (${minMult}× la misera).`, 'info');
        }
        updateLobbySettings((cur) => {
          cur.settings.startingChips = Math.max(val, cur.settings.misera * minMult);
        });
      });
      document.getElementById('set-misera')?.addEventListener('change', (e) => {
        state.dirtyLobbyInputId = '';
        state.dirtyLobbyInputVal = '';
        const val = Math.min(5000, Math.max(Game.MIN_MISERA || 2, Math.floor(Number(e.target.value) || 10)));
        updateLobbySettings((cur) => {
          cur.settings.misera = val;
          if (cur.settings.startingChips < val * minMult) cur.settings.startingChips = val * minMult;
          const cnt = Math.max(3, Math.min(6, cur.players.length));
          const split = Game.computeDefaultPotSplit(val, cnt);
          cur.settings.smallPotValue = split.smallPotValue;
          cur.settings.bigPotValue = split.bigPotValue;
        });
      });
      document.getElementById('set-small-pot')?.addEventListener('change', (e) => {
        state.dirtyLobbyInputId = '';
        state.dirtyLobbyInputVal = '';
        const val = Math.max(1, Math.floor(Number(e.target.value) || 1));
        updateLobbySettings((cur) => {
          const cnt = Math.max(3, Math.min(6, cur.players.length));
          const numSmall = Game.DEAL_CONFIG[cnt].deals.length;
          const total = cur.settings.misera * cnt;
          cur.settings.smallPotValue = val;
          cur.settings.bigPotValue = Math.max(1, total - numSmall * val);
        });
      });
      document.getElementById('set-big-pot')?.addEventListener('change', (e) => {
        state.dirtyLobbyInputId = '';
        state.dirtyLobbyInputVal = '';
        const val = Math.max(1, Math.floor(Number(e.target.value) || 1));
        updateLobbySettings((cur) => {
          cur.settings.bigPotValue = val;
        });
      });
      if (focusedInputId) {
        const el = document.getElementById(focusedInputId);
        if (el) {
          if (state.dirtyLobbyInputId === focusedInputId) {
            el.value = state.dirtyLobbyInputVal;
          }
          el.focus();
        }
      }
      document.getElementById('btn-auto-split')?.addEventListener('click', () => {
        updateLobbySettings((cur) => {
          const cnt = Math.max(3, Math.min(6, cur.players.length));
          const split = Game.computeDefaultPotSplit(cur.settings.misera, cnt);
          cur.settings.smallPotValue = split.smallPotValue;
          cur.settings.bigPotValue = split.bigPotValue;
        });
      });
      document.querySelectorAll('[data-set-duration-mode]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const mode = btn.getAttribute('data-set-duration-mode');
          updateLobbySettings((cur) => {
            cur.settings.durationMode = mode === 'hands' ? 'hands' : 'rounds';
            if (!cur.settings.totalHands) cur.settings.totalHands = 1;
          });
        });
      });
      document.querySelectorAll('[data-set-rounds]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const g = Number(btn.getAttribute('data-set-rounds'));
          updateLobbySettings((cur) => {
            cur.settings.durationMode = 'rounds';
            cur.settings.totalRounds = g;
          });
        });
      });
      document.querySelectorAll('[data-set-hands]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const h = Number(btn.getAttribute('data-set-hands'));
          updateLobbySettings((cur) => {
            cur.settings.durationMode = 'hands';
            cur.settings.totalHands = h;
          });
        });
      });
      document.querySelectorAll('[data-set-turn-timer]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const sec = Number(btn.getAttribute('data-set-turn-timer'));
          updateLobbySettings((cur) => {
            cur.settings.turnTimerSeconds = sec;
          });
        });
      });
      document.querySelectorAll('[data-toggle-variant]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const key = btn.getAttribute('data-toggle-variant');
          updateLobbySettings((cur) => {
            if (!cur.settings.variants) cur.settings.variants = {};
            cur.settings.variants[key] = !cur.settings.variants[key];
          });
        });
      });
    }
    bindCommonModalTriggers();
  }

  /* ---- 3. TAVOLO DI GIOCO ---- */
  function renderTable() {
    const room = state.room;
    const match = room.match;
    const me = getLocalPlayer();
    const myId = state.localPlayerId;
    const isSpectator = !me || me.eliminated || !match.activeOrder.includes(myId);
    const isBotReplacedMe = Boolean(me && me.isBot && Game.isBotReplacedPlayer(me));
    const turnPid = Game.getCurrentTurnPlayerId(room);
    const isMyTurn = !isSpectator && !isBotReplacedMe && turnPid === myId && !match.awaitingContinue;
    const phase = match.phase;

    const phaseLabel = phase === 'punto_piccolo'
      ? `Punto Piccolo ${match.iteration + 1}/${match.deals.length}`
      : phase === 'punto_grosso'
        ? 'Punto Grosso'
        : 'La Stoppata';

    const opponents = match.activeOrder
      .filter((pid) => pid !== myId)
      .map((pid) => Game.getPlayerById(room, pid))
      .filter(Boolean);

    const lastLogs = (match.log || []).slice(0, 2);

    appEl.innerHTML = `
      <div class="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-between px-2.5 pt-2 pb-2 gap-2">
        <!-- Top Bar -->
        <div class="flex items-center justify-between gap-1.5 rounded-2xl border border-amber-400/25 bg-black/35 px-2.5 py-1.5">
          <div class="flex items-center gap-1.5 min-w-0">
            ${room.isLocal ? `
              <span class="rounded-lg bg-sky-500/20 border border-sky-400/40 px-1.5 py-0.5 text-[10px] font-black text-sky-200 shrink-0">Locale</span>
            ` : `
              <span class="font-mono text-[11px] font-black text-amber-300 shrink-0">${esc(room.roomCode)}</span>
              <button type="button" id="btn-share-top" class="rounded-lg bg-white/10 p-1 text-amber-200 hover:bg-white/20" title="Condividi link">
                <i data-lucide="share-2" class="h-3.5 w-3.5"></i>
              </button>
            `}
            ${connectionBadgeHTML()}
          </div>
          <div class="text-center min-w-0">
            <p class="text-[10px] font-bold uppercase tracking-wider text-amber-200 truncate">${phaseLabel}</p>
            <p class="text-[9px] text-emerald-200/75">${formatMatchProgress(room)}</p>
          </div>
          <div class="flex items-center gap-1 shrink-0">
            <button type="button" data-open-modal="standings" class="rounded-lg bg-white/10 p-1.5 text-amber-200" title="Classifica">
              <i data-lucide="trophy" class="h-3.5 w-3.5"></i>
            </button>
            <button type="button" data-open-modal="rules" class="rounded-lg bg-white/10 p-1.5 text-emerald-100" title="Regole">
              <i data-lucide="help-circle" class="h-3.5 w-3.5"></i>
            </button>
            <button type="button" data-open-modal="leave_menu" class="rounded-lg bg-red-950/75 border border-red-400/35 p-1.5 text-red-200 hover:bg-red-900/75" title="${isHost() ? 'Interrompi o esci' : 'Abbandona partita'}">
              <i data-lucide="log-out" class="h-3.5 w-3.5"></i>
            </button>
          </div>
        </div>

        <!-- Avversari -->
        <div class="grid ${opponents.length === 1 ? 'grid-cols-1 max-w-xs mx-auto w-full' : opponents.length === 2 ? 'grid-cols-2' : opponents.length === 3 ? 'grid-cols-3' : 'grid-cols-3 sm:grid-cols-5'} gap-1.5">
          ${opponents.map((op) => {
            const isTurn = turnPid === op.id && !match.awaitingContinue;
            const isDealer = match.dealerId === op.id;
            const isFirst = match.activeOrder[0] === op.id;
            const part = match.betting ? match.betting.participants[op.id] : null;
            const cardCount = phase === 'punto_piccolo'
              ? (match.currentBatch[op.id] || []).length
              : (match.hands[op.id] || []).length;
            const totalHeld = (match.hands[op.id] || []).length;

            let statusPill = '';
            if (part) {
              if (part.folded) statusPill = `<span class="rounded bg-red-950/90 px-1 py-0.5 text-[9px] font-bold text-red-300">Fold</span>`;
              else if (part.isAllIn) statusPill = `<span class="rounded bg-amber-500/25 px-1 py-0.5 text-[9px] font-bold text-amber-200">All-in ${part.contributed}</span>`;
              else if (part.contributed > 0) statusPill = `<span class="rounded bg-emerald-900/90 px-1 py-0.5 text-[9px] font-bold text-emerald-100">${part.contributed}</span>`;
              else if (part.hasActed) statusPill = `<span class="rounded bg-white/10 px-1 py-0.5 text-[9px] font-semibold text-emerald-200/80">Passo</span>`;
            }
            if (!statusPill && Game.isBotReplacedPlayer(op)) {
              const repLabel = op.disconnected ? 'Disconnesso · Bot' : 'Uscito · Bot';
              statusPill = `<span class="rounded bg-sky-500/20 border border-sky-400/40 px-1 py-0.5 text-[9px] font-bold text-sky-200 truncate">${repLabel}</span>`;
            }

            return `
              <div class="rounded-xl border ${isTurn ? 'turn-ring bg-emerald-900/75' : 'border-white/12 bg-black/30'} px-2 py-1.5 flex flex-col justify-between gap-1 min-w-0 ${part && part.folded ? 'opacity-55' : ''}">
                <div class="flex items-center justify-between gap-1">
                  <span class="truncate text-[11px] font-extrabold text-white">${op.isBot ? '🤖 ' : ''}${esc(op.name)}</span>
                  ${isDealer ? '<span class="shrink-0 rounded bg-amber-400 px-1 text-[9px] font-black text-felt-950" title="Mazziere">M</span>' : isFirst ? '<span class="shrink-0 rounded bg-emerald-400/90 px-1 text-[9px] font-black text-felt-950" title="Di mano">1°</span>' : ''}
                </div>
                <div class="flex items-center justify-between text-[10px]">
                  <span class="font-bold text-amber-300">${op.chips} 💰</span>
                  <span class="font-bold text-emerald-100/90">${phase === 'punto_piccolo' ? cardCount + '/' + totalHeld : totalHeld} 🂠</span>
                </div>
                <div class="h-4 flex items-center">${statusPill}</div>
                ${isTurn && !op.isBot ? renderTurnTimerHTML('opponent') : ''}
              </div>
            `;
          }).join('')}
        </div>

        <!-- Centro Tavolo -->
        <div class="flex-1 flex flex-col items-center justify-center gap-2 py-1 min-h-[150px]">
          ${phase === 'stoppata' ? renderCenterStoppata() : renderCenterBetting()}
          <!-- Ticker log compatto -->
          <div class="w-full max-w-md space-y-0.5 px-1">
            ${lastLogs.map((l, idx) => `
              <p class="truncate text-center text-[10px] ${idx === 0 ? (l.tone === 'gold' ? 'font-bold text-amber-200' : 'text-emerald-100/90') : 'text-emerald-200/50'}">${esc(l.text)}</p>
            `).join('')}
          </div>
        </div>

        <!-- Area Giocatore Locale -->
        ${isSpectator ? `
          <div class="gold-card rounded-2xl p-4 text-center">
            <p class="text-xs font-bold text-amber-200">Modalità Spettatore</p>
            <p class="mt-0.5 text-[11px] text-emerald-200/80">${me && me.chips <= 0 ? 'Sei rimasto a 0 fiches: le tue carte sono state coperte. Stai seguendo la mano come spettatore.' : 'Sei stato eliminato (fiches sotto la misera). Stai seguendo la mano.'}</p>
          </div>
        ` : isBotReplacedMe ? `
          <div class="gold-card rounded-2xl p-4 text-center space-y-2.5">
            <p class="text-xs font-bold text-sky-200">🤖 Un Bot sta giocando temporaneamente al tuo posto</p>
            <p class="text-[11px] text-emerald-200/80">Ripristino automatico del controllo in corso...</p>
            <button type="button" id="btn-reclaim-now" class="gold-btn rounded-xl px-4 py-2 text-xs font-black">
              Riprendi controllo ora
            </button>
          </div>
        ` : renderLocalPlayerArea(me, isMyTurn)}
      </div>

      ${match.awaitingContinue && match.lastResolution ? renderShowdownOverlay(match.lastResolution) : ''}
    `;

    bindTableEvents(isMyTurn);
    bindCommonModalTriggers();
    document.getElementById('btn-share-top')?.addEventListener('click', handleShareLink);
    document.getElementById('btn-reclaim-now')?.addEventListener('click', reclaimLocalPlayerControl);
  }

  function renderCenterBetting() {
    const match = state.room.match;
    const b = match.betting;
    const turnPid = Game.getCurrentTurnPlayerId(state.room);
    const turnName = turnPid ? Game.getPlayerName(state.room, turnPid) : '';
    const potTotal = b ? b.basePot + b.betPot : 0;

    return `
      <div class="gold-card w-full max-w-md rounded-3xl p-3.5 text-center space-y-2.5">
        <div class="flex items-center justify-center gap-2 flex-wrap">
          <span class="rounded-full bg-amber-400/15 border border-amber-400/40 px-2.5 py-0.5 text-[10px] font-bold text-amber-200">
            Punti Piccoli rimasti: ${match.smallPotsRemaining} (${match.smallPotValue} cad.)
          </span>
          <span class="rounded-full bg-emerald-400/15 border border-emerald-400/40 px-2.5 py-0.5 text-[10px] font-bold text-emerald-200">
            Punto Grosso: ${match.bigPotValue}
          </span>
        </div>

        <div class="flex items-baseline justify-center gap-3">
          <div>
            <p class="text-[9px] font-bold uppercase tracking-widest text-emerald-200/70">Piatto in palio</p>
            <p class="text-3xl font-black text-amber-300 leading-none mt-0.5">${potTotal}</p>
          </div>
          ${b && b.betPot > 0 ? `
            <div class="text-left text-[10px] text-emerald-100/85 border-l border-white/15 pl-3">
              <p>Base: <strong>${b.basePot}</strong></p>
              <p>Puntate: <strong>+${b.betPot}</strong></p>
              <p>Puntata attuale: <strong class="text-amber-200">${b.currentBet}</strong></p>
            </div>
          ` : ''}
        </div>

        ${b && b.betCap !== null ? `
          <div class="inline-flex items-center gap-1 rounded-full bg-amber-500/20 border border-amber-400/50 px-2.5 py-0.5 text-[10px] font-bold text-amber-200">
            <i data-lucide="lock" class="h-3 w-3"></i> Cap All-in attivo: max ${b.betCap}
          </div>
        ` : ''}

        ${turnPid ? `
          <p class="text-xs font-bold ${turnPid === state.localPlayerId ? 'text-amber-300' : 'text-emerald-100/90'}">
            ${turnPid === state.localPlayerId ? '★ È il tuo turno!' : 'Turno di ' + esc(turnName)}
          </p>
        ` : ''}
        ${renderTurnTimerHTML('center')}
      </div>
    `;
  }

  function renderCenterStoppata() {
    const match = state.room.match;
    const s = match.stoppata;
    const turnPid = Game.getCurrentTurnPlayerId(state.room);
    const turnName = turnPid ? Game.getPlayerName(state.room, turnPid) : '';
    const lastCards = s.lastPlayedCards || [];
    const remainingRanks = Game.getRemainingRanksInHands(state.room);
    const exhausted = s.exhaustedRanks || [];

    let prompt = '';
    if (s.sequenceOpen) {
      prompt = 'Sequenza libera — apri con qualsiasi carta';
    } else {
      const nextR = Game.getNextExpectedRank(s.currentRank, remainingRanks);
      if (s.currentRank === 1) {
        prompt = `Su Asso: continua con Asso o ${nextR ? Game.RANK_LABELS[nextR] : '—'}`;
      } else if (nextR !== null) {
        const skipped = nextR > s.currentRank + 1;
        prompt = `Prossima carta: ${Game.RANK_LABELS[nextR]}${skipped ? ' (valore saltato/esaurito!)' : ''}`;
      } else {
        prompt = 'Chiude la sequenza!';
      }
    }

    return `
      <div class="gold-card w-full max-w-md rounded-3xl p-3 text-center space-y-2">
        <div class="flex items-center justify-center gap-1.5 flex-wrap">
          <span class="rounded-full ${s.sequenceOpen ? 'bg-amber-400/25 text-amber-200 border-amber-300/60' : 'bg-emerald-950/80 text-emerald-100 border-emerald-400/40'} border px-2.5 py-0.5 text-[10px] font-bold">
            ${esc(prompt)}
          </span>
        </div>

        <div class="flex items-center justify-center gap-1 min-h-[88px]">
          ${lastCards.length > 0
            ? lastCards.map((c) => Cards.renderCardHTML(c, { size: lastCards.length > 2 ? 'sm' : 'md' })).join('')
            : `<div class="h-[84px] w-[58px] rounded-[7px] border-2 border-dashed border-amber-400/35 flex items-center justify-center text-[10px] font-bold text-amber-200/60">Tavolo</div>`
          }
        </div>

        ${s.lastPlayedBy ? `<p class="text-[10px] text-emerald-200/80">Ultima giocata: <strong>${esc(Game.getPlayerName(state.room, s.lastPlayedBy))}</strong></p>` : ''}

        ${exhausted.length > 0 ? `
          <div class="flex items-center justify-center gap-1 flex-wrap">
            <span class="text-[9px] uppercase tracking-wider text-emerald-200/60">Esauriti:</span>
            ${exhausted.map((r) => `<span class="rounded bg-black/40 border border-white/10 px-1.5 py-0.5 text-[9px] font-bold text-emerald-200/75 line-through">${Game.RANK_SHORT[r]}</span>`).join('')}
          </div>
        ` : ''}

        ${match.coveredCards && match.coveredCards.length > 0 ? `
          <div class="flex items-center justify-center">
            <span class="rounded-full bg-black/40 border border-white/15 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-200/80">
              🂠 ${match.coveredCards.length} carte coperte (eliminati)
            </span>
          </div>
        ` : ''}

        ${turnPid ? `
          <p class="text-xs font-bold ${turnPid === state.localPlayerId ? 'text-amber-300' : 'text-emerald-100/90'}">
            ${turnPid === state.localPlayerId ? '★ Tocca a te calare!' : 'Sta giocando ' + esc(turnName)}
          </p>
        ` : ''}
        ${renderTurnTimerHTML('center')}
      </div>
    `;
  }

  function renderLocalPlayerArea(me, isMyTurn) {
    const match = state.room.match;
    const phase = match.phase;
    const isDealer = match.dealerId === me.id;
    const isFirst = match.activeOrder[0] === me.id;

    if (phase === 'punto_piccolo' || phase === 'punto_grosso') {
      const cardsInPlay = phase === 'punto_piccolo'
        ? (match.currentBatch[me.id] || [])
        : sortCards(match.hands[me.id] || [], 'suit');
      const allCards = match.hands[me.id] || [];
      const evalRes = Game.evaluateBestGroup(cardsInPlay);
      const trioIds = new Set(evalRes.cards.map((c) => c.id));
      const legal = isMyTurn ? Game.getLegalBetActions(state.room, me.id) : null;
      const part = match.betting ? match.betting.participants[me.id] : null;

      return `
        <div class="gold-card rounded-3xl p-3 space-y-2.5">
          <!-- Status riga giocatore -->
          <div class="flex items-center justify-between gap-2 flex-wrap">
            <div class="flex items-center gap-1.5">
              <span class="text-xs font-black text-white">${esc(me.name)}</span>
              ${isDealer ? '<span class="rounded bg-amber-400 px-1.5 py-0.5 text-[9px] font-black text-felt-950">Mazziere</span>' : ''}
              ${isFirst ? '<span class="rounded bg-emerald-400 px-1.5 py-0.5 text-[9px] font-black text-felt-950">Di mano</span>' : ''}
              <span class="rounded-full bg-black/40 border border-amber-400/30 px-2 py-0.5 text-[11px] font-black text-amber-300">${me.chips} 💰</span>
              ${part && part.contributed > 0 ? `<span class="text-[10px] font-bold text-emerald-200">Messi: ${part.contributed}</span>` : ''}
            </div>
            <div class="inline-flex items-center gap-1 rounded-full bg-emerald-950/90 border border-emerald-400/50 px-2.5 py-0.5 text-[10px] font-extrabold text-emerald-200">
              ${Cards.renderSuitIconSVG(evalRes.suit || 'denari', 12)}
              ${evalRes.count} di ${Game.SUIT_LABELS[evalRes.suit] || '—'} · ${evalRes.points} pt
            </div>
          </div>

          <!-- Carte in gioco -->
          <div class="hand-scroll flex items-center ${cardsInPlay.length <= 5 ? 'justify-center' : 'justify-start'} gap-1.5 py-1.5 px-1">
            ${cardsInPlay.map((c) => Cards.renderCardHTML(c, {
              size: phase === 'punto_piccolo' ? 'lg' : 'md',
              trioHighlight: trioIds.has(c.id),
              showPrimiera: true
            })).join('')}
          </div>

          ${phase === 'punto_piccolo' && allCards.length > cardsInPlay.length ? `
            <div class="border-t border-white/10 pt-1.5">
              <button type="button" id="btn-toggle-acc" class="w-full flex items-center justify-between text-[10px] font-semibold text-emerald-200/75">
                <span>Carte accumulate (${allCards.length} totali)</span>
                <span>${state.showAccumulatedInPiccolo ? 'Nascondi' : 'Mostra'}</span>
              </button>
              ${state.showAccumulatedInPiccolo ? `
                <div class="hand-scroll mt-1.5 flex items-center gap-1 opacity-80">
                  ${sortCards(allCards, 'suit').map((c) => Cards.renderCardHTML(c, { size: 'xs' })).join('')}
                </div>
              ` : ''}
            </div>
          ` : ''}

          <!-- Barra Azioni Puntata -->
          ${part && part.folded ? `
            <div class="rounded-xl bg-red-950/60 border border-red-400/30 py-2 text-center text-xs font-bold text-red-200">Hai lasciato questa puntata</div>
          ` : isMyTurn && legal ? `${renderTurnTimerHTML('local')}${renderBetControls(legal)}` : `
            <div class="rounded-xl bg-black/25 border border-white/10 py-2 text-center text-[11px] font-semibold text-emerald-200/75">
              In attesa degli altri giocatori...
            </div>
          `}
        </div>
      `;
    }

    // FASE 4: STOPPATA
    const hand = sortCards(match.hands[me.id] || [], state.stoppataSort);
    const legal = isMyTurn ? Game.getLegalStoppataMoves(state.room, me.id) : null;
    const playableSet = new Set(legal ? legal.playableCardIds : []);

    return `
      <div class="gold-card rounded-3xl p-3 space-y-2">
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-1.5">
            <span class="text-xs font-black text-white">${esc(me.name)}</span>
            <span class="rounded-full bg-black/40 border border-amber-400/30 px-2 py-0.5 text-[11px] font-black text-amber-300">${me.chips} 💰</span>
            <span class="text-[10px] font-bold text-emerald-200">${hand.length} ${hand.length === 1 ? 'carta' : 'carte'}</span>
          </div>
          <button type="button" id="btn-toggle-sort" class="rounded-lg border border-white/15 bg-black/30 px-2 py-1 text-[10px] font-bold text-amber-200">
            Ordina: ${state.stoppataSort === 'rank' ? 'Valore' : 'Seme'}
          </button>
        </div>

        <!-- Mano Stoppata -->
        ${isMyTurn && legal ? renderTurnTimerHTML('local') : ''}
        <div class="hand-scroll flex items-end ${hand.length <= 5 ? 'justify-center' : 'justify-start'} gap-1.5 pt-2.5 pb-1 px-1">
          ${hand.map((c) => {
            const canPlay = isMyTurn && playableSet.has(c.id);
            return Cards.renderCardHTML(c, {
              size: 'md',
              clickable: canPlay,
              highlight: canPlay,
              disabled: isMyTurn && !canPlay,
              dataCardId: c.id
            });
          }).join('')}
        </div>

        <!-- Azioni speciali & Passo -->
        ${isMyTurn && legal ? `
          <div class="flex flex-wrap items-center justify-center gap-1.5 pt-1">
            ${legal.canPlayAllAces ? `
              <button type="button" id="btn-play-all-aces" class="gold-btn rounded-xl px-3 py-2 text-xs font-black">
                Cala tutti gli Assi (${legal.aceCount})
              </button>
            ` : ''}
            ${legal.fourOfAKindRanks.map((r) => `
              <button type="button" data-play-four="${r}" class="gold-btn rounded-xl px-3 py-2 text-xs font-black">
                Cala tutti e 4 i ${Game.RANK_LABELS[r]}
              </button>
            `).join('')}
            ${legal.canPlayThreeAcesOutOfOrder ? `
              <button type="button" id="btn-play-3-aces" class="rounded-xl border border-amber-300 bg-amber-500/25 px-3 py-2 text-xs font-black text-amber-200">
                3+ Assi senza Re (${legal.aceCount})
              </button>
            ` : ''}
            ${legal.canPass ? `
              <button type="button" id="btn-stoppata-pass" class="w-full rounded-xl border border-white/25 bg-slate-800/85 py-2.5 text-xs font-extrabold text-white active:scale-95">
                Passo (nessuna carta giocabile)
              </button>
            ` : `
              <p class="w-full text-center text-[10px] font-semibold text-amber-200/85">Tocca una carta evidenziata per calarla.</p>
            `}
          </div>
        ` : `
          <div class="rounded-xl bg-black/25 border border-white/10 py-2 text-center text-[11px] font-semibold text-emerald-200/75">
            In attesa della mossa avversaria...
          </div>
        `}
      </div>
    `;
  }

  function renderBetControls(legal) {
    const draft = state.betAmountDraft !== null ? state.betAmountDraft : legal.minRaiseTo;
    const clampedDraft = Math.max(legal.minRaiseTo, Math.min(legal.maxTotal, draft));

    return `
      <div class="space-y-2 pt-0.5">
        ${legal.canBetOrRaise ? `
          <div class="flex items-center gap-1.5">
            <input id="inp-bet-amount" type="number" min="${legal.minRaiseTo}" max="${legal.maxTotal}" value="${clampedDraft}"
              class="w-20 rounded-xl border border-amber-400/35 bg-black/40 px-2.5 py-1.5 text-center text-sm font-black text-amber-200 outline-none focus:border-amber-300" />
            <button type="button" data-bet-add="5" class="rounded-lg bg-white/10 px-2 py-1.5 text-[10px] font-bold text-white">+5</button>
            <button type="button" data-bet-add="10" class="rounded-lg bg-white/10 px-2 py-1.5 text-[10px] font-bold text-white">+10</button>
            <button type="button" data-bet-add="25" class="rounded-lg bg-white/10 px-2 py-1.5 text-[10px] font-bold text-white">+25</button>
            <button type="button" id="btn-bet-max" class="rounded-lg bg-amber-500/20 border border-amber-400/40 px-2 py-1.5 text-[10px] font-bold text-amber-200">Max</button>
          </div>
        ` : ''}

        <div class="grid grid-cols-3 gap-1.5">
          ${legal.canCheck ? `
            <button type="button" id="btn-act-check" class="rounded-xl border border-white/20 bg-slate-800/85 py-2.5 text-xs font-extrabold text-white active:scale-95">
              Passo
            </button>
          ` : `
            <button type="button" id="btn-act-fold" class="rounded-xl border border-red-400/40 bg-red-950/85 py-2.5 text-xs font-extrabold text-red-200 active:scale-95">
              Lascia
            </button>
          `}

          ${legal.canCall ? `
            <button type="button" id="btn-act-call" class="rounded-xl border border-emerald-400/50 bg-emerald-700/90 py-2.5 text-xs font-extrabold text-white active:scale-95">
              Vedi (${legal.currentBet})
            </button>
          ` : legal.canAllInCall ? `
            <button type="button" id="btn-act-allin" class="col-span-2 gold-btn rounded-xl py-2.5 text-xs font-black">
              All-in (${legal.maxTotal}) · Pareggia
            </button>
          ` : legal.canCheck ? `
            <div class="hidden"></div>
          ` : ''}

          ${legal.canBetOrRaise ? `
            <button type="button" id="btn-act-bet" class="${legal.canCheck ? 'col-span-2' : ''} gold-btn rounded-xl py-2.5 text-xs font-black">
              ${legal.isOpening ? 'Punta' : 'Rilancia'} (${clampedDraft})
            </button>
          ` : (!legal.canAllInCall && legal.canCheck ? `
            <div class="col-span-2 rounded-xl border border-white/10 bg-black/25 flex items-center justify-center text-[10px] text-emerald-200/70">0 fiches: solo Passo</div>
          ` : '')}
        </div>

        ${legal.betCap !== null ? `
          <p class="text-center text-[10px] font-semibold text-amber-200/85">Rilanci bloccati: cap All-in attivo a ${legal.betCap}.</p>
        ` : ''}
      </div>
    `;
  }

  function bindTableEvents(isMyTurn) {
    document.getElementById('btn-toggle-acc')?.addEventListener('click', () => {
      state.showAccumulatedInPiccolo = !state.showAccumulatedInPiccolo;
      render();
    });
    document.getElementById('btn-toggle-sort')?.addEventListener('click', () => {
      state.stoppataSort = state.stoppataSort === 'rank' ? 'suit' : 'rank';
      render();
    });
    document.getElementById('btn-continue-showdown')?.addEventListener('click', handleContinueShowdown);

    if (!isMyTurn) return;

    const match = state.room.match;
    if (match.phase === 'punto_piccolo' || match.phase === 'punto_grosso') {
      const legal = Game.getLegalBetActions(state.room, state.localPlayerId);
      if (!legal) return;

      const inp = document.getElementById('inp-bet-amount');
      const syncBtnLabel = () => {
        const val = Math.max(legal.minRaiseTo, Math.min(legal.maxTotal, Math.floor(Number(inp?.value) || legal.minRaiseTo)));
        state.betAmountDraft = val;
        const btn = document.getElementById('btn-act-bet');
        if (btn) btn.textContent = `${legal.isOpening ? 'Punta' : 'Rilancia'} (${val})`;
      };
      inp?.addEventListener('input', syncBtnLabel);

      document.querySelectorAll('[data-bet-add]').forEach((b) => {
        b.addEventListener('click', () => {
          const add = Number(b.getAttribute('data-bet-add'));
          const cur = Math.floor(Number(inp?.value) || legal.minRaiseTo);
          const next = Math.min(legal.maxTotal, cur + add);
          if (inp) inp.value = next;
          syncBtnLabel();
        });
      });
      document.getElementById('btn-bet-max')?.addEventListener('click', () => {
        if (inp) inp.value = legal.maxTotal;
        syncBtnLabel();
      });

      document.getElementById('btn-act-check')?.addEventListener('click', () => handleBetAction({ type: 'check' }));
      document.getElementById('btn-act-fold')?.addEventListener('click', () => handleBetAction({ type: 'fold' }));
      document.getElementById('btn-act-call')?.addEventListener('click', () => handleBetAction({ type: 'call' }));
      document.getElementById('btn-act-allin')?.addEventListener('click', () => handleBetAction({ type: 'all_in' }));
      document.getElementById('btn-act-bet')?.addEventListener('click', () => {
        const val = Math.max(legal.minRaiseTo, Math.min(legal.maxTotal, Math.floor(Number(inp?.value) || legal.minRaiseTo)));
        handleBetAction({ type: legal.isOpening ? 'bet' : 'raise', amount: val });
      });
    } else if (match.phase === 'stoppata') {
      document.querySelectorAll('[data-card-id]').forEach((el) => {
        el.addEventListener('click', () => {
          handleStoppataAction({ type: 'play_card', cardId: el.getAttribute('data-card-id') });
        });
      });
      document.getElementById('btn-play-all-aces')?.addEventListener('click', () => {
        handleStoppataAction({ type: 'play_all_aces' });
      });
      document.querySelectorAll('[data-play-four]').forEach((el) => {
        el.addEventListener('click', () => {
          handleStoppataAction({ type: 'play_four_of_a_kind', rank: Number(el.getAttribute('data-play-four')) });
        });
      });
      document.getElementById('btn-play-3-aces')?.addEventListener('click', () => {
        handleStoppataAction({ type: 'play_three_aces_special' });
      });
      document.getElementById('btn-stoppata-pass')?.addEventListener('click', () => {
        handleStoppataAction({ type: 'pass' });
      });
    }
  }

  /* ---- Showdown Overlay ---- */
  function renderShowdownOverlay(res) {
    return `
      <div class="fixed inset-0 z-40 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
        <div class="gold-card w-full max-w-md max-h-[85vh] overflow-y-auto rounded-3xl p-5 space-y-3.5">
          <div class="text-center">
            <span class="inline-block rounded-full bg-amber-400/20 border border-amber-400/50 px-3 py-0.5 text-[10px] font-bold uppercase tracking-widest text-amber-200">${esc(res.label)}</span>
            <h3 class="mt-2 text-xl font-black text-amber-300">Vince ${esc(res.winnerName)}!</h3>
            <p class="mt-1 text-xs text-emerald-100/90 leading-relaxed">${esc(res.reasonText)}</p>
            <p class="mt-2 inline-flex items-center gap-1 rounded-full bg-emerald-950/90 border border-amber-400/40 px-3 py-1 text-sm font-black text-amber-300">+${res.totalWon} fiches</p>
          </div>

          ${res.entries && res.entries.length > 0 ? `
            <div class="space-y-2">
              ${res.entries.map((entry, idx) => {
                const isWin = idx === 0;
                const trioSet = new Set((entry.evaluation.cards || []).map((c) => c.id));
                return `
                  <div class="rounded-2xl border ${isWin ? 'border-amber-300 bg-emerald-900/60' : 'border-white/10 bg-black/30'} p-2.5">
                    <div class="flex items-center justify-between text-xs mb-1.5">
                      <span class="font-extrabold ${isWin ? 'text-amber-300' : 'text-white'}">${isWin ? '👑 ' : ''}${esc(entry.name)} <span class="text-[10px] font-normal text-emerald-200/70">(priorità ${entry.priority + 1}°)</span></span>
                      <span class="font-bold text-emerald-200">${entry.evaluation.count} di ${Game.SUIT_LABELS[entry.evaluation.suit]} · ${entry.evaluation.points} pt</span>
                    </div>
                    <div class="hand-scroll flex items-center gap-1">
                      ${entry.cards.map((c) => Cards.renderCardHTML(c, { size: 'xs', trioHighlight: trioSet.has(c.id) })).join('')}
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
          ` : ''}

          ${res.bustedIds && res.bustedIds.length > 0 ? `
            <div class="rounded-2xl border border-red-400/50 bg-red-950/65 px-3 py-2 text-center text-[11px] font-semibold text-red-100">
              Eliminati a 0 fiches (carte coperte): <strong>${res.bustedIds.map((id) => esc(Game.getPlayerName(state.room, id))).join(', ')}</strong>
            </div>
          ` : ''}

          <button type="button" id="btn-continue-showdown" class="gold-btn w-full rounded-2xl py-3 text-sm font-black">
            Continua
          </button>
        </div>
      </div>
    `;
  }

  /* ---- 4. RIEPILOGO FINE MANO ---- */
  function renderHandSummary() {
    const room = state.room;
    const match = room.match;
    const sum = match.handSummary;
    const host = isHost();
    const isEnding = Boolean(sum.willFinishMatch);

    appEl.innerHTML = `
      <div class="mx-auto flex w-full max-w-lg flex-1 flex-col px-3.5 py-3 pb-24 space-y-3">
        <div class="flex items-center justify-between gap-2">
          ${connectionBadgeHTML()}
          <button type="button" data-open-modal="leave_menu" class="inline-flex items-center gap-1.5 rounded-xl border border-red-400/40 bg-red-950/70 px-3 py-1.5 text-xs font-bold text-red-200 hover:bg-red-900/70 active:scale-95">
            <i data-lucide="log-out" class="h-3.5 w-3.5"></i>
            ${host ? 'Interrompi / Esci' : 'Abbandona'}
          </button>
        </div>

        <div class="gold-card rounded-3xl p-5 text-center">
          <p class="text-[10px] font-bold uppercase tracking-[0.2em] text-emerald-200/80">${formatMatchProgress(room)}</p>
          <h2 class="mt-1 text-2xl font-black text-amber-300">${esc(sum.title)}</h2>
          <p class="mt-1.5 text-xs text-emerald-100/90 leading-relaxed">${esc(sum.subtitle)}</p>
          ${sum.totalCollected > 0 ? `
            <p class="mt-3 inline-flex items-center gap-1.5 rounded-full bg-emerald-950/90 border border-amber-400/50 px-4 py-1 text-sm font-black text-amber-300">
              ${esc(sum.winnerName)} incassa +${sum.totalCollected}
            </p>
          ` : ''}
        </div>

        <div class="gold-card rounded-3xl p-4 space-y-2.5">
          <h3 class="text-xs font-black uppercase tracking-wider text-amber-200">Dettaglio Pagamenti</h3>
          ${sum.rows.map((r) => {
            const p = Game.getPlayerById(room, r.playerId);
            return `
              <div class="rounded-2xl border border-white/10 bg-black/25 p-3 space-y-1.5">
                <div class="flex items-center justify-between gap-2">
                  <div class="flex items-center gap-1.5 flex-wrap">
                    <span class="text-xs font-extrabold text-white">${esc(r.name)}</span>
                    ${r.strusht ? `<span class="rounded-full bg-amber-500/25 border border-amber-300/60 px-2 py-0.5 text-[9px] font-black text-amber-200">Strush't!</span>` : ''}
                    ${r.winnerCapped ? `<span class="rounded-full bg-sky-500/20 border border-sky-400/50 px-2 py-0.5 text-[9px] font-bold text-sky-200">Cap All-in (${r.winnerStakeCap})</span>` : ''}
                    ${r.capped ? `<span class="rounded-full bg-red-950 border border-red-400/50 px-2 py-0.5 text-[9px] font-bold text-red-200">Tutto il saldo</span>` : ''}
                  </div>
                  <div class="text-right shrink-0">
                    <span class="text-xs font-black ${r.paid > 0 ? 'text-red-300' : 'text-emerald-200'}">${r.paid > 0 ? '−' + r.paid : '0'}</span>
                    <p class="text-[9px] text-emerald-200/70">Saldo: ${p ? p.chips : 0}</p>
                  </div>
                </div>
                <p class="text-[10px] text-emerald-200/75">
                  ${r.remainingCards} ${r.remainingCards === 1 ? 'carta' : 'carte'} rimaste
                  ${r.pairs > 0 ? ` (${r.pairs} ${r.pairs === 1 ? 'coppia' : 'coppie'}${r.strusht ? ' + 1 dispari non pagata' : ''})` : r.strusht ? ' (1 dispari non pagata)' : ''}
                </p>
                ${r.hand && r.hand.length > 0 ? `
                  <div class="hand-scroll flex items-center gap-1">
                    ${sortCards(r.hand, 'rank').map((c) => Cards.renderCardHTML(c, { size: 'xs' })).join('')}
                  </div>
                ` : ''}
              </div>
            `;
          }).join('')}
        </div>

        ${sum.upcomingEliminatedIds && sum.upcomingEliminatedIds.length > 0 ? `
          <div class="rounded-2xl border border-red-400/50 bg-red-950/60 p-3 text-center text-xs text-red-100">
            <strong>Eliminati (sotto la misera di ${room.settings.misera}):</strong>
            ${sum.upcomingEliminatedIds.map((id) => esc(Game.getPlayerName(room, id))).join(', ')}
          </div>
        ` : ''}

        <div class="fixed bottom-0 left-0 right-0 z-20 border-t border-amber-400/20 bg-felt-950/95 px-4 pt-3 pb-[calc(env(safe-area-inset-bottom)+12px)] backdrop-blur">
          <div class="mx-auto max-w-lg">
            ${host ? `
              <button type="button" id="btn-next-hand" class="gold-btn w-full rounded-2xl py-3.5 text-sm font-black">
                ${isEnding ? 'Vedi Classifica Finale' : 'Prossima Mano'}
              </button>
            ` : `
              <div class="rounded-2xl border border-amber-400/25 bg-black/30 py-3 text-center text-xs font-semibold text-amber-200">
                In attesa che l'host avvii ${isEnding ? 'la classifica finale' : 'la prossima mano'}...
              </div>
            `}
          </div>
        </div>
      </div>
    `;

    document.getElementById('btn-next-hand')?.addEventListener('click', handleNextHand);
    bindCommonModalTriggers();
  }

  /* ---- 5. CLASSIFICA FINALE / PODIO ---- */
  function renderFinished() {
    const room = state.room;
    const standings = Game.getStandings(room);
    const host = isHost();
    const medals = ['🥇', '🥈', '🥉'];
    let reasonText = '';
    if (room.finishReason === 'last_player_standing') {
      reasonText = 'È rimasto un solo giocatore con fiches: vince la mano e la partita termina automaticamente!';
    } else if (room.finishReason === 'insufficient_players') {
      reasonText = 'Partita conclusa: meno di 3 giocatori rimasti con la misera.';
    } else if (room.finishReason === 'ended_by_host') {
      reasonText = 'Partita interrotta dall\'host.';
    } else if (room.finishReason === 'hands_completed') {
      const th = Math.max(1, Math.floor(Number(room.settings.totalHands) || 1));
      reasonText = th === 1 ? 'Completata 1 mano!' : `Completate tutte le ${th} mani!`;
    } else {
      reasonText = `Completati tutti i ${room.settings.totalRounds} giri di mazzieri!`;
    }

    appEl.innerHTML = `
      <div class="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center px-4 py-6 space-y-4">
        <div class="text-center">
          <p class="text-4xl mb-1">🏆</p>
          <h2 class="text-3xl font-black text-amber-300">Classifica Finale</h2>
          <p class="mt-1 text-xs text-emerald-200/85">${esc(reasonText)}</p>
        </div>

        <div class="gold-card rounded-3xl p-4 space-y-2">
          ${standings.map((p, idx) => {
            const delta = p.chips - room.settings.startingChips;
            return `
              <div class="flex items-center justify-between rounded-2xl border ${idx === 0 ? 'border-amber-300 bg-amber-400/15' : 'border-white/10 bg-black/25'} px-4 py-3">
                <div class="flex items-center gap-3 min-w-0">
                  <span class="text-xl w-7 text-center shrink-0">${medals[idx] || (idx + 1) + '°'}</span>
                  <div class="min-w-0">
                    <p class="truncate text-sm font-black text-white">${esc(p.name)}</p>
                    <p class="text-[10px] ${delta >= 0 ? 'text-emerald-300' : 'text-red-300'} font-semibold">
                      ${delta >= 0 ? '+' + delta : delta} rispetto all'inizio${p.eliminated ? ' · Eliminato' : ''}
                    </p>
                  </div>
                </div>
                <span class="text-lg font-black text-amber-300 shrink-0">${p.chips}</span>
              </div>
            `;
          }).join('')}
        </div>

        <div class="space-y-2">
          ${host ? `
            <button type="button" id="btn-back-lobby" class="gold-btn w-full rounded-2xl py-3.5 text-sm font-black">
              Nuova Partita (stessa stanza)
            </button>
          ` : `
            <div class="rounded-2xl border border-amber-400/25 bg-black/30 py-3 text-center text-xs font-semibold text-amber-200">
              L'host può avviare una nuova partita nella stessa stanza.
            </div>
          `}
          <button type="button" id="btn-leave-final" class="w-full rounded-2xl border border-white/15 bg-black/25 py-3 text-xs font-bold text-emerald-100">
            Torna alla Home
          </button>
        </div>
      </div>
    `;

    document.getElementById('btn-back-lobby')?.addEventListener('click', handleBackToLobby);
    document.getElementById('btn-leave-final')?.addEventListener('click', handleAbandonMatch);
  }

  /* ---- MODALI (Regolamento & Classifica live) ---- */
  function bindCommonModalTriggers() {
    document.querySelectorAll('[data-open-modal]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.activeModal = btn.getAttribute('data-open-modal');
        renderModal();
        refreshIcons();
      });
    });
  }

  function renderModal() {
    if (!state.activeModal) {
      modalRoot.innerHTML = '';
      return;
    }

    if (state.activeModal === 'standings' && state.room) {
      const list = Game.getStandings(state.room);
      modalRoot.innerHTML = `
        <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm" id="modal-backdrop">
          <div class="gold-card w-full max-w-sm rounded-3xl p-4 space-y-3">
            <div class="flex items-center justify-between">
              <h3 class="text-base font-black text-amber-300">Classifica Fiches</h3>
              <button type="button" id="btn-close-modal" class="rounded-lg p-1 text-emerald-200 hover:bg-white/10"><i data-lucide="x" class="h-4 w-4"></i></button>
            </div>
            <div class="space-y-1.5">
              ${list.map((p, idx) => `
                <div class="flex items-center justify-between rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-xs">
                  <span class="font-bold text-white">${idx + 1}. ${esc(p.name)}${p.eliminated ? ' <span class="text-red-300">(Out)</span>' : ''}</span>
                  <span class="font-black text-amber-300">${p.chips} 💰</span>
                </div>
              `).join('')}
            </div>
          </div>
        </div>
      `;
    } else if (state.activeModal === 'rules') {
      modalRoot.innerHTML = `
        <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm" id="modal-backdrop">
          <div class="gold-card w-full max-w-md max-h-[84vh] overflow-y-auto rounded-3xl p-4 space-y-3 text-xs text-emerald-100/90 leading-relaxed">
            <div class="flex items-center justify-between sticky top-0 z-10 -mx-4 -mt-4 px-4 pt-4 pb-2.5 bg-felt-900/95 backdrop-blur border-b border-amber-400/20 rounded-t-3xl">
              <h3 class="text-base font-black text-amber-300">Regolamento — La Stoppa</h3>
              <button type="button" id="btn-close-modal" class="rounded-lg p-1 text-emerald-200 hover:bg-white/10"><i data-lucide="x" class="h-4 w-4"></i></button>
            </div>

            <div class="rounded-2xl border border-white/10 bg-black/25 p-3 space-y-1">
              <p class="font-bold text-amber-200">1. Cos'è e obiettivo del gioco</p>
              <p><strong>La Stoppa</strong> è un gioco di carte italiano per <strong>3–6 giocatori</strong> con fiches virtuali.</p>
              <p>L'obiettivo è accumulare più fiches possibili al termine della partita vincendo i piatti di ogni mano (Punti Piccoli, Punto Grosso) e scartando per primi tutte le proprie carte nella fase finale (La Stoppata).</p>
            </div>

            <div class="rounded-2xl border border-white/10 bg-black/25 p-3 space-y-2">
              <p class="font-bold text-amber-200">2. Come si divide ogni mano (le 3 fasi)</p>
              <p>All'inizio di ogni mano tutti i giocatori versano la <strong>misera</strong> (quota d'ingresso), che forma il piatto diviso in <strong>Punti Piccoli</strong> e <strong>1 Punto Grosso</strong>. Il primo mazziere è estratto a caso, poi ruota. Parla per primo il giocatore subito dopo il mazziere (<strong>di mano</strong>, priorità 1°) fino al mazziere (ultimo).</p>
              <div class="space-y-1.5 pl-1">
                <p><strong class="text-amber-100">1. Punti Piccoli</strong> — Le carte vengono distribuite a piccoli gruppi (es. 3 alla volta). Per ogni distribuzione si fa un giro di puntate solo sulle carte appena ricevute. Chi vince incassa il Punto Piccolo + le puntate del giro. Le carte ricevute non si scartano: restano in mano e si sommano a quelle dei giri successivi.</p>
                <p><strong class="text-amber-100">2. Punto Grosso</strong> — Completata la distribuzione, si fa un ultimo giro di puntate valutando l'<strong>intera mano accumulata</strong>. Chi vince incassa il Punto Grosso + le puntate del giro.</p>
                <div class="rounded-xl border border-emerald-400/25 bg-emerald-950/60 p-2.5 space-y-1">
                  <p><strong class="text-amber-100">3. La Stoppata</strong> — Conclusi i giri di puntate, tutti giocano usando l'intera mano di carte accumulata: lo scopo di questa fase è <strong>liberarsi di tutte le proprie carte prima degli avversari</strong>:</p>
                  <ul class="list-disc pl-4 space-y-1 text-[11px] text-emerald-100/90">
                    <li>Il giocatore di mano apre calando sul tavolo <strong>una carta a sua scelta</strong>.</li>
                    <li>Da quel momento si procede a turno calando una carta del <strong>valore numerico immediatamente successivo in ordine crescente, indipendentemente dal seme</strong> (conta unicamente il numero/valore della carta, il seme non ha alcuna importanza).</li>
                    <li>Se un valore non è più nelle mani di nessuno, viene saltato in automatico; chi non possiede la carta richiesta <strong>passa il turno</strong>.</li>
                    <li>Chi cala il valore più alto ancora presente in gioco chiude la scala e <strong>riapre subito</strong> con qualsiasi carta.</li>
                    <li><strong>Mosse speciali</strong>: puoi calare <strong>tutti gli Assi</strong> insieme in apertura o sopra un altro Asso, e <strong>tutt'e 4 le carte dello stesso valore</strong> insieme in un colpo solo.</li>
                  </ul>
                </div>
              </div>
            </div>

            <div class="rounded-2xl border border-white/10 bg-black/25 p-3 space-y-1.5">
              <p class="font-bold text-amber-200">3. Criteri di vittoria</p>
              <ul class="space-y-1.5 text-[11px]">
                <li><strong class="text-amber-100">Punti Piccoli e Punto Grosso</strong>:
                  <ul class="list-disc pl-4 mt-0.5 space-y-0.5">
                    <li>Se tutti gli altri lasciano (Fold), vince l'ultimo giocatore rimasto.</li>
                    <li>Se nessuno punta (tutti fanno Passo), vince il <strong>mazziere</strong> senza mostrare le carte.</li>
                    <li>Altrimenti si va allo <strong>showdown</strong> e vince, in ordine: <strong>1)</strong> chi ha <strong>più carte dello stesso seme</strong> (massimo 3); <strong>2)</strong> a parità di numero, la <strong>somma punti Primiera</strong> più alta; <strong>3)</strong> a parità perfetta, chi ha <strong>priorità di mano</strong> (servito prima).</li>
                  </ul>
                </li>
                <li><strong class="text-amber-100">La Stoppata</strong>: vince subito chi resta senza carte in mano! Ogni altro giocatore gli paga <strong>1 misera per ogni coppia di carte rimaste</strong>; l'eventuale carta dispari non si paga (<strong>Strush't!</strong>). Se chi vince ha meno fiches del dovuto, vale il <strong>tetto simmetrico All-in</strong>: da ciascun avversario incassa al massimo il proprio saldo pre-vittoria (stessa regola per <em>Poverello</em> e <em>Ricchezza</em>). Se il giocatore di mano chiude tutte le carte al primo turno senza che nessuno passi è <strong>Stoppata di Mano</strong>.
                  <span class="block mt-1 rounded-lg bg-emerald-950/70 border border-emerald-400/20 px-2 py-1 text-emerald-100/85"><em>Esempio:</em> con misera 10 e 5 carte rimaste paghi 20 (2 coppie) e la 5ª carta è <em>Strush't!</em> (gratuita).</span>
                </li>
                <li><strong class="text-amber-100">Vittoria della partita</strong>: termina al completamento dei <strong>giri di mazzieri</strong> o del <strong>numero di mani</strong> scelti in lobby, subito se resta <strong>1 solo giocatore</strong> con fiches, oppure a fine mano se restano <strong>meno di 3 giocatori</strong> con fiches sufficienti per la misera. Vince chi ha più fiches in classifica finale.</li>
              </ul>
            </div>

            <div class="rounded-2xl border border-white/10 bg-black/25 p-3 space-y-1.5">
              <p class="font-bold text-amber-200">4. Punteggi Primiera (Punti Piccoli e Punto Grosso)</p>
              <p>Valore delle carte per il calcolo del punto (si sommano al massimo le <strong>3 carte migliori dello stesso seme</strong>):</p>
              <p class="font-semibold text-white">7 = 21 · 6 = 18 · Asso = 16 · 5 = 15 · 4 = 14 · 3 = 13 · 2 = 12 · Fante / Cavallo / Re = 10</p>
              <p>Punteggio massimo: <strong>55 pt</strong> (7 + 6 + Asso dello stesso seme).</p>
              <p class="rounded-lg bg-emerald-950/70 border border-emerald-400/20 px-2 py-1 text-[11px] text-emerald-100/85"><em>Esempio:</em> 3 carte di Coppe (7 + 6 + 2 = 51 pt) battono 2 carte di Denari (7 + 6 = 39 pt), perché conta prima il numero di carte dello stesso seme.</p>
            </div>

            <div class="rounded-2xl border border-white/10 bg-black/25 p-3 space-y-1">
              <p class="font-bold text-amber-200">5. Mazzo e distribuzione carte</p>
              <ul class="space-y-0.5 text-[11px]">
                <li><strong>3 giocatori</strong>: 39 carte (−1 Re casuale) · 13 carte/gioc. · giri <code class="rounded bg-black/40 px-1">3-3-3-3-1</code></li>
                <li><strong>4 giocatori</strong>: 40 carte · 10 carte/gioc. · giri <code class="rounded bg-black/40 px-1">3-3-3-1</code></li>
                <li><strong>5 giocatori</strong>: 40 carte · 8 carte/gioc. · giri <code class="rounded bg-black/40 px-1">3-3-2</code></li>
                <li><strong>6 giocatori</strong>: 36 carte (−tutti e 4 i Re) · 6 carte/gioc. · giri <code class="rounded bg-black/40 px-1">3-3</code></li>
              </ul>
            </div>

            <div class="rounded-2xl border border-white/10 bg-black/25 p-3 space-y-1.5">
              <p class="font-bold text-amber-200">6. Puntate e All-in (pareggio al tavolo)</p>
              <p>Non esistono debiti né ricariche. Nei giri di puntata puoi fare <strong>Passo</strong> (se nessuno ha puntato), <strong>Punta/Rilancia</strong>, <strong>Vedi</strong>, <strong>Lascia</strong> o <strong>All-in</strong>.</p>
              <p>Se vuoi giocare ma hai meno fiches della puntata corrente, vai in <strong>All-in</strong>: la puntata del giro scende al tuo saldo per tutti, i rilanci si bloccano e l'eccesso viene subito restituito agli altri.</p>
              <p class="rounded-lg bg-emerald-950/70 border border-emerald-400/20 px-2 py-1 text-[11px] text-emerald-100/85"><em>Esempio:</em> puntata a 20, vai All-in con 12 → tutti pareggiano a 12 e chi aveva messo 20 recupera subito 8 fiches.</p>
            </div>

            <div class="rounded-2xl border border-white/10 bg-black/25 p-3 space-y-1.5">
              <p class="font-bold text-amber-200">7. Casi speciali e varianti (configurabili in lobby)</p>
              <p>Prima della Stoppata si verificano eventuali mani speciali:</p>
              <ul class="list-disc pl-4 space-y-1 text-[11px]">
                <li><strong>Ricchezza (4 Re)</strong> <em>(attivo di default, off a 6 gioc.)</em>: precede il Poverello; la Stoppata non si gioca e ogni altro giocatore versa la misera al titolare.</li>
                <li><strong>Poverello / Misera (0 figure)</strong> <em>(attivo di default)</em>: senza Fanti, Cavalli né Re la Stoppata non si gioca e ogni altro giocatore versa la misera al titolare.</li>
                <li><strong>Varianti opzionali</strong>: annullamento Stoppata senza pagamento con <em>3 Due senza Re</em>, <em>3 Assi senza Re</em> o <em>4 Assi senza Re</em>; possibilità di calare <em>3+ Assi senza Re</em> fuori sequenza.</li>
              </ul>
            </div>

            <div class="rounded-2xl border border-white/10 bg-black/25 p-3 space-y-1">
              <p class="font-bold text-amber-200">8. Regole della partita online</p>
              <ul class="list-disc pl-4 space-y-1 text-[11px]">
                <li><strong>Durata e budget</strong>: scelta dall'host in lobby tra <em>Giri di mazzieri</em> o <em>Numero di mani</em>; il budget iniziale deve essere almeno <strong>10× la misera</strong>.</li>
                <li><strong>Eliminazione</strong>: chi scende a <strong>0 fiches</strong> durante una mano viene eliminato subito dopo quel giro e le sue carte vengono coperte (non riceve altre carte e non gioca la Stoppata). Se resta <strong>1 solo giocatore</strong> con fiches vince la mano (inclusi i piatti residui) e la partita termina subito; se ne restano <strong>2</strong> si completa la mano e poi la partita termina per giocatori insufficienti; se ne restano <strong>3 o più</strong> si continua e dalla mano successiva il mazzo viene adattato al nuovo numero di giocatori. Chi resta sotto la misera tra una mano e l'altra viene eliminato come spettatore.</li>
                <li><strong>Timer per mossa</strong>: se attivo (30s / 60s / 90s), allo scadere esegue Passo/Lascia nelle puntate o una mossa automatica nella Stoppata.</li>
                <li><strong>Abbandono o disconnessione</strong>: se un giocatore esce o perde la connessione, un <strong>Bot</strong> gioca al suo posto (mantenendo carte e fiches) finché non rientra in partita o la partita non termina. Se esce l'host, il ruolo passa in automatico a un altro giocatore connesso.</li>
              </ul>
            </div>

            <div class="rounded-2xl border border-amber-400/35 bg-black/35 p-3">
              <p class="font-bold text-amber-300">Avviso 18+ · Fiches virtuali &amp; gioco responsabile</p>
              <p class="mt-1 text-[11px] text-emerald-100/85">
                Applicazione a puro scopo ricreativo (consigliato 18+). Tutte le puntate usano <strong>fiches virtuali</strong> prive di valore monetario: nessun denaro reale e nessuna vincita in denaro. Gioca sempre responsabilmente.
              </p>
            </div>
          </div>
        </div>
      `;
    } else if (state.activeModal === 'leave_menu' && state.room) {
      const host = isHost();
      const otherHumans = (state.room.players || []).filter((p) => !p.isBot && p.id !== state.localPlayerId);
      const abandonDesc = state.room.isLocal
        ? 'Torna alla schermata Home.'
        : otherHumans.length > 0
          ? `Trasferisce l'Host a ${esc(otherHumans[0].name)} e mette un Bot al tuo posto finché non rientri o finisce la partita.`
          : 'Un Bot prende il tuo posto finché non rientri o finisce la partita.';

      modalRoot.innerHTML = host ? `
        <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm" id="modal-backdrop">
          <div class="gold-card w-full max-w-sm rounded-3xl p-5 space-y-3">
            <div class="flex items-center justify-between">
              <h3 class="text-base font-black text-amber-300">Gestione Partita</h3>
              <button type="button" id="btn-close-modal" class="rounded-lg p-1 text-emerald-200 hover:bg-white/10"><i data-lucide="x" class="h-4 w-4"></i></button>
            </div>
            <p class="text-xs text-emerald-100/85">Scegli come vuoi procedere:</p>
            <div class="space-y-2">
              <button type="button" id="btn-end-match-now" class="w-full rounded-2xl border border-amber-400/50 bg-amber-500/20 px-4 py-3 text-left hover:bg-amber-500/30 active:scale-[0.99]">
                <span class="block text-sm font-black text-amber-200">Termina partita ora</span>
                <span class="block text-[10px] text-amber-100/80">Mostra subito la Classifica Finale a tutti</span>
              </button>
              <button type="button" id="btn-abort-to-lobby" class="w-full rounded-2xl border border-emerald-400/40 bg-emerald-900/70 px-4 py-3 text-left hover:bg-emerald-800/80 active:scale-[0.99]">
                <span class="block text-sm font-black text-emerald-100">Torna in Lobby</span>
                <span class="block text-[10px] text-emerald-200/80">Interrompe la partita e riporta gli stessi giocatori in lobby</span>
              </button>
              <button type="button" id="btn-abandon-room" class="w-full rounded-2xl border border-red-400/45 bg-red-950/75 px-4 py-3 text-left hover:bg-red-900/75 active:scale-[0.99]">
                <span class="block text-sm font-black text-red-200">Abbandona stanza</span>
                <span class="block text-[10px] text-red-100/80">${abandonDesc}</span>
              </button>
            </div>
            <button type="button" id="btn-cancel-leave" class="w-full rounded-xl border border-white/15 bg-black/25 py-2.5 text-xs font-bold text-emerald-100 hover:bg-white/10">
              Annulla
            </button>
          </div>
        </div>
      ` : `
        <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm" id="modal-backdrop">
          <div class="gold-card w-full max-w-sm rounded-3xl p-5 space-y-3.5">
            <div class="flex items-center justify-between">
              <h3 class="text-base font-black text-amber-300">Abbandona Partita</h3>
              <button type="button" id="btn-close-modal" class="rounded-lg p-1 text-emerald-200 hover:bg-white/10"><i data-lucide="x" class="h-4 w-4"></i></button>
            </div>
            <p class="text-xs text-emerald-100/90 leading-relaxed">
              Vuoi abbandonare la partita? Un <strong>Bot</strong> giocherà al tuo posto finché non rientri nella stanza o la partita non termina.
            </p>
            <div class="grid grid-cols-2 gap-2">
              <button type="button" id="btn-cancel-leave" class="rounded-xl border border-white/15 bg-black/30 py-2.5 text-xs font-bold text-emerald-100 hover:bg-white/10">
                Annulla
              </button>
              <button type="button" id="btn-abandon-room" class="rounded-xl border border-red-400/50 bg-red-900/85 py-2.5 text-xs font-black text-red-100 hover:bg-red-800">
                Abbandona partita
              </button>
            </div>
          </div>
        </div>
      `;
    }

    document.getElementById('btn-end-match-now')?.addEventListener('click', handleEndMatchEarly);
    document.getElementById('btn-abort-to-lobby')?.addEventListener('click', handleAbortToLobby);
    document.getElementById('btn-abandon-room')?.addEventListener('click', handleAbandonMatch);
    document.getElementById('btn-cancel-leave')?.addEventListener('click', () => {
      state.activeModal = null;
      renderModal();
    });
    document.getElementById('btn-close-modal')?.addEventListener('click', () => {
      state.activeModal = null;
      renderModal();
    });
    document.getElementById('modal-backdrop')?.addEventListener('click', (e) => {
      if (e.target.id === 'modal-backdrop') {
        state.activeModal = null;
        renderModal();
      }
    });
  }

  /* ---- Bootstrap inizializzazione ---- */
  function init() {
    Sync.onConnectionStatusChange((st) => {
      state.connStatus = st;
      if (state.view === 'home' || (state.room && state.room.status === 'lobby')) {
        render();
      }
    });

    document.addEventListener('visibilitychange', () => {
      if (
        document.visibilityState === 'visible' &&
        state.view === 'room' &&
        state.roomCode &&
        !(state.room && state.room.isLocal)
      ) {
        sendOwnHeartbeat();
        Sync.refreshRoom(state.roomCode).then(() => {
          scheduleBotTurnIfNeeded();
          syncTurnTimer();
          syncPresenceMonitoring();
          reclaimLocalPlayerControl();
        });
      }
    });

    window.addEventListener('online', () => {
      if (
        state.view === 'room' &&
        state.roomCode &&
        !(state.room && state.room.isLocal)
      ) {
        sendOwnHeartbeat();
        Sync.refreshRoom(state.roomCode, { force: true }).then(() => {
          scheduleBotTurnIfNeeded();
          syncTurnTimer();
          syncPresenceMonitoring();
          reclaimLocalPlayerControl();
        });
      }
    });

    window.addEventListener('pagehide', () => {
      if (
        state.view === 'room' &&
        state.roomCode &&
        isActiveOnlineMatch(state.room)
      ) {
        sendOwnHeartbeat(0);
      }
    });

    const urlCode = Sync.getRoomCodeFromUrl();
    if (urlCode) {
      state.joinCodeInput = urlCode;
      // Se il giocatore ha già un nickname salvato ed era nella stessa stanza, rientra subito!
      if (Sync.isFirebaseConfigured() && state.savedRoomCode === urlCode && state.nickname) {
        render();
        handleJoinRoom(urlCode);
        return;
      }
    }

    render();
  }

  // Esposizione minima per debug/QA manuale
  window.StoppaApp = {
    getState: () => state,
    refresh: render
  };

  init();
})();
