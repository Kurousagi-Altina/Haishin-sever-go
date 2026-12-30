/* 雀谱 v2：社群、动态规则、事后核查与可撤销认领。 */
(function () {
  'use strict';
  var SEATS = ['东', '南', '西', '北'];
  var OCR_POSITIONS = {left: '屏幕左侧', top: '屏幕上方', right: '屏幕右侧', bottom: '屏幕下方'};
  var state = {
    token: loadToken(), user: null, personalStats: null, table: null,
    authMode: 'login', photo: '', ocrScores: [], gameTypeFilter: '',
    photoUploading: false, toastTimer: null, candidates: {}, candidateTimer: null,
    candidateSequence: 0, currentRule: null, createAfterBind: false,
    ocrBottomSeat: 0, ocrAssignments: {}, rosterExpanded: false
  };

  function loadToken() { try { return localStorage.getItem('mahjongToken') || ''; } catch (e) { return ''; } }
  function saveToken(token) { state.token = token || ''; try { if (token) localStorage.setItem('mahjongToken', token); else localStorage.removeItem('mahjongToken'); } catch (e) {} }
  async function api(path, options) {
    options = options || {}; var headers = Object.assign({}, options.headers || {});
    if (state.token) headers.Authorization = 'Bearer ' + state.token;
    if (options.body && !(options.body instanceof FormData)) headers['Content-Type'] = 'application/json';
    var response = await fetch('/api/mahjong/' + path, Object.assign({}, options, {headers: headers}));
    var data = {}; try { data = await response.json(); } catch (e) {}
    if (!response.ok) {
      if (response.status === 401 && path !== 'login' && path !== 'register') { saveToken(''); state.user = null; renderHeader(); }
      var err = new Error(data.error || ('请求失败（' + response.status + '）')); err.status = response.status; err.data = data; throw err;
    }
    return data;
  }
  function toast(message, error) { var el = $('toast'); el.textContent = message; el.classList.toggle('error', !!error); el.classList.add('show'); clearTimeout(state.toastTimer); state.toastTimer = setTimeout(function () { el.classList.remove('show'); }, 3500); }
  function showDialog(id) { if (!$(id).open) $(id).showModal(); }
  function closeDialog(id) { if ($(id).open) $(id).close(); }
  function setBusy(button, busy, text) { if (!button) return; if (busy) { button.dataset.oldText = button.textContent; button.textContent = text || '处理中…'; button.disabled = true; } else { button.textContent = button.dataset.oldText || button.textContent; button.disabled = false; } }
  function nameKey(value) { return String(value || '').trim().toLowerCase().replace(/\s+/g, ' '); }
  function htmlAttr(value) { return escapeHtml(String(value == null ? '' : value)).replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
  function fmtPT(value) { var n = Math.round((Number(value) || 0) * 10) / 10; return ((n > 0 ? '+' : '') + n.toFixed(1)).replace('-', '−'); }
  function ptClass(value) { return Number(value) >= 0 ? 'positive' : 'negative'; }
  function fmtNumber(value) { return Number(value || 0).toLocaleString('zh-CN'); }
  function fmtPercent(value) { return (Number(value) || 0).toFixed(1) + '%'; }
  function fmtDate(value) { return String(value || '').replace('T', ' ').replace(/:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:?\d\d)?$/, '').slice(0, 16); }
  function localDateTimeValue() { var d = new Date(), pad = function (n) { return String(n).padStart(2, '0'); }; return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  function visibilityName(v) { return v === 'searchable' ? '搜索可见' : '公开'; }
  function roleName(r) { return {creator: '创建者', admin: '管理员', super: '超级管理员', participant: '参赛者'}[r] || ''; }
  function tileFace(id, fallback) { return window.MJTiles ? window.MJTiles.face(id) : fallback; }
  function seatTile(seat, size) { return '<span class="tile ' + (size || 'tile-xs') + '">' + tileFace(27 + seat, SEATS[seat]) + '</span>'; }
  function initial(name) { return Array.from(String(name || '').trim())[0] || ''; }
  // 动效属于可选增强：fx.js 未加载或失败时静默跳过。
  function fx(root, stagger) { var f = window.MahjongFX; if (!f) return; f.reveal(root); f.countUp(root, stagger); }
  function celebrate() { var f = window.MahjongFX; if (f && f.burst) f.burst(window.innerWidth / 2, window.innerHeight * .42); }

  function renderHeader() {
    var logged = !!state.user;
    $('loginBtn').classList.toggle('hidden', logged); $('registerBtn').classList.toggle('hidden', logged); $('logoutBtn').classList.toggle('hidden', !logged);
    $('userBadge').classList.toggle('hidden', !logged); $('bindBtn').classList.toggle('hidden', !logged || !!(state.user && state.user.main_user_id));
    if (logged) {
      $('userBadge').textContent = state.user.username;
      var small = document.createElement('small');
      small.textContent = state.user.super_admin ? '雀谱超级管理员' : (state.user.main_username ? '已绑定主站 · ' + state.user.main_username : '未绑定主站');
      $('userBadge').appendChild(small);
    } else $('userBadge').textContent = '';
    $('dashboard').classList.toggle('hidden', !logged);
  }
  async function loadMe() {
    if (!state.token) { state.user = null; renderHeader(); return; }
    try { var data = await api('me'); state.user = data.user; state.personalStats = data.stats; } catch (e) { state.user = null; state.personalStats = null; }
    renderHeader();
  }
  async function loadDashboard() {
    if (!state.user) { $('dashboard').classList.add('hidden'); return; }
    $('dashboard').classList.remove('hidden'); renderPersonalStats();
    try {
      var data = await api('tables'), tables = data.tables || [];
      $('myTables').innerHTML = tables.length ? tables.map(function (t, i) { return communityCard(t, true, i); }).join('') : '<div class="empty-card">还没有创建、管理或参与社群。可从上方目录查找并直接提交成绩。</div>';
      fx($('myTables'));
    } catch (e) { toast(e.message, true); }
  }
  function renderPersonalStats() {
    var s = state.personalStats || {};
    $('personalStats').innerHTML = '<span class="personal-stat">跨社群对局<strong data-count="' + (s.games || 0) + '">' + (s.games || 0) + '</strong></span><span class="personal-stat">累计 PT<strong class="' + ptClass(s.total_pt) + '" data-count="' + Number(s.total_pt || 0) + '" data-fmt="pt">' + fmtPT(s.total_pt) + '</strong></span><span class="personal-stat">平均顺位<strong>' + (s.games ? Number(s.average_rank).toFixed(2) : '—') + '</strong></span>' + (state.user.main_username ? '<span class="personal-stat">主站身份<strong>' + escapeHtml(state.user.main_username) + '</strong></span>' : '');
    fx($('personalStats'), 80);
  }
  function communityCard(t, mine, index) {
    return '<button class="table-card spot" style="--i:' + ((index || 0) % 12) + '" data-reveal data-open-table="' + t.id + '" type="button"><span class="table-card-id">COMMUNITY #' + t.id + ' · ' + visibilityName(t.visibility) + (mine && t.role ? ' · ' + roleName(t.role) : '') + '</span><h3>' + escapeHtml(t.name) + '</h3>' + (t.creator ? '<span class="muted">创建者 ' + escapeHtml(t.creator) + '</span>' : '') + '<div class="table-card-meta"><span>' + t.player_count + ' 个身份</span><span>' + t.game_count + ' 局记录 →</span></div></button>';
  }
  async function loadCommunities(query) {
    $('communityDirectory').innerHTML = '<div class="empty-card">正在查找社群…</div>';
    try {
      var data = await api('communities' + (query ? '?q=' + encodeURIComponent(query) : '')), list = data.communities || [];
      $('communityDirectory').innerHTML = list.length ? list.map(function (t, i) { return communityCard(t, false, i); }).join('') : '<div class="empty-card">' + (query ? '没有匹配的社群。可检查名称，或向组织者索取公开链接。' : '暂无公开社群。搜索可见社群请输入名称或创建者。') + '</div>';
      fx($('communityDirectory'));
    } catch (e) { $('communityDirectory').innerHTML = '<div class="empty-card">' + escapeHtml(e.message) + '</div>'; }
  }

  function parseCommunityID(value) { var text = String(value || '').trim(), m = text.match(/[?&](?:community|table)=(\d+)/); if (m) return Number(m[1]); m = text.match(/^(\d+)$/); return m ? Number(m[1]) : 0; }
  function communityPath(id) { return 'community?id=' + id + (state.gameTypeFilter ? '&type=' + state.gameTypeFilter : ''); }
  function validGameTypeFilter(rule, current) {
    if (rule.allow_east && rule.allow_hanchan) return current === 'east' || current === 'hanchan' ? current : '';
    if (rule.allow_east) return 'east';
    if (rule.allow_hanchan) return 'hanchan';
    return '';
  }
  async function openTable(id, push) {
    if (!id) return; if (!state.table || state.table.id !== Number(id)) state.rosterExpanded = false;
    $('homeView').classList.add('hidden'); $('tableView').classList.remove('hidden'); $('tableLoading').classList.remove('hidden'); $('tableContent').classList.add('hidden');
    if (push !== false) history.pushState({community: id}, '', '/mahjong/?community=' + id); window.scrollTo(0, 0);
    try {
      var data = await api(communityPath(id)), corrected = validGameTypeFilter(data.table.rule, state.gameTypeFilter);
      if (corrected !== state.gameTypeFilter) { state.gameTypeFilter = corrected; data = await api(communityPath(id)); }
      state.table = data.table; renderTable();
    } catch (e) { toast(e.message, true); goHome(); }
  }
  function goHome(push) { state.table = null; state.gameTypeFilter = ''; $('tableView').classList.add('hidden'); $('homeView').classList.remove('hidden'); if (push !== false) history.pushState({}, '', '/mahjong/'); renderHeader(); loadDashboard(); loadCommunities($('communitySearchInput').value.trim()); }

  function ruleSummary(r) {
    var rounding = {none: '不取整', up: '向上切上', nearest: '四舍五入', down: '向下取整'}[r.rounding || 'none'];
    return fmtNumber(r.start_score) + ' 起始 · ' + fmtNumber(r.return_score) + ' 返点 · 马点 ' + r.uma.map(function (v) { return fmtPT(v); }).join('/') + ' · Oka ' + fmtPT(r.oka) + ' · ' + (r.tobi ? '记录击飞' : '不记击飞') + ' · ' + rounding + (r.rounding !== 'none' ? '（' + r.rounding_unit + ' 点）' : '');
  }
  function renderTable() {
    var t = state.table; $('tableLoading').classList.add('hidden'); $('tableContent').classList.remove('hidden');
    $('tableIdLabel').textContent = '#' + t.id; $('tableName').textContent = t.name; $('tableGlyph').textContent = initial(t.name) || '雀';
    $('tableMeta').textContent = visibilityName(t.visibility) + ' · ' + t.players.length + ' 个牌友身份 · ' + t.games.length + (t.games.length >= 100 ? '+' : '') + ' 局';
    $('communityAdmins').innerHTML = (t.admins || []).map(function (a) { return '<span>' + escapeHtml(a.username) + ' <small>' + roleName(a.role) + '</small></span>'; }).join('');
    $('recordGameBtn').classList.toggle('hidden', !t.can_submit); $('loginToRecordBtn').classList.toggle('hidden', !!state.user);
    $('communitySettingsBtn').classList.toggle('hidden', !t.can_manage); $('addGuestBtn').classList.toggle('hidden', !state.user);
    $('ruleBanner').textContent = ruleSummary(t.rule) + '。同分按东→南→西→北；新对局提交即入账，管理员事后核查。';
    renderTypeFilter(); renderPodium(); renderRoster(); renderClaims(); renderStandings(); renderGames(); resetCandidates();
    fx($('tableContent'));
  }
  // 前三名领奖台：纯展示，完整数据仍在下方排行榜。
  function renderPodium() {
    var el = $('podium'), ranked = (state.table.stats || []).filter(function (s) { return s.games > 0; }).slice(0, 3);
    if (ranked.length < 3) { el.classList.add('hidden'); el.innerHTML = ''; return; }
    el.innerHTML = [1, 0, 2].map(function (idx, slot) {
      var s = ranked[idx], rank = idx + 1;
      return '<div class="podium-card rank-' + rank + '" style="--i:' + slot + '"><span class="podium-rank">' + rank + '</span><span class="podium-name">' + escapeHtml(s.nickname) + '</span><strong class="podium-pt ' + ptClass(s.total_pt) + '" data-count="' + Number(s.total_pt) + '" data-fmt="pt">' + fmtPT(s.total_pt) + '</strong><small>' + s.games + ' 局 · 平均 ' + s.average_rank.toFixed(2) + ' 位 · 一位率 ' + fmtPercent(s.top_rate) + '</small><span class="podium-pillar">' + ['', 'CHAMPION', 'SECOND', 'THIRD'][rank] + '</span></div>';
    }).join('');
    el.classList.remove('hidden');
  }
  function renderTypeFilter() {
    var r = state.table.rule, current = state.gameTypeFilter, options = [];
    if (r.allow_east && r.allow_hanchan) options.push('<option value="">东风 + 东南</option>');
    if (r.allow_east) options.push('<option value="east">仅东风战</option>');
    if (r.allow_hanchan) options.push('<option value="hanchan">仅东南战</option>');
    $('statsTypeFilter').innerHTML = options.join('');
    current = validGameTypeFilter(r, current);
    state.gameTypeFilter = current; $('statsTypeFilter').value = current;
  }
  var ROSTER_LIMIT = 15;
  function renderRoster() {
    var t = state.table, all = t.players || [], folded = all.length > ROSTER_LIMIT && !state.rosterExpanded, shown = folded ? all.slice(0, ROSTER_LIMIT) : all;
    var html = shown.map(function (p) {
      var status = p.guest ? '游客' : '注册账号', bound = p.bound ? ' <span class="bound-mark" title="已绑定主站：' + htmlAttr(p.main_username || '') + '">◆</span>' : '';
      var claim = state.user && p.guest ? '<button class="claim-btn" data-claim-player="' + p.id + '" type="button">认领</button>' : '';
      var remove = t.can_manage && p.guest ? '<button class="player-remove" data-remove-player="' + p.id + '" type="button" title="清除游客身份及其对局记录">清除</button>' : '';
      return '<span class="player-chip ' + (p.guest ? 'guest' : '') + '"><span class="player-avatar">' + escapeHtml(initial(p.nickname)) + '</span><span>' + escapeHtml(p.nickname) + bound + ' <small>' + status + (p.main_username ? ' · ' + escapeHtml(p.main_username) : '') + '</small></span>' + claim + remove + '</span>';
    }).join('');
    if (all.length > ROSTER_LIMIT) html += '<button class="roster-toggle" type="button" data-roster-toggle aria-expanded="' + (state.rosterExpanded ? 'true' : 'false') + '">' + (folded ? '展开其余 ' + (all.length - ROSTER_LIMIT) + ' 位' : '收起') + '</button>';
    $('roster').innerHTML = html || '<span class="muted">尚未建立牌友身份，第一局录分时可直接添加。</span>';
  }
  function renderClaims() {
    var t = state.table, html = '';
    if (t.can_manage) {
      var claims = (t.pending_claims || []).filter(function (c) { return c.status === 'approved'; });
      html += claims.map(function (c) { return '<div class="claim-row"><span><strong>' + escapeHtml(c.username) + '</strong> 认领了「' + escapeHtml(c.original_nickname || c.nickname) + '」<small>' + escapeHtml(c.created_at) + '</small></span><button class="btn btn-small btn-outline" data-revoke-claim="' + c.id + '" type="button">撤销并恢复游客</button></div>'; }).join('');
    }
    var own = (t.my_claims || []).find(function (c) { return c.status === 'revoked'; }); if (own) html += '<div class="claim-row">你的一条认领已被管理员撤销，相关数据已恢复。</div>';
    $('claimPanel').innerHTML = html; $('claimPanel').classList.toggle('hidden', !html);
  }
  function renderStandings() {
    var stats = state.table.stats || [], hasGames = state.table.games.length > 0;
    $('emptyStandings').classList.toggle('hidden', hasGames); document.querySelector('.standings-wrap').classList.toggle('hidden', !hasGames);
    var maxAbs = stats.reduce(function (m, s) { return Math.max(m, Math.abs(Number(s.total_pt) || 0)); }, 0) || 1;
    $('standingsBody').innerHTML = stats.map(function (s, i) {
      var rank = i + 1, bar = Math.round(Math.abs(s.total_pt) / maxAbs * 100);
      var dist = s.games ? '<span class="dist-bar" title="顺位分布：1位至4位">' + s.ranks.map(function (n, k) { return '<i class="d' + (k + 1) + '" style="--p:' + (n / s.games * 100).toFixed(1) + '%"></i>'; }).join('') + '</span>' : '';
      return '<tr class="' + (rank === 1 ? 'top' : '') + '" style="--i:' + (i % 10) + '" data-reveal><td><span class="rank-medal r' + rank + '">' + rank + '</span></td>' +
        '<td><div class="standings-player"><span class="player-avatar">' + escapeHtml(initial(s.nickname)) + '</span><span>' + escapeHtml(s.nickname) + (s.guest ? ' <small>游客</small>' : '') + '</span></div>' + dist + '</td>' +
        '<td>' + s.games + '</td><td class="' + ptClass(s.total_pt) + '"><span class="pt-cell"><span class="pt-meter"><i style="--w:' + bar + '%"></i></span><b data-count="' + Number(s.total_pt) + '" data-fmt="pt">' + fmtPT(s.total_pt) + '</b></span></td>' +
        '<td>' + (s.games ? fmtPT(s.average_pt) : '—') + '</td><td>' + (s.games ? s.average_rank.toFixed(2) : '—') + '</td>' + s.ranks.map(function (n) { return '<td>' + n + '</td>'; }).join('') +
        '<td>' + (s.games ? fmtPercent(s.top_rate) : '—') + '</td><td>' + (s.games ? fmtPercent(s.top2_rate) : '—') + '</td></tr>';
    }).join('');
    fx($('standingsBody'), 30);
  }
  function renderGames() {
    var t = state.table; $('gameCount').textContent = t.games.length ? (t.games.length >= 100 ? '最近 100 局' : '共 ' + t.games.length + ' 局') : '';
    $('gamesList').innerHTML = t.games.map(function (g, gi) {
      var scores = g.scores.slice().sort(function (a, b) { return a.seat - b.seat; }), canEdit = state.user && (t.can_manage || g.created_by === state.user.id);
      var reviewed = g.reviewed_at ? '<span class="reviewed">✓ ' + escapeHtml(g.reviewer || '管理员') + ' 已核查</span>' : '<span class="unreviewed">未核查</span>';
      var actions = reviewed;
      if (t.can_manage) actions += '<button data-review-game="' + g.id + '" data-reviewed="' + (g.reviewed_at ? '0' : '1') + '" type="button">' + (g.reviewed_at ? '取消核查' : '标记核查') + '</button>';
      if (g.photo) actions += '<a href="/api/mahjong/photo?id=' + encodeURIComponent(g.photo) + '" target="_blank" rel="noopener">照片</a>';
      actions += '<button data-history="' + g.id + '" type="button">修订 ' + g.revision + '</button>';
      if (canEdit) actions += '<button data-edit-game="' + g.id + '" type="button">修改</button><button class="danger" data-delete-game="' + g.id + '" type="button">删除</button>';
      return '<article class="game-card" style="--i:' + (gi % 8) + '" data-reveal><header class="game-card-head"><strong>#' + g.id + '</strong><span class="game-type">' + (g.game_type === 'hanchan' ? '东南战' : '东风战') + '</span><span>' + escapeHtml(fmtDate(g.played_at)) + '</span><span>提交 ' + escapeHtml(g.creator || '—') + '</span><div class="game-actions">' + actions + '</div></header><div class="game-score-grid">' + scores.map(function (s) { return '<div class="game-player-score' + (s.rank === 1 ? ' top' : (s.rank === 2 ? ' second' : '')) + (s.busted ? ' busted' : '') + '"><span class="seat-label">' + seatTile(s.seat) + SEATS[s.seat] + '家</span><span class="rank-tag">' + s.rank + ' 位' + (s.busted ? ' · 击飞' : '') + '</span><span class="game-player-name">' + escapeHtml(s.nickname) + '</span><span class="raw-score">' + fmtNumber(s.score) + '</span><strong class="game-pt ' + ptClass(s.pt) + '">' + fmtPT(s.pt) + '</strong></div>'; }).join('') + '</div><div class="game-note rule-note">' + escapeHtml(ruleSummary(g.rule)) + '</div>' + (g.note ? '<div class="game-note">' + escapeHtml(g.note) + '</div>' : '') + '</article>';
    }).join('');
    fx($('gamesList'));
  }

  function resetCandidates() { state.candidates = {}; (state.table ? state.table.players : []).forEach(function (p) { state.candidates[nameKey(p.nickname)] = {id: p.id, user_id: p.user_id, nickname: p.nickname, guest: p.guest, in_community: true}; }); updatePlayerDatalist(); }
  function updatePlayerDatalist() {
    var list = Object.keys(state.candidates).map(function (k) { return state.candidates[k]; }).sort(function (a, b) { return a.nickname.localeCompare(b.nickname, 'zh-CN'); });
    $('playerNameOptions').innerHTML = list.map(function (p) { return '<option value="' + htmlAttr(p.nickname) + '">' + (p.guest ? '游客身份' : (p.in_community ? '注册账号' : '全站注册账号 · 选择后自动入册')) + '</option>'; }).join('');
  }
  function queuePlayerSearch(query) {
    clearTimeout(state.candidateTimer); query = query.trim(); if (!query || !state.table) return;
    state.candidateTimer = setTimeout(async function () {
      var seq = ++state.candidateSequence;
      try { var data = await api('players?table_id=' + state.table.id + '&q=' + encodeURIComponent(query)); if (seq !== state.candidateSequence) return; (data.players || []).forEach(function (p) { state.candidates[nameKey(p.nickname)] = p; }); updatePlayerDatalist(); } catch (e) { /* 输入期间静默，提交时服务端仍会严格校验 */ }
    }, 220);
  }
  function buildSeatRows() {
    $('seatRows').innerHTML = SEATS.map(function (seat, i) { return '<div class="seat-row"><span class="seat-name">' + tileFace(27 + i, seat) + '</span><label class="sr-only" for="seatPlayer' + i + '">' + seat + '家牌友</label><input id="seatPlayer' + i + '" data-seat-player="' + i + '" list="playerNameOptions" autocomplete="off" required placeholder="搜索全站昵称或输入新游客"><label class="sr-only" for="seatScore' + i + '">' + seat + '家点数</label><input id="seatScore' + i + '" class="score-input" data-seat-score="' + i + '" type="number" inputmode="numeric" step="100" min="-1000000" max="1000000" required></div>'; }).join('');
    $('seatRows').addEventListener('input', function (event) { if (event.target.dataset.seatPlayer !== undefined) queuePlayerSearch(event.target.value); updateScorePreview(); });
  }
  function renderGameTypeOptions(rule, selected) {
    var html = ''; if (rule.allow_east) html += '<option value="east">东风战</option>'; if (rule.allow_hanchan) html += '<option value="hanchan">东南战</option>';
    $('gameType').innerHTML = html; $('gameType').value = selected;
  }
  function openGame(game) {
    if (!state.user) { openAuth('login'); return; } if (!state.table || !state.table.can_submit) { toast('登录后即可向此社群提交对局', true); return; }
    state.photo = game ? game.photo || '' : ''; state.ocrScores = []; state.ocrAssignments = {}; state.ocrBottomSeat = 0; state.currentRule = game ? game.rule : state.table.rule; state.previewValid = false; resetCandidates(); closeDialog('ocrSeatDialog');
    $('gameId').value = game ? game.id : ''; $('gameDialogTitle').textContent = game ? '修改对局 #' + game.id : '提交对局';
    var selectedType = game ? game.game_type : (state.gameTypeFilter || state.currentRule.default_game_type);
    renderGameTypeOptions(state.currentRule, selectedType); $('playedAt').value = game ? String(game.played_at).slice(0, 16) : localDateTimeValue(); $('gameNote').value = game ? game.note || '' : '';
    $('gameRuleHint').textContent = '本局规则快照：' + ruleSummary(state.currentRule) + '。同分按东→南→西→北。';
    $('gameError').textContent = ''; $('ocrResults').classList.add('hidden'); $('ocrStatus').className = 'ocr-status'; $('ocrStatus').textContent = '支持雀友电子计分屏；识别失败也可手动填写并保留照片。'; $('photoInput').value = ''; $('cameraInput').value = ''; updatePhotoPreview();
    for (var i = 0; i < 4; i++) { $('seatPlayer' + i).value = ''; $('seatScore' + i).value = state.currentRule.start_score; }
    if (game) game.scores.forEach(function (s) { $('seatPlayer' + s.seat).value = s.nickname; $('seatScore' + s.seat).value = s.score; });
    updateScorePreview(); showDialog('gameDialog');
  }
  function updatePhotoPreview() { $('photoPreviewWrap').classList.toggle('hidden', !state.photo); if (state.photo) $('photoPreview').src = '/api/mahjong/photo?id=' + encodeURIComponent(state.photo); else $('photoPreview').removeAttribute('src'); }
  function selectedCandidate(name) { return state.candidates[nameKey(name)] || null; }
  function readSeatForm(allowPartial) {
    var result = [], identities = {};
    for (var i = 0; i < 4; i++) {
      var name = $('seatPlayer' + i).value.trim(), p = selectedCandidate(name), scoreText = $('seatScore' + i).value, score = Number(scoreText);
      if (!name || scoreText === '' || !Number.isInteger(score)) { if (allowPartial) return null; throw new Error('每家都需填写牌友昵称和整数点数'); }
      var item = {seat: i, score: score, nickname: p ? p.nickname : name};
      if (p && p.id) item.player_id = p.id; else if (p && p.user_id) item.user_id = p.user_id; else item.new_guest = name;
      var identity = item.player_id ? 'p' + item.player_id : (item.user_id ? 'u' + item.user_id : 'n' + nameKey(name));
      if (identities[identity]) throw new Error('同一名牌友不能占据两个座位'); identities[identity] = true; result.push(item);
    }
    return result;
  }
  function roundedRawPT(score, rule) {
    var difference = score - rule.return_score, mode = rule.rounding || 'none'; if (mode === 'none') return difference / 1000;
    var units = difference / Number(rule.rounding_unit || 1000); if (mode === 'up') units = Math.ceil(units); else if (mode === 'down') units = Math.floor(units); else if (mode === 'nearest') units = Math.round(units);
    return units * Number(rule.rounding_unit || 1000) / 1000;
  }
  function calculatePreview(inputs, rule) {
    var order = [0, 1, 2, 3]; order.sort(function (a, b) { return inputs[b].score - inputs[a].score || inputs[a].seat - inputs[b].seat; });
    order.forEach(function (idx, position) { inputs[idx].rank = position + 1; inputs[idx].pt = roundedRawPT(inputs[idx].score, rule) + Number(rule.uma[position]) + (position === 0 ? Number(rule.oka) : 0); inputs[idx].busted = !!rule.tobi && inputs[idx].score < 0; }); return inputs;
  }
  function updateScorePreview() {
    if (!state.currentRule) return; var total = 0, filled = 0;
    for (var i = 0; i < 4; i++) { var v = $('seatScore' + i).value; if (v !== '') { total += Number(v) || 0; filled++; } }
    var expected = state.currentRule.start_score * 4, valid = total === expected && filled === 4; $('scoreTotal').textContent = fmtNumber(total);
    var check = document.querySelector('.score-check'); check.classList.toggle('valid', valid); check.classList.toggle('invalid', filled === 4 && total !== expected); $('scoreCheckHint').textContent = valid ? '✓ 点数平衡' : '应为 ' + fmtNumber(expected);
    var bar = $('scoreBar'); if (bar && bar.style) bar.style.setProperty('--w', Math.max(0, Math.min(100, total / (expected || 1) * 100)).toFixed(1) + '%');
    if (valid && !state.previewValid) $('ptPreview').classList.add('flash'); state.previewValid = valid; $('ptPreview').innerHTML = '';
    var inputs; try { inputs = readSeatForm(true); } catch (e) { return; } if (!inputs || !valid || inputs.some(function (s) { return s.score % 100 !== 0; })) return;
    calculatePreview(inputs, state.currentRule); $('ptPreview').innerHTML = inputs.map(function (s, i) { return '<div class="pt-preview-item" style="--i:' + i + '">' + SEATS[s.seat] + '家 · ' + s.rank + ' 位' + (s.busted ? ' · 击飞' : '') + '<strong class="' + ptClass(s.pt) + '">' + fmtPT(s.pt) + '</strong></div>'; }).join('');
  }

  async function normalizePhoto(file) {
    var bitmap = null, objectURL = '', source = null, width = 0, height = 0;
    try {
      if (window.createImageBitmap) {
        try { bitmap = await createImageBitmap(file, {imageOrientation: 'from-image'}); } catch (e) { bitmap = null; }
      }
      if (bitmap) { source = bitmap; width = bitmap.width; height = bitmap.height; }
      else {
        objectURL = URL.createObjectURL(file);
        source = await new Promise(function (resolve, reject) {
          var img = new Image(); img.onload = function () { resolve(img); }; img.onerror = function () { reject(new Error('decode failed')); }; img.src = objectURL;
        });
        width = source.naturalWidth; height = source.naturalHeight;
      }
      if (!width || !height) throw new Error('empty image');
      var scale = Math.min(1, 2600 / Math.max(width, height)), canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(width * scale)); canvas.height = Math.max(1, Math.round(height * scale));
      var context = canvas.getContext('2d'); if (!context) throw new Error('canvas unavailable');
      context.drawImage(source, 0, 0, canvas.width, canvas.height);
      var blob = await new Promise(function (resolve) { canvas.toBlob(resolve, 'image/jpeg', .92); });
      if (!blob) throw new Error('JPEG encoding failed');
      return blob;
    } catch (e) {
      throw new Error('无法读取这张图片。请换用 JPEG/PNG 照片；iPhone 可在相册中复制为兼容格式后重试');
    } finally {
      if (bitmap) bitmap.close(); if (objectURL) URL.revokeObjectURL(objectURL);
    }
  }
  function showOCRStatus(message, kind) {
    $('ocrStatus').className = 'ocr-status' + (kind ? ' ' + kind : ''); $('ocrStatus').textContent = message;
    if (kind === 'error') { try { $('ocrStatus').scrollIntoView({block: 'nearest', behavior: 'smooth'}); } catch (e) {} }
  }
  async function uploadPhoto(file) {
    if (!file) return; if (state.photoUploading) { toast('上一张照片仍在处理，请稍候', true); return; } if (file.size > 16 * 1024 * 1024) { showOCRStatus('照片不能超过 16 MiB，请缩小后重试', 'error'); toast('照片不能超过 16 MiB', true); return; }
    state.photoUploading = true; state.photo = ''; state.ocrScores = []; state.ocrAssignments = {}; updatePhotoPreview(); closeDialog('ocrSeatDialog'); $('ocrResults').classList.add('hidden');
    $('saveGameBtn').disabled = true; showOCRStatus('正在读取照片、校正方向并识别电子屏数字…');
    try {
      var normalized = await normalizePhoto(file), form = new FormData();
      form.append('photo', normalized, 'scoreboard.jpg'); form.append('expected_sum', String(state.currentRule.start_score * 4));
      var data = await api('photo', {method: 'POST', body: form}); state.photo = data.photo; state.ocrScores = data.scores || []; updatePhotoPreview();
      if (data.recognition_error || state.ocrScores.length !== 4) {
        var reason = data.recognition_error || '服务没有返回完整的四个点数'; state.ocrScores = [];
        showOCRStatus('照片已保存，但识别失败：' + reason + '。可重拍或手动填写。', 'error'); toast('照片已保存，但识别失败，请查看页面原因', true);
      } else {
        showOCRStatus('识别成功，请在弹出窗口确认照片视角和四个座位。', 'success'); renderOCRResults(); openOCRSeatDialog();
      }
    } catch (e) { showOCRStatus('照片处理失败：' + e.message, 'error'); toast(e.message, true); }
    finally { state.photoUploading = false; $('saveGameBtn').disabled = false; }
  }
  function renderOCRResults() {
    if (!state.ocrScores.length) { $('ocrResults').classList.add('hidden'); return; }
    var html = '<div class="ocr-title"><span>识别结果</span><button id="editOcrBtn" class="btn btn-small btn-outline" type="button">调整座位映射</button></div><div class="ocr-candidates">';
    html += state.ocrScores.map(function (s) {
      var assigned = state.ocrAssignments[s.position], seat = assigned === undefined ? '待确认' : SEATS[assigned] + '家';
      return '<div class="ocr-candidate"><div><strong>' + fmtNumber(s.value) + '</strong><small>' + escapeHtml(OCR_POSITIONS[s.position] || s.position) + ' · 置信度 ' + Math.round((s.confidence || 0) * 100) + '%</small></div><span class="ocr-assigned-seat">' + seat + '</span></div>';
    }).join('');
    $('ocrResults').innerHTML = html + '</div>'; $('ocrResults').classList.remove('hidden'); $('editOcrBtn').onclick = openOCRSeatDialog;
  }
  function openOCRSeatDialog() {
    if (state.ocrScores.length !== 4) return;
    $('ocrSeatPreview').src = '/api/mahjong/photo?id=' + encodeURIComponent(state.photo); $('ocrBottomSeat').value = String(state.ocrBottomSeat); $('ocrSeatError').textContent = '';
    renderOCRSeatRows(); showDialog('ocrSeatDialog');
  }
  function renderOCRSeatRows() {
    var offsets = {bottom: 0, right: 1, top: 2, left: 3}, bottom = Number($('ocrBottomSeat').value);
    $('ocrSeatCandidates').innerHTML = state.ocrScores.map(function (s, i) {
      var selectedSeat = (bottom + offsets[s.position]) % 4;
      var options = SEATS.map(function (name, seat) { return '<option value="' + seat + '"' + (seat === selectedSeat ? ' selected' : '') + '>' + name + '家</option>'; }).join('');
      return '<div class="ocr-seat-row"><span>' + escapeHtml(OCR_POSITIONS[s.position] || s.position) + '</span><strong>' + fmtNumber(s.value) + '</strong><label>对应座位<select data-ocr-seat="' + i + '">' + options + '</select></label></div>';
    }).join('');
    updateSeatMap();
  }
  // 把当前下拉选择同步到左侧的小牌桌示意图；重复占用的座位标红。
  function updateSeatMap() {
    var used = {};
    document.querySelectorAll('#ocrSeatMap [data-pos]').forEach(function (cell) { cell.textContent = '—'; cell.classList.remove('filled', 'dup'); });
    document.querySelectorAll('#ocrSeatCandidates [data-ocr-seat]').forEach(function (select) {
      var score = state.ocrScores[Number(select.dataset.ocrSeat)]; if (!score || select.value === '') return;
      var cell = document.querySelector('#ocrSeatMap [data-pos="' + score.position + '"]'); if (!cell) return;
      var seat = Number(select.value); cell.textContent = SEATS[seat] + '家'; cell.classList.add('filled'); if (used[seat]) cell.classList.add('dup'); used[seat] = true;
    });
  }
  function applyOCRResults() {
    var used = {}, assignments = [], incomplete = false, duplicate = false;
    document.querySelectorAll('#ocrSeatCandidates [data-ocr-seat]').forEach(function (select) {
      if (select.value === '') { incomplete = true; return; } var seat = Number(select.value); if (used[seat]) { duplicate = true; return; }
      used[seat] = true; assignments.push({seat: seat, value: state.ocrScores[Number(select.dataset.ocrSeat)].value, position: state.ocrScores[Number(select.dataset.ocrSeat)].position});
    });
    if (duplicate) { $('ocrSeatError').textContent = '多个点数不能填入同一座位，请检查映射'; return; }
    if (incomplete || assignments.length !== 4) { $('ocrSeatError').textContent = '请为四个点数都选择对应座位'; return; }
    state.ocrAssignments = {}; assignments.forEach(function (a) { $('seatScore' + a.seat).value = a.value; state.ocrAssignments[a.position] = a.seat; });
    updateScorePreview(); renderOCRResults(); closeDialog('ocrSeatDialog'); showOCRStatus('四个点数已填入对应座位，请继续确认牌友和合计。', 'success'); toast('已按确认座位填入四个点数');
  }

  function openAuth(mode) { setAuthMode(mode || 'login'); showDialog('authDialog'); setTimeout(function () { $('authUsername').focus(); }, 50); }
  function setAuthMode(mode) { state.authMode = mode; var reg = mode === 'register'; $('authTitle').textContent = reg ? '注册雀谱账号' : '登录雀谱'; $('loginTab').classList.toggle('active', !reg); $('registerTab').classList.toggle('active', reg); $('authSubmit').textContent = reg ? '注册并登录' : '登录'; $('registerHint').classList.toggle('hidden', !reg); $('authPassword').autocomplete = reg ? 'new-password' : 'current-password'; $('authError').textContent = ''; }
  async function handleAuth(event) { event.preventDefault(); var button = $('authSubmit'); setBusy(button, true); try { var data = await api(state.authMode, {method: 'POST', body: JSON.stringify({username: $('authUsername').value, password: $('authPassword').value})}); saveToken(data.token); $('authPassword').value = ''; closeDialog('authDialog'); await loadMe(); await Promise.all([loadDashboard(), loadCommunities('')]); if (state.table) await openTable(state.table.id, false); toast('登录成功'); celebrate(); } catch (e) { $('authError').textContent = e.message; } finally { setBusy(button, false); } }
  function requestCreate() { if (!state.user) { openAuth('register'); return; } if (!state.user.main_user_id) { state.createAfterBind = true; toast('创建社群前需要先绑定主站账号'); showDialog('bindDialog'); return; } showDialog('createDialog'); }
  async function createCommunity(event) { event.preventDefault(); var button = event.submitter; setBusy(button, true); try { var data = await api('community', {method: 'POST', body: JSON.stringify({name: $('createName').value, visibility: $('createVisibility').value})}); closeDialog('createDialog'); $('createName').value = ''; celebrate(); await Promise.all([loadDashboard(), loadCommunities('')]); openTable(data.id); } catch (e) { toast(e.message, true); } finally { setBusy(button, false); } }
  async function bindMain(event) { event.preventDefault(); var button = event.submitter; setBusy(button, true, '验证中…'); try { var data = await api('bind', {method: 'POST', body: JSON.stringify({username: $('bindUsername').value, password: $('bindPassword').value})}); state.user = data.user; $('bindPassword').value = ''; closeDialog('bindDialog'); renderHeader(); await Promise.all([loadDashboard(), loadCommunities('')]); if (state.table) await openTable(state.table.id, false); toast('主站账号绑定成功'); if (state.createAfterBind) { state.createAfterBind = false; showDialog('createDialog'); } } catch (e) { toast(e.message, true); } finally { setBusy(button, false); } }
  async function addGuest(event) { event.preventDefault(); var button = event.submitter; setBusy(button, true); try { await api('player', {method: 'POST', body: JSON.stringify({table_id: state.table.id, nickname: $('guestName').value})}); closeDialog('guestDialog'); $('guestName').value = ''; await openTable(state.table.id, false); toast('游客身份已添加'); } catch (e) { toast(e.message, true); } finally { setBusy(button, false); } }

  function openSettings() {
    var t = state.table; if (!t.can_manage) return; var r = t.rule; $('settingsName').value = t.name; $('settingsVisibility').value = t.visibility; $('ruleStart').value = r.start_score; $('ruleReturn').value = r.return_score;
    for (var i = 0; i < 4; i++) $('ruleUma' + i).value = r.uma[i]; $('ruleOka').value = r.oka; $('ruleAllowEast').checked = !!r.allow_east; $('ruleAllowHanchan').checked = !!r.allow_hanchan; $('ruleTobi').checked = !!r.tobi; $('ruleDefaultType').value = r.default_game_type; $('ruleRounding').value = r.rounding || 'none'; $('ruleRoundingUnit').value = r.rounding_unit || 1000;
    var canAppoint = state.user.super_admin || t.my_role === 'creator'; $('adminAddRow').classList.toggle('hidden', !canAppoint);
    $('adminManageList').innerHTML = (t.admins || []).map(function (a) { return '<div class="admin-manage-row"><span>' + escapeHtml(a.username) + ' <small>' + roleName(a.role) + '</small></span>' + (canAppoint && a.role === 'admin' ? '<button class="btn btn-small btn-outline" data-remove-admin="' + htmlAttr(a.username) + '" type="button">移除</button>' : '') + '</div>'; }).join(''); $('settingsError').textContent = ''; showDialog('settingsDialog');
  }
  function readRuleForm() {
    return {start_score: Number($('ruleStart').value), return_score: Number($('ruleReturn').value), uma: [0, 1, 2, 3].map(function (i) { return Number($('ruleUma' + i).value); }), oka: Number($('ruleOka').value), allow_east: $('ruleAllowEast').checked, allow_hanchan: $('ruleAllowHanchan').checked, default_game_type: $('ruleDefaultType').value, tobi: $('ruleTobi').checked, rounding: $('ruleRounding').value, rounding_unit: Number($('ruleRoundingUnit').value)};
  }
  async function saveSettings(event) { event.preventDefault(); var button = event.submitter; setBusy(button, true); try { await api('community/settings', {method: 'POST', body: JSON.stringify({table_id: state.table.id, name: $('settingsName').value, visibility: $('settingsVisibility').value, rule: readRuleForm()})}); closeDialog('settingsDialog'); await openTable(state.table.id, false); await loadCommunities($('communitySearchInput').value.trim()); toast('社群与规则已保存；历史局不变'); } catch (e) { $('settingsError').textContent = e.message; } finally { setBusy(button, false); } }
  async function changeAdmin(username, add) { try { await api('admin', {method: 'POST', body: JSON.stringify({table_id: state.table.id, username: username, add: add})}); await openTable(state.table.id, false); openSettings(); toast(add ? '管理员已添加' : '管理员已移除'); } catch (e) { toast(e.message, true); } }

  async function saveGame(event) {
    event.preventDefault(); $('gameError').textContent = ''; if (state.photoUploading) { $('gameError').textContent = '请等待照片处理完成'; return; }
    var inputs; try { inputs = readSeatForm(false); } catch (e) { $('gameError').textContent = e.message; return; }
    var button = $('saveGameBtn'); setBusy(button, true, '正在提交…');
    try { var body = {id: Number($('gameId').value) || 0, table_id: state.table.id, game_type: $('gameType').value, played_at: $('playedAt').value, photo: state.photo, note: $('gameNote').value, scores: inputs.map(function (s) { var out = {seat: s.seat, score: s.score}; if (s.player_id) out.player_id = s.player_id; if (s.user_id) out.user_id = s.user_id; if (s.new_guest) out.new_guest = s.new_guest; return out; })}; await api('game', {method: 'POST', body: JSON.stringify(body)}); closeDialog('gameDialog'); celebrate(); await openTable(state.table.id, false); await loadDashboard(); toast(body.id ? '对局已修订，需重新核查' : '对局已立即计入排行榜'); } catch (e) { $('gameError').textContent = e.message; } finally { setBusy(button, false); }
  }
  async function deleteGame(id) { if (!window.confirm('确定删除对局 #' + id + ' 吗？成绩会立即移出统计，修订历史仍保留。')) return; try { await api('game?id=' + id, {method: 'DELETE'}); await openTable(state.table.id, false); await loadDashboard(); toast('对局已删除'); } catch (e) { toast(e.message, true); } }
  async function reviewGame(id, reviewed) { try { await api('game/review', {method: 'POST', body: JSON.stringify({id: id, reviewed: reviewed})}); await openTable(state.table.id, false); toast(reviewed ? '已标记核查正常' : '已取消核查标记'); } catch (e) { toast(e.message, true); } }
  async function requestClaim(playerID) { if (!window.confirm('认领会立即生效，并把该游客历史归到当前账号「' + state.user.username + '」。\n管理员事后可撤销冒领。是否继续？')) return; try { await api('claim', {method: 'POST', body: JSON.stringify({table_id: state.table.id, player_id: playerID})}); await openTable(state.table.id, false); await loadDashboard(); toast('认领已生效'); celebrate(); } catch (e) { toast(e.message, true); } }
  async function revokeClaim(id) { if (!window.confirm('撤销后，原游客身份和原历史会恢复；认领后新产生的账号成绩会保留给账号。确定继续？')) return; try { await api('claim/revoke', {method: 'POST', body: JSON.stringify({id: id})}); await openTable(state.table.id, false); toast('认领已撤销，数据归属已恢复'); } catch (e) { toast(e.message, true); } }
  async function removeGuest(playerID) {
    var t = state.table, player = t.players.find(function (p) { return p.id === playerID; }); if (!player) return;
    var stat = (t.stats || []).find(function (s) { return s.player_id === playerID; }), games = stat ? stat.games : 0;
    var message = games > 0
      ? '「' + player.nickname + '」还有 ' + games + ' 局对局记录。\n清除游客会同时删除这 ' + games + ' 局（其他三家的成绩也会一并移出统计，修订记录保留）。\n确定清除？'
      : '确定清除游客身份「' + player.nickname + '」？';
    if (!window.confirm(message)) return;
    try {
      var data = await api('player/delete', {method: 'POST', body: JSON.stringify({table_id: t.id, player_id: playerID, clear_games: true})});
      await openTable(t.id, false); await loadDashboard();
      toast(data.deleted_games ? '已清除游客及 ' + data.deleted_games + ' 局记录' : '已清除游客身份');
    } catch (e) { toast(e.message, true); }
  }
  async function showHistory(id) { $('historyList').innerHTML = '<div class="loading-state">读取修订记录…</div>'; showDialog('historyDialog'); try { var data = await api('game/history?id=' + id), names = {}; state.table.players.forEach(function (p) { names[p.id] = p.nickname; }); $('historyList').innerHTML = (data.history || []).map(function (r) { var action = {create: '创建', edit: '修改', delete: '删除'}[r.action] || r.action, scores = r.payload && r.payload.scores ? r.payload.scores : [], detail = scores.slice().sort(function (a, b) { return a.seat - b.seat; }).map(function (s) { return SEATS[s.seat] + '家  ' + (names[s.player_id] || '牌友 #' + s.player_id) + '  ' + fmtNumber(s.score) + '  ' + fmtPT(s.pt) + '（' + s.rank + ' 位' + (s.busted ? ' · 击飞' : '') + '）'; }).join('\n'); return '<article class="history-item"><header><strong>修订 ' + r.revision + ' · ' + action + '</strong><span>' + escapeHtml(r.actor || '—') + ' · ' + escapeHtml(r.created_at) + '</span></header><pre>' + escapeHtml(detail) + '</pre></article>'; }).join(''); } catch (e) { $('historyList').textContent = e.message; } }
  async function copyText(text) { try { await navigator.clipboard.writeText(text); toast('已复制'); } catch (e) { var area = document.createElement('textarea'); area.value = text; document.body.appendChild(area); area.select(); document.execCommand('copy'); area.remove(); toast('已复制'); } }

  function bindEvents() {
    $('loginBtn').onclick = function () { openAuth('login'); }; $('registerBtn').onclick = function () { openAuth('register'); }; $('loginToRecordBtn').onclick = function () { openAuth('login'); }; $('loginTab').onclick = function () { setAuthMode('login'); }; $('registerTab').onclick = function () { setAuthMode('register'); }; $('authForm').onsubmit = handleAuth;
    $('logoutBtn').onclick = async function () { saveToken(''); state.user = null; state.personalStats = null; renderHeader(); $('dashboard').classList.add('hidden'); if (state.table) await openTable(state.table.id, false); await loadCommunities($('communitySearchInput').value.trim()); toast('已退出'); };
    $('bindBtn').onclick = function () { showDialog('bindDialog'); }; $('bindForm').onsubmit = bindMain; $('heroCreateBtn').onclick = requestCreate; $('createTableBtn').onclick = requestCreate; $('createForm').onsubmit = createCommunity;
    $('communitySearchForm').onsubmit = function (e) { e.preventDefault(); loadCommunities($('communitySearchInput').value.trim()); }; $('communityDirectory').addEventListener('click', openCard); $('myTables').addEventListener('click', openCard);
    function openCard(e) { var btn = e.target.closest('[data-open-table]'); if (btn) openTable(Number(btn.dataset.openTable)); }
    $('backHomeBtn').onclick = function () { goHome(); }; $('copyLinkBtn').onclick = function () { copyText(location.origin + '/mahjong/?community=' + state.table.id); }; $('recordGameBtn').onclick = function () { openGame(null); }; $('communitySettingsBtn').onclick = openSettings; $('settingsForm').onsubmit = saveSettings;
    $('addAdminBtn').onclick = function () { if ($('adminUsername').value.trim()) changeAdmin($('adminUsername').value.trim(), true); }; $('adminManageList').addEventListener('click', function (e) { var btn = e.target.closest('[data-remove-admin]'); if (btn) changeAdmin(btn.dataset.removeAdmin, false); });
    $('addGuestBtn').onclick = function () { showDialog('guestDialog'); }; $('guestForm').onsubmit = addGuest; $('gameForm').onsubmit = saveGame;
    function photoChosen(input) { var file = input.files && input.files[0]; input.value = ''; uploadPhoto(file); }
    $('photoInput').onchange = function () { photoChosen(this); }; $('cameraInput').onchange = function () { photoChosen(this); };
    $('ocrBottomSeat').onchange = function () { state.ocrBottomSeat = Number(this.value); $('ocrSeatError').textContent = ''; renderOCRSeatRows(); };
    $('ocrSeatCandidates').addEventListener('change', function () { $('ocrSeatError').textContent = ''; updateSeatMap(); }); $('confirmOcrSeatsBtn').onclick = applyOCRResults;
    $('removePhotoBtn').onclick = function () { state.photo = ''; state.ocrScores = []; state.ocrAssignments = {}; closeDialog('ocrSeatDialog'); $('ocrResults').classList.add('hidden'); showOCRStatus('照片已移除，可重新拍照或从相册/文件选择'); updatePhotoPreview(); };
    $('statsTypeFilter').onchange = function () { state.gameTypeFilter = this.value; if (state.table) openTable(state.table.id, false); };
    $('roster').addEventListener('click', function (e) { if (e.target.closest('[data-roster-toggle]')) { state.rosterExpanded = !state.rosterExpanded; renderRoster(); return; } var claim = e.target.closest('[data-claim-player]'); if (claim) { requestClaim(Number(claim.dataset.claimPlayer)); return; } var remove = e.target.closest('[data-remove-player]'); if (remove) removeGuest(Number(remove.dataset.removePlayer)); }); $('claimPanel').addEventListener('click', function (e) { var btn = e.target.closest('[data-revoke-claim]'); if (btn) revokeClaim(Number(btn.dataset.revokeClaim)); });
    $('gamesList').addEventListener('click', function (e) { var edit = e.target.closest('[data-edit-game]'), del = e.target.closest('[data-delete-game]'), hist = e.target.closest('[data-history]'), review = e.target.closest('[data-review-game]'); if (edit) { var id = Number(edit.dataset.editGame), game = state.table.games.find(function (g) { return g.id === id; }); if (game) openGame(game); } else if (del) deleteGame(Number(del.dataset.deleteGame)); else if (hist) showHistory(Number(hist.dataset.history)); else if (review) reviewGame(Number(review.dataset.reviewGame), review.dataset.reviewed === '1'); });
    document.querySelectorAll('[data-close]').forEach(function (btn) { btn.onclick = function () { closeDialog(btn.dataset.close); }; }); window.addEventListener('popstate', function () { var id = parseCommunityID(location.search); if (id) openTable(id, false); else goHome(false); });
  }
  // 首屏样张每次打开随机：七张手牌与 1–4 位点数（按默认 MLeague 计分：25000 起、30000 返、马点 +30/+10/−10/−30、头名赏 +20）。
  function heroSort(id) { return id >= 34 ? [4, 13, 22][id - 34] + 0.5 : id; }
  function randomHeroScores() {
    for (var t = 0; t < 60; t++) {
      var raw = [], sum = 0, i;
      for (i = 0; i < 4; i++) { var v = 25000 + (Math.random() * 2 - 1) * 22000; raw.push(v); sum += v; }
      var scores = raw.map(function (v) { return Math.max(0, Math.round((v + (100000 - sum) / 4) / 100) * 100); });
      scores[0] += 100000 - scores.reduce(function (a, b) { return a + b; }, 0);
      scores.sort(function (a, b) { return b - a; });
      if (scores[0] > scores[1] && scores[1] > scores[2] && scores[2] > scores[3] && scores[1] >= 21000) return scores;
    }
    return [35800, 29600, 24100, 10500];
  }
  function randomizeHero() {
    var hand = document.querySelector('.hero-hand');
    if (hand && window.MJTiles) {
      var pool = [], i, k, j, tmp;
      for (i = 0; i < 37; i++) pool.push(i);
      for (k = pool.length - 1; k > 0; k--) { j = Math.floor(Math.random() * (k + 1)); tmp = pool[k]; pool[k] = pool[j]; pool[j] = tmp; }
      var keys = pool.slice(0, 7).sort(function (a, b) { return heroSort(a) - heroSort(b); }).map(function (id) { return window.MJTiles.keyOf(id); });
      hand.querySelectorAll('.tile-front').forEach(function (el, idx) { if (keys[idx]) el.setAttribute('data-mj-tile', keys[idx]); });
      window.MJTiles.hydrate(hand);
    }
    var rows = document.querySelectorAll('.hero-scorecard .score-row');
    if (rows.length === 4) {
      var scores = randomHeroScores(), uma = [30, 10, -10, -30];
      var pts = scores.map(function (score, idx) { return Math.round(((score - 30000) / 1000 + uma[idx] + (idx === 0 ? 20 : 0)) * 10) / 10; });
      var maxAbs = Math.max.apply(null, pts.map(function (p) { return Math.abs(p); }));
      rows.forEach(function (row, idx) {
        var pt = pts[idx], strong = row.querySelector('strong'), meter = row.querySelector('.score-meter i');
        if (strong) { strong.className = ptClass(pt); strong.setAttribute('data-count', pt); strong.textContent = fmtPT(pt); }
        if (meter) { meter.className = pt < 0 ? 'neg' : ''; meter.style.setProperty('--w', Math.round(Math.abs(pt) / maxAbs * 100) + '%'); }
      });
    }
  }
  async function init() { buildSeatRows(); bindEvents(); renderHeader(); randomizeHero(); fx(document); await loadMe(); var id = parseCommunityID(location.search); await Promise.all([loadDashboard(), loadCommunities('')]); if (id) await openTable(id, false); }
  init();
})();
