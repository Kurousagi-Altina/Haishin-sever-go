// ===== 自动画墙（墙体工具 → 🪄 自动）=====
// 全部在浏览器里算：把框内的地图图片画到离屏 canvas 上取像素（地图是同源的 /tabletop-assets/，不会污染 canvas）。
//   墙体模式（默认，适合写实 / 彩色地图）：墙 = 两条方向相反、间距等于墙厚的平行边缘，中间比较平整，并沿墙方向延续。
//     横墙、竖墙各做一次匹配滤波（墙厚 0.08~0.45 格逐个试），沿墙方向平滑压掉短纹理 → 横跨墙的方向取极大值（= 墙的中线）
//     → 只留全图主导墙厚附近的 → 聚成横平竖直的线段 → 共线的接上、端点接到垂直的墙上 → 去掉孤立的短段（家具、楼梯）
//   线条模式：深色像素 → 开运算去掉网格等细线 → 闭运算补小缺口 → 去小斑点 → Zhang-Suen 细化成中心线 → 追踪成折线 → 道格拉斯-普克精简
//   地板模式：先拖框，再点地板（可点多个房间）→ 按颜色相近程度泛洪填充 → 填掉小洞（家具） → marching squares 取边界 → 精简
// 结果先画成青色虚线预览，滑块实时重算，满意了点「生成墙体」才真正创建（一次撤销可撤回）。

var autoWall = { mode: 'band', box: null, work: null, fill: null, seeds: [], lines: [], doors: [], thr: -1, thick: 1, simp: 3, tol: 30, sens: 17, trTol: 5, trBranch: true, tseeds: [], timer: 0 };
var AW_TRACE_MAX = 2048; // 沿墙延伸：整张地图缩到这么大来追（墙要看得清）
var AW_MAX = 1024; // 处理用的最大边长（像素），太大的框会先缩小

function autoWallActive() { return tool === 'wall' && wallOpts.mode === 'auto'; }

function autoWallSync() {
    var p = $('autoWallPanel');
    if (!p) return;
    p.style.display = autoWallActive() ? '' : 'none';
    p.querySelectorAll('[data-aw]').forEach(function(b) { b.classList.toggle('active', b.dataset.aw === autoWall.mode); });
    p.querySelectorAll('[data-awfor]').forEach(function(el) { el.style.display = el.dataset.awfor === autoWall.mode ? '' : 'none'; });
    $('awThr').value = autoWall.thr >= 0 ? autoWall.thr : (autoWall.work ? autoWall.work.otsu : 100);
    $('awThrV').textContent = autoWall.thr >= 0 ? autoWall.thr : '自动';
    $('awThick').value = autoWall.thick; $('awThickV').textContent = autoWall.thick;
    $('awSimp').value = autoWall.simp; $('awSimpV').textContent = autoWall.simp;
    $('awTol').value = autoWall.tol; $('awTolV').textContent = autoWall.tol;
    if ($('awSens')) { $('awSens').value = autoWall.sens; $('awSensV').textContent = autoWall.sens; }
    if ($('awTrTol')) { $('awTrTol').value = autoWall.trTol; $('awTrTolV').textContent = autoWall.trTol; }
    if ($('awTrBranch')) $('awTrBranch').checked = autoWall.trBranch;
    var n = autoWall.lines.length, nd = (autoWall.doors || []).length;
    $('awGo').disabled = !n && !nd;
    $('awGo').textContent = n || nd ? '生成墙体（' + n + ' 段' + (nd ? ' + ' + nd + ' 扇门' : '') + '）' : '生成墙体';
    $('awInfo').textContent = autoWall.mode === 'trace' ? (n ? '青色虚线是预览（橙色 = 认出来的门，通道留空）：再描别的墙；追断了就在断头外面的墙上单击，沿墙接过去；右键撤销上一步，满意了点「生成墙体」' + (autoWall.skipped ? '（已跳过和现有墙重合的部分）' : '')
            : '沿着墙中间描一小段（半格到一两格），松手后自动顺着这面墙往两头延伸，拐角会跟着拐，岔路口会分叉；可以描多段')
        : !autoWall.box ? (autoWall.mode === 'band' ? '在地图上拖一个框，自动找出框里的墙，沿墙中间画线（右键取消）'
        : autoWall.mode === 'line' ? '在地图上拖一个框，自动找出框里的墙线' : '先拖框圈住房间，再点框里的地板（可点多个房间）')
        : autoWall.mode === 'floor' && !autoWall.seeds.length ? '点一下框里的地面（洞穴、岩浆图也可以点墙外的虚空 / 岩浆）；右键撤销上一个点'
        : n ? '青色虚线是预览：调滑块，或重新拖框' + (autoWall.skipped ? '（已跳过和现有墙重合的部分）' : '')
        : autoWall.skipped ? '识别到的墙都已经画过了'
        : autoWall.mode === 'band' ? '没找到横平竖直的墙：洞穴等不规则的墙用「点地板」（点地面，或点墙外的虚空 / 岩浆）' : '没有识别到墙，调一下滑块试试';
}

function autoWallClear() {
    clearTimeout(autoWall.timer);
    autoWall.tw = null;
    autoWall.source = null;
    autoWall.skipped = false;
    autoWall.box = null; autoWall.work = null; autoWall.fill = null; autoWall.seeds = []; autoWall.lines = []; autoWall.doors = []; autoWall.tseeds = [];
    autoWallSync();
    requestRender();
}

// 手势：拖框 = 新的识别范围；地板模式下在框里单击 = 点地板
function autoWallPointerDown(w, start) {
    var b = autoWall.box;
    var inBox = autoWall.mode === 'floor' && b && autoWall.work && w.x >= b.x0 && w.x <= b.x1 && w.y >= b.y0 && w.y <= b.y1;
    gesture = { type: 'marquee', start: start, a: w, b: w, auto: true, click: inBox ? w : null, line: autoWall.mode === 'trace' };
}

function autoWallPointerUp(g) {
    if (autoWall.mode === 'trace') { if (g.start.moved) autoWallTraceSeed(g.a, g.b); else autoWallTraceLink(g.b); return; }
    if (g.start.moved) autoWallBox(g.a, g.b);
    else if (g.click) autoWallSeed(g.click);
}

// 框选取中心处最上方的地形。中心落在空白处时，取框内覆盖面积最大的地形。
function awSource(a, b, trace) {
    var layer = activeTerrainLayer(), p = scene.props;
    var cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
    var tiles = layerTiles().reverse().filter(function(t) {
        var appearance = tileAppearance(t);
        return terrainLayerId(t) === layer && appearance.visible && appearance.opacity > 0;
    });
    if (p.mapAsset && layer === terrainLayerId({layer:'base'})) {
        var main = getImg(p.mapAsset);
        tiles.push({asset:p.mapAsset, x:0, y:0, w:p.mapW || main.naturalWidth, h:p.mapH || main.naturalHeight});
    }
    var chosen = null, area = 0;
    for (var i = 0; i < tiles.length; i++) {
        var t = tiles[i], x = t.x || 0, y = t.y || 0;
        if (cx >= x && cx <= x+t.w && cy >= y && cy <= y+t.h) {
            chosen = t;
            break;
        }
        if (trace) continue;
        var width = Math.min(x+t.w, Math.max(a.x,b.x)) - Math.max(x, Math.min(a.x,b.x));
        var height = Math.min(y+t.h, Math.max(a.y,b.y)) - Math.max(y, Math.min(a.y,b.y));
        if (width > 0 && height > 0 && width*height > area) {
            area = width*height;
            chosen = t;
        }
    }
    if (!chosen) { notice('请在当前交互层的可见地形上识别墙体', true); return null; }
    var img = getImg(chosen.asset);
    if (!imgReady(img)) { notice('地图还没加载完，稍等再试', true); return null; }
    var source = {id:chosen.id, img:img, x:chosen.x || 0, y:chosen.y || 0, w:chosen.w, h:chosen.h};
    if (!(source.w > 0 && source.h > 0)) return null;
    source.key = JSON.stringify([scene.id,layer,chosen.id,chosen.asset,source.x,source.y,source.w,source.h]);
    return source;
}

function autoWallBox(a, b) {
    var source = awSource(a,b,false);
    if (!source) return;
    var img = source.img;
    var x0 = Math.max(source.x, Math.min(a.x, b.x)), y0 = Math.max(source.y, Math.min(a.y, b.y));
    var x1 = Math.min(source.x+source.w, Math.max(a.x, b.x)), y1 = Math.min(source.y+source.h, Math.max(a.y, b.y));
    var g = gridSize();
    if (x1 - x0 < g / 2 || y1 - y0 < g / 2) { notice('框太小了（至少半格）', true); return; }
    var sx = img.naturalWidth / source.w, sy = img.naturalHeight / source.h;
    var sw = (x1 - x0) * sx, sh = (y1 - y0) * sy;
    var scale = Math.min(sx, sy, AW_MAX / Math.max(x1-x0, y1-y0));
    var W = Math.max(8, Math.round((x1-x0)*scale)), H = Math.max(8, Math.round((y1-y0)*scale));
    var c = document.createElement('canvas');
    c.width = W; c.height = H;
    var cx = c.getContext('2d', { willReadFrequently: true });
    cx.drawImage(img, (x0-source.x)*sx, (y0-source.y)*sy, sw, sh, 0, 0, W, H);
    var data;
    try { data = cx.getImageData(0, 0, W, H).data; } catch (e) { notice('无法读取地图像素', true); return; }
    var lum = new Uint8Array(W * H);
    for (var i = 0, j = 0; i < lum.length; i++, j += 4) lum[i] = (data[j] * 299 + data[j + 1] * 587 + data[j + 2] * 114) / 1000;
    autoWall.source = source;
    autoWall.box = { x0: x0, y0: y0, x1: x1, y1: y1 };
    autoWall.work = { W: W, H: H, sc: W / (x1 - x0), rgb: data, lum: lum, otsu: awOtsu(lum), blur: null };
    autoWall.fill = null; autoWall.seeds = [];
    autoWall.lines = [];
    if (autoWall.mode !== 'floor') awRun();
    autoWallSync();
    requestRender();
}

// ---------- 沿墙延伸：界面 ----------
// 整张地图缩到 ≤ AW_TRACE_MAX 取一次像素（换地图 / 换尺寸才重取）
function awTraceWork() {
    var source = autoWall.source;
    if (!source) return null;
    var img = source.img, mw = source.w, mh = source.h, key = source.key;
    if (autoWall.tw && autoWall.tw.key === key) return autoWall.tw;
    var scale = Math.min(img.naturalWidth / mw, img.naturalHeight / mh, AW_TRACE_MAX / Math.max(mw,mh));
    var W = Math.max(8, Math.round(mw * scale)), H = Math.max(8, Math.round(mh * scale));
    var c = document.createElement('canvas');
    c.width = W; c.height = H;
    var cx = c.getContext('2d', { willReadFrequently: true });
    cx.drawImage(img, 0, 0, W, H);
    var data;
    try { data = cx.getImageData(0, 0, W, H).data; } catch (e) { notice('无法读取地图像素', true); return null; }
    autoWall.tw = { key: key, W: W, H: H, sc: W / mw, rgb: data, x:source.x, y:source.y };
    return autoWall.tw;
}

function awTracePixel(wk, point) {
    return {x:(point.x-wk.x)*wk.sc, y:(point.y-wk.y)*wk.sc};
}

function awTraceWorld(wk, point) {
    return [wk.x+point[0]/wk.sc, wk.y+point[1]/wk.sc];
}

function autoWallTraceSeed(a, b) {
    if (Math.hypot(b.x - a.x, b.y - a.y) < gridSize() * 0.3) { notice('描得太短了：沿墙拖半格以上', true); return; }
    var source = awSource(a,b,true);
    if (!source) return;
    if (autoWall.tseeds.length && autoWall.source.key !== source.key) {
        notice('请先生成当前地形的墙体，再描另一块地形', true);
        return;
    }
    autoWall.source = source;
    autoWall.tseeds.push({ a: { x: a.x, y: a.y }, b: { x: b.x, y: b.y } });
    awRun();
    autoWallSync();
    requestRender();
}

// 单击：从最近的预览线端点沿墙接到点的位置（用最近一段描的墙当模板）
function autoWallTraceLink(w) {
    var wk = awTraceWork();
    if (!wk) return;
    var src = null;
    for (var k = autoWall.tseeds.length - 1; k >= 0 && !src; k--) if (autoWall.tseeds[k].res && autoWall.tseeds[k].res.md) src = autoWall.tseeds[k];
    if (!src) { notice('先沿墙中间描一小段；之后单击可以把预览线沿墙接到点的位置', true); return; }
    var g = gridSize(), best = null;
    autoWall.lines.forEach(function(l) {
        [l[0], l[l.length - 1]].forEach(function(p) { var d = Math.hypot(p[0] - w.x, p[1] - w.y); if (!best || d < best.d) best = { p: p, d: d }; });
    });
    if (!best || best.d > g * 12) { notice('离预览线的端点太远了（12 格以内）：在端点附近的墙上点', true); return; }
    if (best.d < g * 0.3) return;
    var path = awTraceLink(wk, src.res.md, awTracePixel(wk,{x:best.p[0],y:best.p[1]}), awTracePixel(wk,w));
    if (!path) return;
    autoWall.tseeds.push({ link: true, a: { x: best.p[0], y: best.p[1] }, b: { x: w.x, y: w.y }, path: path.map(function(p) { return awTraceWorld(wk,p); }) });
    awRun();
    autoWallSync();
    requestRender();
}

function awRunTrace() {
    var wk = awTraceWork();
    if (!wk) return;
    var g = gridSize(), tau = 0.05 + autoWall.trTol * 0.03, key = tau + '|' + autoWall.trBranch, out = [], bad = 0, kept = 0;
    for (var k = autoWall.tseeds.length - 1; k >= 0; k--) { // 只给最近 3 段留着模板（单击接线用；占内存）
        var sd = autoWall.tseeds[k];
        if (sd.link) continue;
        if (!sd.res || sd.key !== key) {
            sd.key = key;
            sd.res = awTraceWall(wk, awTracePixel(wk,sd.a), awTracePixel(wk,sd.b), tau, autoWall.trBranch);
        }
        if (sd.res && sd.res.md && ++kept > 3) sd.res.md = null;
    }
    autoWall.tseeds = autoWall.tseeds.filter(function(sd) {
        if (sd.link || (sd.res && !sd.res.bad)) return true;
        bad++;
        return false;
    });
    if (bad) notice('这一段描得不像一面规整的墙（跨过了壁炉、门、拐角，或者是洞穴岩壁这种不规则的边）——换一段描；洞穴用「点地板」', true, 6000);
    var eps = Math.max(1, g * autoWall.simp / 20);
    autoWall.tseeds.forEach(function(sd) {
        var ls = sd.link ? [sd.path] : sd.res.map(function(l) { return l.map(function(p) { return awTraceWorld(wk,p); }); });
        // 后描的段不重复画先描出来的墙
        var mine = awDropExisting(ls.map(function(l) { return awAxisSnap(awSimplify(l, eps)); }).filter(function(l) { return l.length > 1; }), g * 0.25, g * 0.3, out);
        out = out.concat(mine);
    });
    autoWall.lines = awDropExisting(out, g * 0.25, g * 0.3).slice(0, 400);
    // 认出来的门：端点吸到附近的预览墙端（不留缝），和现有墙 / 别的门重合的不要
    var ends = [];
    autoWall.lines.forEach(function(l) { ends.push(l[0], l[l.length - 1]); });
    var snap = function(p) {
        var best = null, bd = g * 0.3;
        ends.forEach(function(q) { var d = Math.hypot(q[0] - p[0], q[1] - p[1]); if (d < bd) { bd = d; best = q; } });
        return best ? [best[0], best[1]] : p;
    };
    var doors = [];
    autoWall.tseeds.forEach(function(sd) {
        if (sd.link || !sd.res || !sd.res.doors) return;
        sd.res.doors.forEach(function(dr) {
            var a = snap(awTraceWorld(wk,dr[0])), b = snap(awTraceWorld(wk,dr[1]));
            if (Math.hypot(b[0] - a[0], b[1] - a[1]) < g * 0.2) return;
            var mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
            if (doors.some(function(o) { return Math.hypot((o[0][0] + o[1][0]) / 2 - mid[0], (o[0][1] + o[1][1]) / 2 - mid[1]) < g * 0.3; })) return;
            doors.push([a, b]);
        });
    });
    autoWall.doors = awDropExisting(doors, g * 0.25, g * 0.15, []).filter(function(l) { return l.length === 2 || awLen(l) >= g * 0.2; }).slice(0, 100);
}

// 偏离水平 / 竖直不到 4° 的段拉正（建筑墙大多横平竖直）
function awAxisSnap(pts) {
    var out = pts.map(function(p) { return [p[0], p[1]]; }), tan4 = Math.tan(4 * Math.PI / 180);
    for (var i = 1; i < out.length; i++) {
        var a = out[i - 1], b = out[i], dx = b[0] - a[0], dy = b[1] - a[1];
        if (Math.abs(dy) <= Math.abs(dx) * tan4) { var my = (a[1] + b[1]) / 2; a[1] = my; b[1] = my; }
        else if (Math.abs(dx) <= Math.abs(dy) * tan4) { var mx = (a[0] + b[0]) / 2; a[0] = mx; b[0] = mx; }
    }
    return out;
}

function autoWallSeed(w) {
    var wk = autoWall.work, b = autoWall.box;
    if (!wk) return;
    var px = Math.floor((w.x - b.x0) * wk.sc), py = Math.floor((w.y - b.y0) * wk.sc);
    if (px < 0 || py < 0 || px >= wk.W || py >= wk.H) return;
    autoWall.seeds.push({ x: w.x, y: w.y, px: px, py: py });
    awRun();
    autoWallSync();
    requestRender();
}

function awSchedule() {
    clearTimeout(autoWall.timer);
    autoWall.timer = setTimeout(function() { awRun(); autoWallSync(); requestRender(); }, 60);
}

function awRun() {
    if (autoWall.mode === 'trace') { awRunTrace(); return; }
    autoWall.doors = [];
    var wk = autoWall.work;
    if (!wk) return;
    var paths = autoWall.mode === 'band' ? awBand(wk) : autoWall.mode === 'line' ? awLines(wk) : awFloor(wk);
    var b = autoWall.box, g = gridSize();
    var eps = Math.max(0.7, g * autoWall.simp / (autoWall.mode === 'floor' ? 8 : 20) * wk.sc), minLen = g * 0.4 * wk.sc; // 点地板只要大致轮廓，精简得狠一些
    var out = [];
    paths.forEach(function(pts) {
        if (pts.length < 2) return;
        var closed = pts.length > 3 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1];
        var s = awSimplify(pts, eps);
        if (s.length < 2 || awLen(s) < minLen) return;
        if (closed && s.length < 4) return;
        out.push(s.map(function(p) { return [b.x0 + (p[0] + 0.5) / wk.sc, b.y0 + (p[1] + 0.5) / wk.sc]; }));
    });
    autoWall.lines = awDropExisting(out, g * 0.25, g * 0.3).slice(0, 400);
}

// 去掉和现有墙重合的部分（反复框同一块地方不会画出重复的墙）：沿线每隔一小段取样，离现有墙 tol 以内的算已经画过
function awDropExisting(lines, tol, minLen, extra) {
    var segs = [];
    (extra || []).forEach(function(l) { for (var i = 1; i < l.length; i++) segs.push([l[i - 1][0], l[i - 1][1], l[i][0], l[i][1]]); });
    wallItems().forEach(function(it) {
        if (!it.points) return;
        for (var i = 1; i < it.points.length; i++) segs.push([it.x + it.points[i - 1][0], it.y + it.points[i - 1][1], it.x + it.points[i][0], it.y + it.points[i][1]]);
    });
    if (!extra) autoWall.skipped = false;
    if (!segs.length) return lines;
    var near = function(x, y, ux, uy) { // (ux, uy)：新线这一段的单位方向；只有方向基本平行的现有墙才算重合（垂直接上的不算）
        return segs.some(function(s) {
            var dx = s[2] - s[0], dy = s[3] - s[1], L2 = dx * dx + dy * dy;
            if (L2 && Math.abs(dx * uy - dy * ux) / Math.sqrt(L2) > 0.34) return false;
            var t = L2 ? Math.max(0, Math.min(1, ((x - s[0]) * dx + (y - s[1]) * dy) / L2)) : 0;
            return Math.hypot(x - s[0] - t * dx, y - s[1] - t * dy) <= tol;
        });
    };
    var out = [];
    lines.forEach(function(pts) {
        var cur = null, tail = null; // cur：当前这段没画过的部分；tail：它最后一个取样点（还不是拐点）
        var close = function() {
            if (cur) { if (tail) cur.push(tail); if (awLen(cur) >= minLen) out.push(cur); }
            cur = null; tail = null;
        };
        for (var i = 1; i < pts.length; i++) {
            var a = pts[i - 1], b = pts[i], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, k = Math.max(1, Math.ceil(L / tol));
            var ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L;
            for (var j = i === 1 ? 0 : 1; j <= k; j++) {
                var q = [a[0] + (b[0] - a[0]) * j / k, a[1] + (b[1] - a[1]) * j / k];
                if (near(q[0], q[1], ux, uy)) { if (!extra) autoWall.skipped = true; close(); continue; }
                if (!cur) { cur = [q]; tail = null; } else if (j === k) { cur.push(q); tail = null; } else tail = q;
            }
        }
        close();
    });
    return out;
}

function autoWallCommit() {
    var lines = autoWall.lines, doors = autoWall.doors || [];
    if (!lines.length && !doors.length) return;
    var source = autoWall.source;
    var tile = source.id && scene.items[source.id];
    var valid = source.id ? tile && terrainLayerVisible(tile) && tileAppearance(tile).visible &&
        tileAppearance(tile).opacity > 0 && tile.x === source.x && tile.y === source.y &&
        tile.w === source.w && tile.h === source.h && getImg(tile.asset) === source.img :
        activeTerrainLayer() === terrainLayerId({layer:'base'}) && getImg(scene.props.mapAsset) === source.img;
    if (!valid) {
        autoWallClear();
        notice('识别区域的地形已变化，请重新识别', true);
        return;
    }
    var z = nextZ(), items = [], nd = 0;
    lines.forEach(function(pts) {
        for (var s = 0; s < pts.length - 1; s += 199) { // 太长的折线拆开
            var part = pts.slice(s, s + 200);
            if (part.length < 2) continue;
            var o = part[0];
            items.push({ id: genId(), kind: 'wall', wtype: 'wall', x: Math.round(o[0] * 10) / 10, y: Math.round(o[1] * 10) / 10, z: z + items.length,
                points: part.map(function(p) { return [Math.round((p[0] - o[0]) * 10) / 10, Math.round((p[1] - o[1]) * 10) / 10]; }) });
        }
    });
    doors.forEach(function(pts) { // 沿墙延伸认出来的门（地图上画的门）
        var o = pts[0], it = { id: genId(), kind: 'wall', wtype: 'door', x: Math.round(o[0] * 10) / 10, y: Math.round(o[1] * 10) / 10, z: z + items.length,
            points: pts.map(function(p) { return [Math.round((p[0] - o[0]) * 10) / 10, Math.round((p[1] - o[1]) * 10) / 10]; }) };
        if (wallOpts.lockDoor) it.locked = true;
        items.push(it);
        nd++;
    });
    createItems(items);
    notice('已生成 ' + (items.length - nd) + ' 段墙体' + (nd ? '、' + nd + ' 扇门' : '') + '（Ctrl+Z 可撤销）；门洞可以用「🚪 找门洞」一键补门，多余的墙在「选择」里框选删除', false, 6000);
    autoWallClear();
}

// ---------- 沿墙延伸 ----------
// 思路（遥感里的半自动道路追踪 + 医学图像的「从一个点生长最短路」）：
// 1. 学：用户描的那段 → 墙横截面模板（中间权重高、两侧地面低）；同一段自己的差异 = base，往两侧平移到地面的差异 = bg。
//    地图上任一点、任一方向的「不像墙程度」u = (差异 - base) / (bg - base)：墙上 ≈ 0，地面 ≈ 1（按需计算并缓存）。
// 2. 长：从描的两头出发，每次在附近跑一次 Dijkstra（每步代价 = 步长 × (0.1 + u)），第一个沿路径走出 λ（1.5 格）的点
//    就是下一个关键点（Benmansour & Cohen 2009）——一次看 1.5 格而不是一步一步贪心，柱子、灯、窗框这种短遮挡会被绕 / 跨过去，
//    拐角自然拐过去；这 1.5 格的平均代价超过门槛（宽松度）= 墙走到头 / 门洞，就停。
// 3. 分叉：同一次搜索里还有别的方向也够便宜（和主路分开 ≥ 40°、不贴着主路）= 岔路口，记下来稍后接着长。
// 4. 碰到已经描出来的墙（不是自己刚走过的那一段）就接上并停 —— 房间绕一圈会闭合，T 字口会接好。
// 坐标：外面用工作图像素；里面在「粗图」上算（每格约 12 像素，压掉纹理也快）。
var AW_DX = [1, 1, 0, -1, -1, -1, 0, 1], AW_DY = [0, 1, 1, 1, 0, -1, -1, -1];

// 描的那段墙有多厚（工作图像素）：沿描的线把横截面亮度平均起来，找线两侧方向相反、最强的一对边缘；找不到返回 0
function awTraceThick(wk, A, B, cell) {
    var W = wk.W, H = wk.H, src = wk.rgb, L = Math.hypot(B.x - A.x, B.y - A.y);
    if (L < 2) return 0;
    var mx = (B.x - A.x) / L, my = (B.y - A.y) / L, R = Math.max(6, Math.round(cell * 0.5)), N = 2 * R + 1;
    var prof = new Float32Array(N), cnt = new Float32Array(N), g = new Float32Array(N), o, t;
    for (t = 0; t <= L; t += 1) for (o = -R; o <= R; o++) {
        var x = Math.round(A.x + mx * t - my * o), y = Math.round(A.y + my * t + mx * o);
        if (x < 0 || y < 0 || x >= W || y >= H) continue;
        var i = (y * W + x) * 4;
        prof[o + R] += (src[i] * 299 + src[i + 1] * 587 + src[i + 2] * 114) / 1000;
        cnt[o + R]++;
    }
    for (o = 0; o < N; o++) { if (!cnt[o]) return 0; prof[o] /= cnt[o]; }
    var mg = 0;
    for (o = 2; o < N - 2; o++) { g[o] = (prof[o + 2] + prof[o + 1] - prof[o - 1] - prof[o - 2]) / 6; mg = Math.max(mg, Math.abs(g[o])); }
    // 先找最强的一对，再在强度不低于它 70% 的里面挑最窄的（远处地面上的光影、别的墙边也可能成对，墙本身的两条边离线最近）
    var best = 0, th = 0, cm = Math.max(1, Math.round(cell * 0.02)), a, b, v;
    for (a = 2; a <= R - cm; a++) for (b = R + cm; b < N - 2; b++) {
        if (g[a] * g[b] < 0 && (v = Math.min(Math.abs(g[a]), Math.abs(g[b]))) > best) best = v;
    }
    if (best < 2 || best < mg * 0.35) return 0;
    for (a = 2; a <= R - cm; a++) for (b = R + cm; b < N - 2; b++) {
        if (g[a] * g[b] < 0 && Math.min(Math.abs(g[a]), Math.abs(g[b])) >= best * 0.7 && (!th || b - a < th)) th = b - a;
    }
    return th;
}

// 粗图（每像素 = ds × ds 个工作图像素的平均色），按 ds 缓存
function awTraceCoarse(wk, ds) {
    wk.cos = wk.cos || {};
    if (wk.cos[ds]) return wk.cos[ds];
    var W = wk.W, CW = Math.floor(W / ds), CH = Math.floor(wk.H / ds), a = new Float32Array(CW * CH * 3), src = wk.rgb, n = ds * ds;
    for (var y = 0; y < CH; y++) for (var x = 0; x < CW; x++) {
        var r = 0, g = 0, b = 0;
        for (var yy = y * ds; yy < y * ds + ds; yy++) for (var xx = x * ds, i = (yy * W + xx) * 4; xx < x * ds + ds; xx++, i += 4) { r += src[i]; g += src[i + 1]; b += src[i + 2]; }
        var o = (y * CW + x) * 3;
        a[o] = r / n; a[o + 1] = g / n; a[o + 2] = b / n;
    }
    wk.cos[ds] = { ds: ds, W: CW, H: CH, c: a };
    return wk.cos[ds];
}

// 从描的那段（粗图坐标 a → b）学模板；返回 u(像素, 方向 0..7)，或 { bad } / null
// thc = 量出来的墙厚（粗图像素，0 = 没量出来）：横截面只看墙本身加两侧各一点地面，不再固定看 0.9 格
function awTraceModel(co, a, b, cc, thc) {
    var W = co.W, H = co.H, img = co.c;
    var P = Math.max(3, Math.round(thc ? Math.min(cc * 0.45, thc * 1.6) : cc * 0.45)), NO = 2 * P + 1, wts = [], wsum = 0;
    for (var o = -P; o <= P; o++) { var wt = Math.abs(o) <= P / 2 ? 1 : 0.15; wts.push(wt); wsum += wt; }
    var smp = function(x, y, out, k) {
        if (x < 0 || y < 0 || x > W - 1.001 || y > H - 1.001) return false;
        var x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0, i = (y0 * W + x0) * 3, j = i + W * 3;
        for (var c = 0; c < 3; c++) out[k + c] += (img[i + c] * (1 - fx) + img[i + 3 + c] * fx) * (1 - fy) + (img[j + c] * (1 - fx) + img[j + 3 + c] * fx) * fy;
        return true;
    };
    // (x, y) 处、沿 (mx, my) 走的横截面：沿方向前后各取一点平均（压纹理）
    var prof = function(x, y, mx, my, out) {
        out.fill(0);
        var nx = -my, ny = mx;
        for (var t = -1; t <= 1; t++) for (var q = -P; q <= P; q++)
            if (!smp(x + mx * t + nx * q, y + my * t + ny * q, out, (q + P) * 3)) return false;
        for (q = 0; q < NO * 3; q++) out[q] /= 3;
        return true;
    };
    var L0 = Math.hypot(b.x - a.x, b.y - a.y);
    if (L0 < 2) return null;
    var m0x = (b.x - a.x) / L0, m0y = (b.y - a.y) / L0;
    var T = new Float32Array(NO * 3), pr = new Float32Array(NO * 3), cnt = 0;
    for (var t = 0; t <= L0; t += 0.5) {
        if (!prof(a.x + m0x * t, a.y + m0y * t, m0x, m0y, pr)) continue;
        for (var q = 0; q < NO * 3; q++) T[q] += pr[q];
        cnt++;
    }
    if (!cnt) return null;
    for (q = 0; q < NO * 3; q++) T[q] /= cnt;
    var Tm = [0, 0, 0];
    for (q = 0; q < NO; q++) for (var c = 0; c < 3; c++) Tm[c] += wts[q] * T[q * 3 + c] / wsum;
    // 差异：扣掉各自平均色（明暗只算 1/4），正反两个朝向取小的，丢掉最不像的 25% 位置（窗框、挂件、挡住的木桶）
    var dq = new Float32Array(NO), dr = new Float32Array(NO), am = [0, 0, 0];
    // 中间（墙本身）丢掉最不像的 25%（窗框、挂件）；两侧只要有一侧对得上（外墙一侧是虚空、内墙两侧都是地板，都算同一种墙）
    var Pc = Math.floor(P / 2), cs = new Float32Array(2 * Pc + 1);
    var trim = function(d) {
        var n = 0, k, j;
        for (k = P - Pc; k <= P + Pc; k++) {
            var v = d[k];
            for (j = n++; j > 0 && cs[j - 1] > v; j--) cs[j] = cs[j - 1];
            cs[j] = v;
        }
        var keep = Math.ceil(n * 0.75), c = 0;
        for (k = 0; k < keep; k++) c += cs[k];
        var sl = 0, sr = 0;
        for (k = 0; k < P - Pc; k++) { sl += d[k]; sr += d[NO - 1 - k]; }
        return 0.7 * c / keep + 0.3 * Math.min(sl, sr) / (P - Pc);
    };
    var cost = function(p) {
        am[0] = am[1] = am[2] = 0;
        for (var q = 0; q < NO; q++) for (var c = 0; c < 3; c++) am[c] += wts[q] * p[q * 3 + c] / wsum;
        var shift = 0;
        for (c = 0; c < 3; c++) shift += (am[c] - Tm[c]) * (am[c] - Tm[c]);
        for (q = 0; q < NO; q++) {
            var s1 = 0, s2 = 0, r = NO - 1 - q;
            for (c = 0; c < 3; c++) {
                var pv = p[q * 3 + c] - am[c], d1 = pv - (T[q * 3 + c] - Tm[c]), d2 = pv - (T[r * 3 + c] - Tm[c]);
                s1 += d1 * d1; s2 += d2 * d2;
            }
            dq[q] = s1 / 3; dr[q] = s2 / 3;
        }
        return Math.min(trim(dq), trim(dr)) + shift / 3 * 0.25;
    };
    var lineCost = function(off) {
        var s = 0, n = 0, nx = -m0y, ny = m0x;
        for (var t = 0; t <= L0; t += 1) { if (prof(a.x + m0x * t + nx * off, a.y + m0y * t + ny * off, m0x, m0y, pr)) { s += cost(pr); n++; } }
        return n ? s / n : null;
    };
    var base = lineCost(0) || 0, bg = Infinity;
    [0.75, -0.75, 1.5, -1.5].forEach(function(k) { var v = lineCost(P * k); if (v !== null && v < bg) bg = v; });
    if (!isFinite(bg)) bg = base * 4 + 50;
    if (base > bg * 0.3) return { bad: true }; // 描的这段自己都不像同一面墙（跨过了壁炉、门、拐角）
    var den = bg - base, memo = new Float32Array(W * H * 4).fill(-1), s2 = Math.SQRT1_2;
    // 墙本身 / 两侧地面的平均色（判断缺口里是柱子、门还是通道；墙中间的颜色也进 u）
    var hw = Math.max(1, Math.min(P - 1, Math.round(thc ? thc * 0.4 : P / 3))), sw = Math.min(P, hw + Math.max(1, Math.round(thc ? thc * 0.25 : 1)));
    var avg = function(o0, o1) {
        var s = [0, 0, 0], n = 0;
        for (var q = o0; q <= o1; q++) { for (var c = 0; c < 3; c++) s[c] += T[(q + P) * 3 + c]; n++; }
        return n ? [s[0] / n, s[1] / n, s[2] / n] : null;
    };
    var cw = avg(-hw, hw), cf = [avg(-P, -sw), avg(sw, P)].filter(Boolean), csep = Infinity;
    cf.forEach(function(f) { csep = Math.min(csep, Math.hypot(f[0] - cw[0], f[1] - cw[1], f[2] - cw[2])); });
    csep = Math.max(25, isFinite(csep) ? csep : 0);
    var MX = [1, s2, 0, -s2], MY = [0, s2, 1, s2];
    // 边缘对：墙是一条有两条边的带子（一边亮→暗、另一边暗→亮，间距 = 墙厚）。地面砖缝的间距、明暗方向对不上，
    // 光比横截面花纹分不开（同一种石头的墙和地面）。量出墙厚时：离中线 ±墙厚/2 处要有和描的那段同方向的边，
    // 强度不到描的那段一半就加罚分 ue（0..1）
    var edge = null;
    if (thc >= 2) {
        if (!co.L) { co.L = new Float32Array(W * H); for (var li = 0; li < W * H; li++) co.L[li] = (img[li * 3] * 299 + img[li * 3 + 1] * 587 + img[li * 3 + 2] * 114) / 1000; }
        var Lb = function(x, y) {
            if (x < 0) x = 0; if (y < 0) y = 0; if (x > W - 1.001) x = W - 1.001; if (y > H - 1.001) y = H - 1.001;
            var x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0, i = y0 * W + x0, L = co.L;
            return (L[i] * (1 - fx) + L[i + 1] * fx) * (1 - fy) + (L[i + W] * (1 - fx) + L[i + W + 1] * fx) * fy;
        };
        var gN = function(x, y, nx, ny) { return Lb(x + nx, y + ny) - Lb(x - nx, y - ny); };
        var edgeR = function(x, y, mx, my, s) { // (mx, my) = 沿墙方向；s = 明暗方向
            var nx = -my, ny = mx, best = -Infinity;
            for (var h = thc / 2 - 1; h <= thc / 2 + 1; h += 1) {
                if (h < 1) continue;
                var r = Math.min(s * gN(x - nx * h, y - ny * h, nx, ny), -s * gN(x + nx * h, y + ny * h, nx, ny));
                if (r > best) best = r;
            }
            return best;
        };
        var seedR = function(s) { // 描的线不一定正好在墙中间：每处取横向 ±半个墙厚里最强的
            var t0, sum = 0, n = 0, hm = Math.ceil(thc / 2);
            for (t0 = 0; t0 <= L0; t0 += 1) {
                var bst = -Infinity;
                for (var dd = -hm; dd <= hm; dd++) bst = Math.max(bst, edgeR(a.x + m0x * t0 - m0y * dd, a.y + m0y * t0 + m0x * dd, m0x, m0y, s));
                sum += bst; n++;
            }
            return n ? sum / n : 0;
        };
        var rp = seedR(1), rn = seedR(-1), sg = rp >= rn ? 1 : -1, Rs = Math.max(rp, rn);
        if (Rs >= 4) edge = { s: sg, R: Rs, f: edgeR };
    }
    var u = function(i, k) {
        k &= 3;
        var v = memo[i * 4 + k];
        if (v >= 0) return v;
        var x = i % W, y = (i - x) / W;
        v = prof(x, y, MX[k], MY[k], pr) ? Math.max(0, Math.min(3, (cost(pr) - base) / den)) : 3;
        if (edge && v < 3) {
            // 量出墙厚时：花纹只算一半（同一面墙不同段的砖、光照差别大），主要看边缘对 + 中间带子的颜色
            // （花纹比较扣掉了各通道的平均值，木门和石墙的颜色差会被抵消，所以颜色单独算：离描的那段墙比墙和地面的色差还远就罚）
            v = v * 0.5 + Math.max(0, Math.min(1, 1 - edge.f(x, y, MX[k], MY[k], edge.s) / (0.5 * edge.R)));
            var ccx = 0, ccy = 0, ccz = 0, cn = 0, nx0 = -MY[k], ny0 = MX[k];
            for (var o = -hw; o <= hw; o++) {
                var sx = Math.round(x + nx0 * o), sy = Math.round(y + ny0 * o);
                if (sx < 0 || sy < 0 || sx >= W || sy >= H) continue;
                var si = (sy * W + sx) * 3;
                ccx += img[si]; ccy += img[si + 1]; ccz += img[si + 2]; cn++;
            }
            if (cn) v += Math.max(0, Math.min(1, Math.hypot(ccx / cn - cw[0], ccy / cn - cw[1], ccz / cn - cw[2]) / csep - 1));
            v = Math.min(3, v);
        }
        memo[i * 4 + k] = v;
        return v;
    };
    return { u: u, base: base, bg: bg, co: co, edge: edge, hw: hw, sw: sw, P: P, cw: cw, cf: cf };
}

// 返回若干条折线（工作图像素）：[主线（两头延伸 + 描的那段）, 岔路...]；或 { bad } / null
function awTraceWall(wk, A, B, tau, branch) {
    // 粗图分辨率跟着墙厚走（墙厚约 6 个粗像素），量不出来才按格子（每格 12 像素）；像素总数封顶
    var cell = gridSize() * wk.sc, th = awTraceThick(wk, A, B, cell);
    var dsMax = Math.max(1, Math.round(cell / 12)), dsMin = Math.max(1, Math.round(cell / 48), Math.ceil(Math.sqrt(wk.W * wk.H / 1.2e6)));
    var co = awTraceCoarse(wk, th ? Math.max(dsMin, Math.min(dsMax, Math.round(th / 6))) : Math.max(dsMin, dsMax));
    var ds = co.ds, W = co.W, H = co.H, N = W * H, cc = cell / ds;
    var a = { x: A.x / ds - 0.5, y: A.y / ds - 0.5 }, b = { x: B.x / ds - 0.5, y: B.y / ds - 0.5 };
    var md = awTraceModel(co, a, b, cc, th / ds);
    if (!md || md.bad) return md;
    if (th) tau = Math.min(0.7, tau * 1.75); // 细分辨率下同一面墙不同段的差别更大，门槛跟着放宽（默认 0.2 → 0.35）
    var u = md.u, EPS = 0.1, lim = EPS + tau, lam = Math.max(4, cc * 1.5), cap = lim * lam + cc * (th ? 0.15 : 0.5) * (EPS + 1.5); // 允许中途跨过一小段遮挡（壁灯、裂缝）；量出墙厚时柱子、门、通道交给 jumpOver
    // 描过的点占的半径：量出墙厚时 ≈ 一个墙厚（墙薄、交叉口密的地图，0.4 格会把旁边的岔路也盖住）
    var thc = th / ds, sr = Math.max(1, Math.round(thc ? Math.max(2, Math.min(cc * 0.4, thc)) : cc * 0.4)), nearK = Math.max(sr * 1.5, Math.min(cc * 0.6, sr * 3)), maxPts = Math.round(cc * 600);
    // 已描出来的点：pts[id] = 像素；stamp[像素] = 附近最近盖上去的点 id（半径 0.4 格）
    var pts = [0], stamp = new Int32Array(N);
    var addPt = function(i) {
        var id = pts.length;
        pts.push(i);
        var x = i % W, y = (i - x) / W;
        for (var yy = Math.max(0, y - sr); yy <= Math.min(H - 1, y + sr); yy++)
            for (var xx = Math.max(0, x - sr); xx <= Math.min(W - 1, x + sr); xx++)
                if ((xx - x) * (xx - x) + (yy - y) * (yy - y) <= sr * sr) stamp[yy * W + xx] = id;
        return id;
    };
    var pix = function(p) { return Math.max(0, Math.min(H - 1, Math.round(p.y))) * W + Math.max(0, Math.min(W - 1, Math.round(p.x))); };
    // Dijkstra 用的数组（每次只重置碰过的）
    var dist = new Float32Array(N).fill(Infinity), elen = new Float32Array(N), prev = new Int32Array(N), seen = [];
    var hq = awHeap();
    var xy = function(i) { var x = i % W; return { x: x, y: (i - x) / W }; };
    var backtrack = function(i, stopAt) { var out = []; while (i !== stopAt && i >= 0) { out.push(i); i = prev[i]; } return out.reverse(); };
    // 路径上每步的 u，丢掉最差的 20%（壁灯、柱子、挡住的木桶）再平均
    // 量出墙厚时：路上连续一小段（runMax）都不像墙 = 门、通道、柱子，这条路不算（停下来交给 jumpOver 分类），
    // 不然 1.5 格的平均会把三分之一格的门洞平均掉，直接穿过去
    var runMax = th ? Math.max(2, cc * 0.12) : Infinity;
    var badRun = function(path, from) { // 第一段过长的「不像墙」从哪一步开始；没有返回 -1
        var run = 0;
        for (var k = 1; k < path.length; k++) {
            var p = xy(path[k - 1]), q = xy(path[k]);
            run = u(path[k], dirOf(q.x - p.x, q.y - p.y)) > 0.75 ? run + 1 : 0;
            if (run > runMax && k - run >= (from || 0)) return k - run;
        }
        return -1;
    };
    var pathTrim = function(path) {
        if (badRun(path) >= 0) return Infinity;
        var v = [];
        for (var k = 1; k < path.length; k++) { var p = xy(path[k - 1]), q = xy(path[k]); v.push(u(path[k], dirOf(q.x - p.x, q.y - p.y))); }
        return trimMean(v);
    };
    // 丢掉最差的一部分再平均：量出墙厚时只丢 10%（长一点的遮挡、门、通道交给 jumpOver 判断），否则 20%
    var trimKeep = th ? 0.9 : 0.8;
    var trimMean = function(v) {
        if (!v.length) return 0;
        v.sort(function(x, y) { return x - y; });
        var k;
        var keep = Math.max(1, Math.ceil(v.length * trimKeep)), s = 0;
        for (k = 0; k < keep; k++) s += v[k];
        return s / keep;
    };
    var dirOf = function(dx, dy) { for (var k = 0; k < 8; k++) if (AW_DX[k] === dx && AW_DY[k] === dy) return k; return 0; };
    // 一根枝：路径（像素数组）、最近走过的点 id（不算「碰到别的墙」，也不许往回走）
    var branches = [], queue = [];
    var mkRecent = function(ids) { var r = { q: ids.slice(-Math.ceil(lam * 2.5)), s: null }; r.s = new Set(r.q); return r; };
    var pushRecent = function(r, id) { r.q.push(id); r.s.add(id); if (r.q.length > lam * 2.5) r.s.delete(r.q.shift()); };
    var total = 0;
    var put = function(br, q, tag) { br.path.push(q); br.tag.push(tag); pushRecent(br.rec, addPt(q)); total++; };
    // 墙断了：顺着原方向往前看 0.15～1.6 格，同一条线上墙又出现了就跨过去。缺口逐段分类（tag）：
    // 0 = 柱子、墙垛、换了花纹的墙（照样连成墙）；1 = 画出来的门（输出成门）；2 = 通道（地面连过去了，留空）
    var dir8 = function(d) { return Math.round(Math.atan2(d.y, d.x) / (Math.PI / 4)) & 7; };
    var cdist = function(p, q) { return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); };
    var sepWF = Infinity;
    md.cf.forEach(function(f) { sepWF = Math.min(sepWF, cdist(md.cw, f)); });
    var sep = Math.max(20, isFinite(sepWF) ? sepWF : 0); // 墙和地面的颜色差，当「像不像」的尺度
    // 每一处看三样：中间（墙厚那么宽）的颜色 cg、两侧本地的地面 sl / sr、墙线两边（±墙厚/2）有没有成对的边缘 band。
    // 门也是一条「带子」（在墙线上、有两条边），只是颜色不像墙；通道没有边，地面直接连过去；柱子比墙宽（没边）但颜色像墙。
    // 通道和缺口本地的两侧比，不和描的那段旁边比（那里的地面可能被火光、阴影染了色）
    // 颜色边缘对（不分明暗方向，看颜色差）：门可能和地面一样亮、只是颜色不同（木头）
    var Cb = function(x, y, out) {
        if (x < 0) x = 0; if (y < 0) y = 0; if (x > W - 1.001) x = W - 1.001; if (y > H - 1.001) y = H - 1.001;
        var x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0, i = (y0 * W + x0) * 3, j = i + W * 3, c = co.c;
        for (var k = 0; k < 3; k++) out[k] = (c[i + k] * (1 - fx) + c[i + 3 + k] * fx) * (1 - fy) + (c[j + k] * (1 - fx) + c[j + 3 + k] * fx) * fy;
    };
    var ca = [0, 0, 0], cb = [0, 0, 0];
    var cStep = function(x, y, nx, ny) { Cb(x + nx, y + ny, ca); Cb(x - nx, y - ny, cb); return cdist(ca, cb); };
    var cEdge = function(x, y, mx, my) {
        var nx = -my, ny = mx, best = 0, h0 = th / ds / 2;
        for (var h = h0 - 1; h <= h0 + 1; h += 1) if (h >= 1) best = Math.max(best, Math.min(cStep(x - nx * h, y - ny * h, nx, ny), cStep(x + nx * h, y + ny * h, nx, ny)));
        return best;
    };
    var ceSeed = 0;
    var seedCE = function() { // 描的那段墙自己的颜色边缘强度（每处取横向 ±半个墙厚里最强的）
        if (ceSeed) return ceSeed;
        var L = Math.hypot(b.x - a.x, b.y - a.y), mx = (b.x - a.x) / L, my = (b.y - a.y) / L, hm = Math.ceil(th / ds / 2), sum = 0, n = 0;
        for (var t = 0; t <= L; t += 1) {
            var bst = 0;
            for (var dd = -hm; dd <= hm; dd++) bst = Math.max(bst, cEdge(a.x + mx * t - my * dd, a.y + my * t + mx * dd, mx, my));
            sum += bst; n++;
        }
        ceSeed = Math.max(4, n ? sum / n : 4);
        return ceSeed;
    };
    var gapTags = function(e, r) {
        var len = Math.hypot(r.x - e.x, r.y - e.y), n = Math.ceil(len), tags = [];
        var gx = (r.x - e.x) / len, gy = (r.y - e.y) / len, w = Math.max(1, Math.round(cc * 0.08)), ed = md.edge;
        var mean = function(t0, t1, o0, o1) {
            var s = [0, 0, 0], c = 0;
            for (var t = Math.max(1, t0); t <= Math.min(len, t1); t++) for (var o = o0; o <= o1; o++) {
                var x = Math.round(e.x + gx * t - gy * o), y = Math.round(e.y + gy * t + gx * o);
                if (x < 0 || y < 0 || x >= W || y >= H) continue;
                var i = (y * W + x) * 3;
                s[0] += co.c[i]; s[1] += co.c[i + 1]; s[2] += co.c[i + 2]; c++;
            }
            return c ? [s[0] / c, s[1] / c, s[2] / c] : null;
        };
        for (var t = 1; t <= n; t++) {
            var cg = mean(t - w, t + w, -md.hw, md.hw), sl = mean(t - w, t + w, -md.P, -md.sw), sr = mean(t - w, t + w, md.sw, md.P);
            if (!cg) { tags.push(0); continue; }
            var dW = cdist(cg, md.cw), dS = sl && sr ? Math.max(cdist(cg, sl), cdist(cg, sr)) : Infinity, band = null;
            if (ed) {
                var es = 0, ec = 0;
                for (var tt = Math.max(1, t - w); tt <= Math.min(len, t + w); tt++) {
                    var bx = 0;
                    for (var lo = -1; lo <= 1; lo++) bx = Math.max(bx, cEdge(e.x + gx * tt - gy * lo, e.y + gy * tt + gx * lo, gx, gy));
                    es += bx; ec++;
                }
                band = ec ? es / ec >= seedCE() * 0.35 : null;
            }
            var wl = dW < sep * 0.6;
            tags.push(band === false ? (wl && dW < dS ? 0 : 2) : band === true ? (wl ? 0 : 1) : (wl && dW <= dS ? 0 : dS < sep * 0.6 ? 2 : 1));
        }
        // 太短的门 / 通道段并到前一段（零星的颜色变化不算）
        var fix = function(tag, minLen) {
            for (var a = 0; a < n;) {
                var b = a;
                while (b < n && tags[b] === tags[a]) b++;
                if (tags[a] === tag && b - a < minLen) for (var q = a; q < b; q++) tags[q] = a > 0 ? tags[a - 1] : (b < n ? tags[b] : 0);
                a = b;
            }
        };
        fix(1, cc * 0.2);
        fix(2, cc * 0.15);
        if (typeof AW_DEBUG !== 'undefined') AW_DEBUG.push({ e: e, r: r, len: len / cc, tags: tags.join('') });
        return tags;
    };
    var jumpOver = function(br) {
        // 先退回到最后一个像墙的点（路可能已经吃进门里一小截，缺口要从门边算起）
        while (br.path.length > 2) {
            var q0 = xy(br.path[br.path.length - 1]), p0 = xy(br.path[br.path.length - 2]);
            if (br.tag[br.tag.length - 1] || u(br.path[br.path.length - 1], dirOf(q0.x - p0.x, q0.y - p0.y)) <= 0.5) break;
            br.path.pop(); br.tag.pop();
        }
        // 方向 / 起点：最近 1.5 格路径点的最小二乘直线（主方向），末端投影到这条线上（末尾常有个小钩，直接连会斜着跳出去）
        var e = xy(br.path[br.path.length - 1]), d = br.dir;
        var nb0 = Math.min(br.path.length, Math.round(cc * 1.5));
        if (nb0 >= Math.max(3, cc * 0.3)) {
            var mxs = 0, mys = 0, sxx = 0, syy = 0, sxy = 0, q, pq;
            for (q = br.path.length - nb0; q < br.path.length; q++) { pq = xy(br.path[q]); mxs += pq.x; mys += pq.y; }
            mxs /= nb0; mys /= nb0;
            for (q = br.path.length - nb0; q < br.path.length; q++) { pq = xy(br.path[q]); sxx += (pq.x - mxs) * (pq.x - mxs); syy += (pq.y - mys) * (pq.y - mys); sxy += (pq.x - mxs) * (pq.y - mys); }
            var ang = Math.atan2(2 * sxy, sxx - syy) / 2, fd = { x: Math.cos(ang), y: Math.sin(ang) }, td = tailDir(br.path, cc * 1.5);
            if (fd.x * td.x + fd.y * td.y < 0) { fd.x = -fd.x; fd.y = -fd.y; }
            var pr0 = (e.x - mxs) * fd.x + (e.y - mys) * fd.y;
            d = fd; e = { x: mxs + fd.x * pr0, y: mys + fd.y * pr0 };
        }
        if (!d.x && !d.y) return null;
        var k = dir8(d);
        // 接着出现的墙门槛放宽一些（同一面墙不同段的砖、光照会有差别，地面一般 ≥ 1）
        var Lr = Math.max(3, Math.round(cc * 0.3)), lat = Math.max(1, Math.round(cc * 0.08)), jtau = Math.max(0.5, tau * 1.6);
        for (var s = Math.max(2, Math.round(cc * 0.15)); s <= cc * 1.6; s++) {
            var best = null;
            for (var o = -lat; o <= lat; o++) {
                var cx = e.x + d.x * s - d.y * o, cy = e.y + d.y * s + d.x * o, vals = [], ok = true;
                for (var r = 0; r < Lr && ok; r++) {
                    var x = Math.round(cx + d.x * r), y = Math.round(cy + d.y * r);
                    if (x < 0 || y < 0 || x >= W || y >= H) ok = false;
                    else vals.push(u(y * W + x, k));
                }
                if (!ok) continue;
                for (var run = 0, rr = 0; rr < vals.length && run <= runMax; rr++) run = vals[rr] > 0.75 ? run + 1 : 0; // 中间不能有一长段不像墙
                if (run > runMax) continue;
                var m = trimMean(vals);
                if (m <= jtau && (!best || m < best.m)) best = { m: m, x: cx, y: cy };
            }
            if (!best) continue;
            var tags = gapTags(e, best), len = Math.hypot(best.x - e.x, best.y - e.y), last = br.path[br.path.length - 1];
            var add = function(p, tag) { // 碰到别处描过的墙就接上并停
                var q = pix(p);
                if (q === last) return true;
                last = q;
                if (stamp[q] && !br.rec.s.has(stamp[q])) { br.join = stamp[q]; return false; }
                put(br, q, tag);
                return true;
            };
            for (var t = 1; t <= Math.ceil(len); t++) {
                var f = Math.min(1, t / len);
                if (!add({ x: e.x + (best.x - e.x) * f, y: e.y + (best.y - e.y) * f }, t < len ? tags[t - 1] : 0)) return 'join';
            }
            for (r = 1; r < Lr; r++) if (!add({ x: best.x + d.x * r, y: best.y + d.y * r }, 0)) return 'join';
            return 'ok';
        }
        return null;
    };
    var walk = function(br) {
        for (var guard = 0; guard < 2000 && total < maxPts; guard++) {
            var K = br.path[br.path.length - 1], kp = xy(K), dir = br.dir;
            seen.forEach(function(i) { dist[i] = Infinity; });
            seen = [K]; hq.clear();
            dist[K] = 0; elen[K] = 0; prev[K] = -1; hq.push(K, 0);
            var done = new Set(), main = null, tailBest = null, tries = 0;
            while (hq.d.length) {
                var d0 = hq.d[0], i = hq.pop();
                if (done.has(i)) continue;
                done.add(i);
                if (d0 > cap) break;
                var E = elen[i], mean = E > 0 ? d0 / E : 0, id = stamp[i];
                // fp = 往前走了多远：接上别的墙、剩下那一截都只能往前，不许倒回去（描得短时另一头刚画的线就在身后）
                var ip = xy(i), fp = (ip.x - kp.x) * dir.x + (ip.y - kp.y) * dir.y;
                var goal = i !== K && id && !br.rec.s.has(id) && E >= cc * 0.3 && fp > 0;
                var lat = Math.abs((ip.x - kp.x) * dir.y - (ip.y - kp.y) * dir.x); // 墙到头剩下的一截：顺着原方向，不许横着偏出去（拐弯交给主路 / 岔路）
                if (E >= cc * 0.3 && fp >= cc * 0.2 && (!th || lat <= Math.max(1.5, thc * 0.75)) && mean <= lim && (!tailBest || E > elen[tailBest])) tailBest = i;
                if ((goal || E >= lam) && mean <= lim * 1.8 && tries++ < 40) {
                    var cp = backtrack(i, -1);
                    if (pathTrim(cp) <= tau) { main = { i: i, join: goal ? id : 0, path: cp }; break; }
                }
                if (goal || E > lam + cc) continue; // 碰到别的墙 / 走够远了：不再往外长
                var p = xy(i);
                for (var k = 0; k < 8; k++) {
                    var x = p.x + AW_DX[k], y = p.y + AW_DY[k];
                    if (x < 0 || y < 0 || x >= W || y >= H) continue;
                    var j = y * W + x;
                    if (done.has(j)) continue;
                    // 不许往回走：K 后面的半平面；自己刚走过的那条（K 附近除外）
                    var rx = x - kp.x, ry = y - kp.y;
                    if (rx * dir.x + ry * dir.y < -cc * 0.3) continue;
                    var sj = stamp[j];
                    if (sj && br.rec.s.has(sj) && rx * rx + ry * ry > nearK * nearK) continue;
                    var len = k & 1 ? Math.SQRT2 : 1, nd = d0 + len * (EPS + Math.min(1.5, u(j, k)));
                    if (nd < dist[j]) {
                        if (dist[j] === Infinity) seen.push(j);
                        dist[j] = nd; elen[j] = E + len; prev[j] = i; hq.push(j, nd);
                    }
                }
            }
            if (!main) { // 墙到头了：把还像墙的那一小截接上，再把末尾不像墙的剪掉
                if (tailBest) {
                    var tp = backtrack(tailBest, -1), cut = badRun(tp);
                    tp = tp.slice(1, cut >= 0 ? cut + 1 : tp.length);
                    while (tp.length) {
                        var lp = xy(tp[tp.length - 1]), pp = xy(tp.length > 1 ? tp[tp.length - 2] : K);
                        if (u(tp[tp.length - 1], dirOf(lp.x - pp.x, lp.y - pp.y)) <= Math.max(0.3, tau * 2)) break;
                        tp.pop();
                    }
                    tp.forEach(function(q) { put(br, q, 0); });
                }
                var jr = jumpOver(br); // 柱子、门、通道：往前看墙还接不接着
                if (jr !== 'ok') return;
                br.dir = tailDir(br.path);
                continue;
            }
            main.path.slice(1).forEach(function(q) { put(br, q, 0); });
            if (main.join) { br.join = main.join; return; }
            br.dir = tailDir(br.path);
        }
    };
    // 找岔路：沿走出来的线每隔半格往 8 个方向探 1.3 格（跳过沿线方向），探到的那条射线像墙（墙朝射线方向）、
    // 而且是没描过的地方 → T 字口 / 十字口 / 拐角外侧还在延伸，从那里再长一根枝
    // 起点附近是被探的那面墙自己 / 交叉口（柱子），不算；量出墙厚时按墙厚算（墙段短、柱子多的地图），否则按格
    var R0 = thc ? Math.max(cc * 0.25, thc * 1.2, sr + 1) : cc * 0.5, R1 = thc ? R0 + cc * 0.5 : cc * 1.4;
    var probe = function(path, from) {
        for (var n = Math.max(0, from); n < path.length; n++) {
            var c = xy(path[n]);
            for (var k = 0; k < 8; k++) {
                var mx = AW_DX[k], my = AW_DY[k], ml = Math.hypot(mx, my);
                // 沿线方向也探（拐弯处原方向可能还有墙：T 字口走了拐弯那条）；沿着自己走过的那段会被已描的点挡掉
                var r0 = Math.round((R0 + R1) / 2 / ml), fx = c.x + mx * r0, fy = c.y + my * r0; // 先看射线中间一点像不像墙，不像就不用整条算
                if (fx < 0 || fy < 0 || fx >= W || fy >= H || u(fy * W + fx, k) > tau * 2) continue;
                var ray = [], vals = [], ok = true;
                for (var r = 1; r <= R1 / ml; r++) {
                    var x = c.x + mx * r, y = c.y + my * r;
                    if (x < 0 || y < 0 || x >= W || y >= H) { ok = false; break; }
                    var j = y * W + x;
                    ray.push(j);
                    if (r * ml < R0) continue;
                    if (stamp[j]) { // 碰到描过的墙：是交叉口本身那几个点（拐角切过去的那一截）就不算
                        var sp = xy(pts[stamp[j]]);
                        if (Math.hypot(sp.x - c.x, sp.y - c.y) > R0) { ok = false; break; }
                    }
                    vals.push(u(j, k));
                }
                if (!ok || vals.length < 3 || trimMean(vals) > tau) continue;
                var nb = { path: [path[n]].concat(ray), rec: null, join: 0, dir: { x: mx / ml, y: my / ml } };
                nb.tag = nb.path.map(function() { return 0; });
                nb.rec = mkRecent(nb.path.slice(1).map(function(q) { total++; return addPt(q); }));
                branches.push(nb);
                queue.push(nb);
            }
        }
    };
    var tailDir = function(path, back) {
        var e = xy(path[path.length - 1]), s = xy(path[Math.max(0, path.length - 1 - Math.round(back || cc * 0.6))]);
        var dx = e.x - s.x, dy = e.y - s.y, L = Math.hypot(dx, dy) || 1;
        return { x: dx / L, y: dy / L };
    };
    // 描的那段本身
    var L0 = Math.hypot(b.x - a.x, b.y - a.y), seed = [], seedIds = [];
    for (var t = 0; t <= L0; t += 1) {
        var i = pix({ x: a.x + (b.x - a.x) * t / L0, y: a.y + (b.y - a.y) * t / L0 });
        if (seed[seed.length - 1] !== i) seed.push(i);
    }
    if (seed[seed.length - 1] !== pix(b)) seed.push(pix(b));
    seed.forEach(function(q) { seedIds.push(addPt(q)); });
    var m0 = { x: (b.x - a.x) / L0, y: (b.y - a.y) / L0 };
    var fwd = { path: [seed[seed.length - 1]], tag: [0], rec: mkRecent(seedIds), dir: m0 };
    walk(fwd);
    var bwd = { path: [seed[0]], tag: [0], rec: mkRecent(seedIds.slice().reverse()), dir: { x: -m0.x, y: -m0.y } };
    walk(bwd);
    if (branch) {
        probe(bwd.path.slice().reverse().concat(seed.slice(1, -1)).concat(fwd.path), 0);
        while (queue.length && total < maxPts) { var nb = queue.shift(), n0 = nb.path.length - 1; walk(nb); probe(nb.path, n0); }
    }
    // 主线 = 反向（倒过来）+ 描的段 + 正向
    var toW = function(i) { var p = xy(i); return [(p.x + 0.5) * ds, (p.y + 0.5) * ds]; };
    var withJoin = function(br) {
        var l = br.path.map(toW);
        l.tag = br.tag.slice();
        if (br.join) { l.push(toW(pts[br.join])); l.tag.push(0); }
        return l;
    };
    // 按 tag 切开：墙段照常输出；门（tag 1）= 两头墙端之间一条门；通道（tag 2）留空
    var out = [], doors = [];
    var split = function(l, tg) {
        var cur = [];
        for (var k = 0; k < l.length; k++) {
            if (!tg[k]) { cur.push(l[k]); continue; }
            var m = k;
            while (m < l.length && tg[m] === tg[k]) m++;
            if (cur.length >= 2) out.push(cur);
            if (tg[k] === 1 && k > 0 && m < l.length) doors.push([l[k - 1], l[m]]);
            cur = [];
            k = m - 1;
        }
        if (cur.length >= 2) out.push(cur);
    };
    var lb = withJoin(bwd), lf = withJoin(fwd), mid = seed.slice(1, -1).map(toW);
    split(lb.slice().reverse().concat(mid).concat(lf), lb.tag.slice().reverse().concat(mid.map(function() { return 0; })).concat(lf.tag));
    branches.forEach(function(br) { var l = withJoin(br); if (l.length >= 2) split(l, l.tag); });
    out.doors = doors;
    out.md = md;
    return out;
}

// 二叉堆（Dijkstra 用）：i = 像素，d = 距离
function awHeap() {
    var h = { i: [], d: [] };
    h.clear = function() { h.i.length = 0; h.d.length = 0; };
    h.push = function(v, dv) {
        var I = h.i, D = h.d, n = I.length;
        I.push(v); D.push(dv);
        while (n) { var p = (n - 1) >> 1; if (D[p] <= dv) break; I[n] = I[p]; D[n] = D[p]; n = p; }
        I[n] = v; D[n] = dv;
    };
    h.pop = function() {
        var I = h.i, D = h.d, top = I[0], li = I.pop(), ld = D.pop(), n = I.length;
        if (n) {
            var k = 0;
            for (;;) {
                var l = 2 * k + 1; if (l >= n) break;
                if (l + 1 < n && D[l + 1] < D[l]) l++;
                if (D[l] >= ld) break;
                I[k] = I[l]; D[k] = D[l]; k = l;
            }
            I[k] = li; D[k] = ld;
        }
        return top;
    };
    return h;
}

// 点一下接过去（live-wire / 智能剪刀，Mortensen & Barrett 1995）：从 P 到 Q（工作图像素）沿「最像这种墙」的路走，不设门槛
function awTraceLink(wk, md, P, Q) {
    var co = md.co, ds = co.ds, W = co.W, H = co.H, cc = gridSize() * wk.sc / ds, u = md.u, EPS = 0.1;
    var px = function(p) { return { x: Math.max(0, Math.min(W - 1, Math.round(p.x / ds - 0.5))), y: Math.max(0, Math.min(H - 1, Math.round(p.y / ds - 0.5))) }; };
    var a = px(P), b = px(Q), m = Math.round(cc * 2);
    var x0 = Math.max(0, Math.min(a.x, b.x) - m), x1 = Math.min(W - 1, Math.max(a.x, b.x) + m);
    var y0 = Math.max(0, Math.min(a.y, b.y) - m), y1 = Math.min(H - 1, Math.max(a.y, b.y) + m);
    var BW = x1 - x0 + 1, BH = y1 - y0 + 1, dist = new Float32Array(BW * BH).fill(Infinity), prev = new Int32Array(BW * BH).fill(-1), hq = awHeap();
    var s = (a.y - y0) * BW + a.x - x0, t = (b.y - y0) * BW + b.x - x0;
    dist[s] = 0; hq.push(s, 0);
    while (hq.d.length) {
        var d0 = hq.d[0], i = hq.pop();
        if (d0 > dist[i]) continue;
        if (i === t) break;
        var x = i % BW, y = (i - x) / BW;
        for (var k = 0; k < 8; k++) {
            var nx = x + AW_DX[k], ny = y + AW_DY[k];
            if (nx < 0 || ny < 0 || nx >= BW || ny >= BH) continue;
            var j = ny * BW + nx, nd = d0 + (k & 1 ? Math.SQRT2 : 1) * (EPS + Math.min(1.5, u((ny + y0) * W + nx + x0, k)));
            if (nd < dist[j]) { dist[j] = nd; prev[j] = i; hq.push(j, nd); }
        }
    }
    if (!isFinite(dist[t])) return null;
    var out = [];
    for (i = t; i >= 0; i = prev[i]) { var xx = i % BW; out.push([(xx + x0 + 0.5) * ds, ((i - xx) / BW + y0 + 0.5) * ds]); }
    out.reverse();
    out[0] = [P.x, P.y];
    return out;
}

// ---------- 墙体模式 ----------
// 一维滑动平均（越界当 0）：horiz = 沿行方向
function awBox1D(src, W, H, k, horiz) {
    var out = new Float32Array(W * H), r = k >> 1, x, y, s, i;
    if (k <= 1) { out.set(src); return out; }
    if (horiz) {
        for (y = 0; y < H; y++) {
            var row = y * W;
            s = 0;
            for (x = 0; x < Math.min(r, W); x++) s += src[row + x];
            for (x = 0; x < W; x++) {
                if (x + r < W) s += src[row + x + r];
                if (x - r - 1 >= 0) s -= src[row + x - r - 1];
                out[row + x] = s / k;
            }
        }
    } else {
        for (x = 0; x < W; x++) {
            s = 0;
            for (y = 0; y < Math.min(r, H); y++) s += src[y * W + x];
            for (y = 0; y < H; y++) {
                if (y + r < H) s += src[(y + r) * W + x];
                if (y - r - 1 >= 0) s -= src[(y - r - 1) * W + x];
                out[y * W + x] = s / k;
            }
        }
    }
    return out;
}

// 墙带匹配滤波：axis 0 = 横墙（看上下方向的亮度变化），1 = 竖墙。返回每个像素的最佳响应和对应的半墙厚
function awBandResp(L, W, H, axis, hmin, hmax, along) {
    var n = W * H, gd = new Float32Array(n), ag = new Float32Array(n), i, x, y;
    var st = axis === 0 ? W : 1;
    for (y = 0; y < H; y++) for (x = 0; x < W; x++) {
        i = y * W + x;
        var c = axis === 0 ? y : x, lim = axis === 0 ? H : W;
        if (c > 0 && c < lim - 1) { gd[i] = (L[i + st] - L[i - st]) / 2; ag[i] = Math.abs(gd[i]); }
    }
    var best = new Float32Array(n), bh = new Uint8Array(n), r = new Float32Array(n);
    for (var h = hmin; h <= hmax; h++) {
        var inner = awBox1D(ag, W, H, Math.max(1, 2 * h - 3) | 1, axis === 1);
        for (y = 0; y < H; y++) for (x = 0; x < W; x++) {
            i = y * W + x;
            var c2 = axis === 0 ? y : x, lim2 = axis === 0 ? H : W, v = 0;
            if (c2 - h >= 0 && c2 + h < lim2) {
                var a = gd[i - h * st], b = gd[i + h * st];
                if (a * b < 0) v = Math.max(0, Math.min(Math.abs(a), Math.abs(b)) - inner[i] * 0.5); // 两侧边缘方向相反，中间平整
            }
            r[i] = v;
        }
        var sm = awBox1D(r, W, H, along, axis === 0); // 沿墙方向平滑：短纹理被压下去
        for (i = 0; i < n; i++) if (sm[i] > best[i]) { best[i] = sm[i]; bh[i] = h; }
    }
    return { R: best, Hh: bh };
}

function awBand(wk) {
    var W = wk.W, H = wk.H, n = W * H, cell = gridSize() * wk.sc, i, x, y;
    if (!wk.band) {
        var L0 = new Float32Array(n);
        for (i = 0; i < n; i++) L0[i] = wk.lum[i];
        var L = awBox1D(awBox1D(L0, W, H, 3, true), W, H, 3, false);
        var hmin = Math.max(2, Math.floor(cell * 0.08)), hmax = Math.max(hmin + 1, Math.min(40, Math.floor(cell * 0.45)));
        var along = Math.max(5, Math.floor(cell * 0.6)) | 1;
        wk.band = [awBandResp(L, W, H, 0, hmin, hmax, along), awBandResp(L, W, H, 1, hmin, hmax, along)];
    }
    var thr = Math.max(1, 22 - autoWall.sens);
    // 横跨墙的方向取极大值 = 墙的中线
    var masks = wk.band.map(function(b, axis) {
        var st = axis === 0 ? W : 1, m = new Uint8Array(n);
        for (y = 1; y < H - 1; y++) for (x = 1; x < W - 1; x++) {
            i = y * W + x;
            var v = b.R[i];
            if (v > thr && v >= b.R[i - st] && v > b.R[i + st]) m[i] = 1;
        }
        return m;
    });
    // 全图主导墙厚：同一张地图的墙一般一样厚，厚度差太多的（地板缝、家具）去掉
    var hist = [];
    wk.band.forEach(function(b, axis) { for (i = 0; i < n; i++) if (masks[axis][i]) hist[b.Hh[i]] = (hist[b.Hh[i]] || 0) + b.R[i]; });
    var hd = 0, hb = -1;
    hist.forEach(function(v, h) { if (v > hb) { hb = v; hd = h; } });
    var hdTol = Math.max(2, hd * 0.4);
    wk.band.forEach(function(b, axis) { for (i = 0; i < n; i++) if (masks[axis][i] && Math.abs(b.Hh[i] - hd) > hdTol) masks[axis][i] = 0; });
    var segs = awBandSegs(masks[0], W, H, 0, cell).concat(awBandSegs(masks[1], W, H, 1, cell));
    segs = awBandPrune(awBandJoin(segs, cell), cell);
    return segs.map(function(s) {
        return s.o === 'h' ? [[s.a, s.p], [s.b, s.p]] : [[s.p, s.a], [s.p, s.b]];
    });
}

// 中线像素 → 横平竖直的线段 {o: 'h'|'v', p: 横墙的 y / 竖墙的 x, a, b: 沿墙方向的起止}
function awBandSegs(m, W, H, axis, cell) {
    var gap = Math.max(1, Math.round(cell * 0.15)), n = W * H;
    var lab = new Int32Array(n), id = 0, stack = [], out = [];
    for (var i0 = 0; i0 < n; i0++) {
        if (!m[i0] || lab[i0]) continue;
        id++;
        lab[i0] = id; stack.length = 0; stack.push(i0);
        var ps = [], mn = 1e9, mx = -1e9, cmn = 1e9, cmx = -1e9;
        while (stack.length) {
            var p = stack.pop(), x = p % W, y = (p - x) / W;
            var al = axis === 0 ? x : y, cr = axis === 0 ? y : x;
            ps.push(cr);
            if (al < mn) mn = al; if (al > mx) mx = al; if (cr < cmn) cmn = cr; if (cr > cmx) cmx = cr;
            // 沿墙方向跨过 gap 个像素的小缺口，横跨方向只允许 1 像素抖动
            for (var da = -gap; da <= gap; da++) for (var dc = -1; dc <= 1; dc++) {
                var nx = axis === 0 ? x + da : x + dc, ny = axis === 0 ? y + dc : y + da;
                if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
                var q = ny * W + nx;
                if (m[q] && !lab[q]) { lab[q] = id; stack.push(q); }
            }
        }
        var len = mx - mn;
        if (len < cell * 0.7 || cmx - cmn > Math.max(3, len * 0.25)) continue;
        ps.sort(function(a, b) { return a - b; });
        out.push({ o: axis === 0 ? 'h' : 'v', p: ps[ps.length >> 1], a: mn, b: mx });
    }
    return out;
}

// 共线且离得近的接成一段；端点接到附近垂直的墙上（补拐角、丁字口）
function awBandJoin(S, cell) {
    var tol = cell * 0.15, gap = cell * 0.6, i, j, changed = true;
    while (changed) {
        changed = false;
        for (i = 0; i < S.length && !changed; i++) for (j = i + 1; j < S.length; j++) {
            var a = S[i], b = S[j];
            if (a.o !== b.o || Math.abs(a.p - b.p) > tol || b.a - a.b > gap || a.a - b.b > gap) continue;
            var la = a.b - a.a || 1, lb = b.b - b.a || 1;
            S[i] = { o: a.o, p: (a.p * la + b.p * lb) / (la + lb), a: Math.min(a.a, b.a), b: Math.max(a.b, b.b) };
            S.splice(j, 1);
            changed = true;
            break;
        }
    }
    S.forEach(function(s) {
        ['a', 'b'].forEach(function(e) {
            var best = null;
            S.forEach(function(t) {
                if (t.o === s.o || s.p < t.a - gap || s.p > t.b + gap) return;
                var d = t.p - s[e];
                if (Math.abs(d) <= gap && (best === null || Math.abs(d) < Math.abs(best - s[e]))) best = t.p;
            });
            if (best !== null) s[e] = best;
        });
        if (s.a > s.b) { var tmp = s.a; s.a = s.b; s.b = tmp; }
    });
    return S;
}

// 去掉孤立的短段：至少 1.5 格长，或者端点连着保留下来的墙
function awBandPrune(S, cell) {
    var touch = cell * 0.2;
    var ends = function(s) { return s.o === 'h' ? [[s.a, s.p], [s.b, s.p]] : [[s.p, s.a], [s.p, s.b]]; };
    var near = function(pt, t) {
        var al = t.o === 'h' ? pt[0] : pt[1], cr = t.o === 'h' ? pt[1] : pt[0];
        return al >= t.a - touch && al <= t.b + touch && Math.abs(cr - t.p) <= touch;
    };
    var keep = S.map(function(s) { return s.b - s.a >= cell * 1.5; }), changed = true;
    while (changed) {
        changed = false;
        S.forEach(function(s, i) {
            if (keep[i]) return;
            var hit = S.some(function(t, j) { return j !== i && keep[j] && ends(s).some(function(pt) { return near(pt, t); }); });
            if (hit) { keep[i] = true; changed = true; }
        });
    }
    return S.filter(function(s, i) { return keep[i]; });
}

// ---------- 线条模式 ----------
function awLines(wk) {
    var W = wk.W, H = wk.H, n = W * H, thr = autoWall.thr >= 0 ? autoWall.thr : wk.otsu;
    var m = new Uint8Array(n);
    // Otsu 把阈值本身计入深色组，纯黑线条的自动阈值可能正好是 0。
    for (var i = 0; i < n; i++) m[i] = wk.lum[i] <= thr ? 1 : 0;
    var r = autoWall.thick;
    if (r > 0) m = awDilate(awErode(m, W, H, r), W, H, r); // 开运算：去掉比 2r+1 像素还细的线（网格线、纹理）
    m = awErode(awDilate(m, W, H, 1), W, H, 1);             // 闭运算：补上 1~2 像素的小缺口
    var g = gridSize() * wk.sc;
    awRemoveSmall(m, W, H, 1, Math.max(12, g * 0.6 * (2 * r + 1)));
    // 大片的深色（写实地图房间外的黑色虚空、实心墙体）按「块」处理：只取边缘；细的深色线才细化成中心线
    var R = Math.max(3, Math.round(g * 0.3));
    var solid = awDilate(awErode(m, W, H, R), W, H, R);
    awRemoveSmall(solid, W, H, 1, g * g * 0.5);
    var near = awDilate(solid, W, H, 2), thin = new Uint8Array(n), hasSolid = false;
    for (i = 0; i < n; i++) {
        if (solid[i]) hasSolid = true;
        thin[i] = m[i] && !near[i] ? 1 : 0;
    }
    awRemoveSmall(thin, W, H, 1, Math.max(12, g * 0.6 * (2 * r + 1)));
    awThin(thin, W, H);
    var out = awTrace(thin, W, H, g * 0.4);
    return hasSolid ? awContours(solid, W, H).concat(out) : out;
}

// Otsu：自动挑一个把「深色线」和「背景」分开的亮度阈值
function awOtsu(lum) {
    var hist = new Array(256).fill(0), n = lum.length, sum = 0;
    for (var i = 0; i < n; i++) hist[lum[i]]++;
    for (var t = 0; t < 256; t++) sum += t * hist[t];
    var sumB = 0, wB = 0, best = 0, thr = 100;
    for (t = 0; t < 256; t++) {
        wB += hist[t];
        if (!wB) continue;
        var wF = n - wB;
        if (!wF) break;
        sumB += t * hist[t];
        var mB = sumB / wB, mF = (sum - sumB) / wF, v = wB * wF * (mB - mF) * (mB - mF);
        if (v > best) { best = v; thr = t; }
    }
    return thr;
}

function awIntegral(m, W, H) {
    var S = new Int32Array((W + 1) * (H + 1));
    for (var y = 0; y < H; y++) {
        var row = 0;
        for (var x = 0; x < W; x++) {
            row += m[y * W + x];
            S[(y + 1) * (W + 1) + x + 1] = S[y * (W + 1) + x + 1] + row;
        }
    }
    return S;
}

function awWindow(S, W, H, x, y, r) {
    var xa = Math.max(0, x - r), ya = Math.max(0, y - r), xb = Math.min(W, x + r + 1), yb = Math.min(H, y + r + 1);
    var sum = S[yb * (W + 1) + xb] - S[ya * (W + 1) + xb] - S[yb * (W + 1) + xa] + S[ya * (W + 1) + xa];
    return [sum, (xb - xa) * (yb - ya)];
}

function awErode(m, W, H, r) {
    var S = awIntegral(m, W, H), out = new Uint8Array(W * H);
    for (var y = 0; y < H; y++) for (var x = 0; x < W; x++) {
        if (!m[y * W + x]) continue;
        var s = awWindow(S, W, H, x, y, r);
        out[y * W + x] = s[0] === s[1] ? 1 : 0;
    }
    return out;
}

function awDilate(m, W, H, r) {
    var S = awIntegral(m, W, H), out = new Uint8Array(W * H);
    for (var y = 0; y < H; y++) for (var x = 0; x < W; x++) out[y * W + x] = awWindow(S, W, H, x, y, r)[0] > 0 ? 1 : 0;
    return out;
}

// 去掉面积小于 minArea 的连通块（值为 v 的像素，8 连通）；keepBorder = 碰到边框的块保留
function awRemoveSmall(m, W, H, v, minArea, keepBorder, setTo) {
    var seen = new Uint8Array(W * H), stack = [], comp = [];
    for (var i = 0; i < W * H; i++) {
        if (seen[i] || m[i] !== v) continue;
        stack.length = 0; comp.length = 0;
        stack.push(i); seen[i] = 1;
        var border = false;
        while (stack.length) {
            var p = stack.pop(), x = p % W, y = (p - x) / W;
            comp.push(p);
            if (x === 0 || y === 0 || x === W - 1 || y === H - 1) border = true;
            for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) {
                var nx = x + dx, ny = y + dy;
                if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
                var q = ny * W + nx;
                if (!seen[q] && m[q] === v) { seen[q] = 1; stack.push(q); }
            }
        }
        if (comp.length < minArea && !(keepBorder && border)) comp.forEach(function(q) { m[q] = setTo == null ? 0 : setTo; });
    }
}

// Zhang-Suen 细化，再去掉阶梯拐角上的多余像素（让每段线上的点都只有两个邻居）
function awThin(m, W, H) {
    var changed = true, del = [];
    var at = function(x, y) { return x < 0 || y < 0 || x >= W || y >= H ? 0 : m[y * W + x]; };
    for (var iter = 0; changed && iter < 200; iter++) {
        changed = false;
        for (var pass = 0; pass < 2; pass++) {
            del.length = 0;
            for (var y = 0; y < H; y++) for (var x = 0; x < W; x++) {
                if (!m[y * W + x]) continue;
                var p2 = at(x, y - 1), p3 = at(x + 1, y - 1), p4 = at(x + 1, y), p5 = at(x + 1, y + 1),
                    p6 = at(x, y + 1), p7 = at(x - 1, y + 1), p8 = at(x - 1, y), p9 = at(x - 1, y - 1);
                var B = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9;
                if (B < 2 || B > 6) continue;
                var seq = [p2, p3, p4, p5, p6, p7, p8, p9, p2], A = 0;
                for (var k = 0; k < 8; k++) if (!seq[k] && seq[k + 1]) A++;
                if (A !== 1) continue;
                if (pass === 0 ? (p2 * p4 * p6 || p4 * p6 * p8) : (p2 * p4 * p8 || p2 * p6 * p8)) continue;
                del.push(y * W + x);
            }
            if (del.length) { changed = true; del.forEach(function(i) { m[i] = 0; }); }
        }
    }
    // 简单点：环上的邻居只构成一个 8 连通块、且不是端点 → 删掉不影响连通（阶梯拐角上的多余像素）
    var ring = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]]; // N NE E SE S SW W NW
    for (var y2 = 0; y2 < H; y2++) for (var x2 = 0; x2 < W; x2++) {
        if (!m[y2 * W + x2]) continue;
        var v = ring.map(function(d) { return at(x2 + d[0], y2 + d[1]); });
        var cnt = v.reduce(function(s, a) { return s + a; }, 0);
        if (cnt < 2) continue;
        var par = [0, 1, 2, 3, 4, 5, 6, 7];
        var find = function(a) { while (par[a] !== a) a = par[a] = par[par[a]]; return a; };
        var join = function(a, b) { par[find(a)] = find(b); };
        for (var k2 = 0; k2 < 8; k2++) {
            if (v[k2] && v[(k2 + 1) % 8]) join(k2, (k2 + 1) % 8);          // 环上相邻的两个点总是 8 相邻
            if (k2 % 2 === 0 && v[k2] && v[(k2 + 2) % 8]) join(k2, (k2 + 2) % 8); // 两个 4 邻居（如 上、右）斜着相邻
        }
        var roots = {};
        for (k2 = 0; k2 < 8; k2++) if (v[k2]) roots[find(k2)] = 1;
        if (Object.keys(roots).length === 1) m[y2 * W + x2] = 0;
    }
}

// 骨架 → 折线：度数 ≠ 2 的点是节点（端点 / 岔口），节点之间走一遍；剩下的是闭环
function awTrace(m, W, H, minLen) {
    var N = [[1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [-1, 1], [-1, -1], [1, -1]]; // 4 邻居优先
    var nb = function(i) {
        var x = i % W, y = (i - x) / W, out = [];
        N.forEach(function(d) {
            var nx = x + d[0], ny = y + d[1];
            if (nx >= 0 && ny >= 0 && nx < W && ny < H && m[ny * W + nx]) out.push(ny * W + nx);
        });
        return out;
    };
    var deg = new Uint8Array(W * H);
    for (var i = 0; i < W * H; i++) if (m[i]) deg[i] = nb(i).length;
    var isNode = function(i) { return deg[i] !== 2; };
    var used = new Uint8Array(W * H), edgeSeen = {}, paths = [];
    var xy = function(i) { var x = i % W; return [x, (i - x) / W]; };
    var walk = function(a, b) {
        var path = [a, b], prev = a, cur = b;
        while (!isNode(cur)) {
            used[cur] = 1;
            var next = nb(cur).filter(function(q) { return q !== prev && (!used[q] || isNode(q)); })[0];
            if (next == null) break;
            prev = cur; cur = next; path.push(cur);
            if (cur === a) break;
        }
        return path;
    };
    for (i = 0; i < W * H; i++) {
        if (!m[i] || !isNode(i) || deg[i] === 0) continue;
        nb(i).forEach(function(q) {
            if (isNode(q)) {
                var key = Math.min(i, q) + ':' + Math.max(i, q);
                if (edgeSeen[key]) return;
                edgeSeen[key] = 1;
                paths.push({ px: [i, q], a: i, b: q });
                return;
            }
            if (used[q]) return;
            var p = walk(i, q);
            paths.push({ px: p, a: i, b: p[p.length - 1] });
        });
    }
    for (i = 0; i < W * H; i++) { // 没有节点的闭环
        if (!m[i] || used[i] || isNode(i)) continue;
        var nn = nb(i);
        var p2 = walk(i, nn[0]);
        p2.push(i);
        used[i] = 1;
        paths.push({ px: p2, a: -1, b: -1 });
    }
    // 去掉短的毛刺（一头是端点的短分支）和孤立的短线
    return paths.filter(function(p) {
        if (p.px.length * 1.2 >= minLen) return true;
        var endA = p.a >= 0 && deg[p.a] <= 1, endB = p.b >= 0 && deg[p.b] <= 1;
        return !(endA || endB);
    }).map(function(p) { return p.px.map(xy); });
}

// ---------- 地板模式 ----------
// 点一块地面（或墙外的虚空、岩浆），把和它连成一片的区域找出来，沿边缘围墙。可走的像素要同时满足：
//   不在强边缘上（先按 0.08 格模糊抹掉砖缝、木纹，再取梯度最大的那部分当屏障——洞穴的岩石边、墙的轮廓线），
//   颜色和点到的地方接近（按点击处周围半格的中位数 / 离散程度算，光照渐变也容得下）。
// 防漏：可走区域先腐蚀约 0.25 格再从点击处连通，窄于半格的缝（墙上的小缺口、边缘断开处）过不去，连通后再膨胀回来。
// 「容差」越大：边缘屏障越少、颜色范围越宽（填得更满，也更容易漏）
function awFloor(wk) {
    var W = wk.W, H = wk.H, n = W * H, i, x, y;
    if (!autoWall.seeds.length) return [];
    var cell = gridSize() * wk.sc, br = Math.max(1, Math.round(cell * 0.08));
    if (!wk.blur || wk.blurR !== br) { wk.blur = awBlurRGB(wk.rgb, W, H, br); wk.blurR = br; wk.grad = null; }
    var bl = wk.blur;
    if (!wk.grad) { // 模糊后的颜色梯度
        var gr = new Float32Array(n);
        for (y = 1; y < H - 1; y++) for (x = 1; x < W - 1; x++) {
            i = y * W + x;
            var s2 = 0;
            for (var c = 0; c < 3; c++) {
                var gx = (bl[(i + 1) * 3 + c] - bl[(i - 1) * 3 + c]) / 2, gy = (bl[(i + W) * 3 + c] - bl[(i - W) * 3 + c]) / 2;
                s2 += gx * gx + gy * gy;
            }
            gr[i] = Math.sqrt(s2);
        }
        var smp = [];
        for (i = 0; i < n; i += 7) smp.push(gr[i]);
        smp.sort(function(a, b) { return a - b; });
        wk.grad = gr; wk.gradSorted = smp;
    }
    var tol = autoWall.tol, pct = Math.min(0.97, 0.8 + tol / 600), capk = Math.max(1, tol / 10) * Math.sqrt(3);
    var T = wk.gradSorted[Math.floor(wk.gradSorted.length * pct)];
    var r = Math.max(1, Math.round(cell * 0.25)), fill = new Uint8Array(n), lost = 0;
    autoWall.seeds.forEach(function(sd) {
        // 点击处周围半格的颜色：中位数 + 绝对偏差（不怕旁边有家具、灯光）
        var rr = Math.max(2, Math.round(cell * 0.5)), cols = [[], [], []];
        for (var yy = Math.max(0, sd.py - rr); yy < Math.min(H, sd.py + rr); yy++) for (var xx = Math.max(0, sd.px - rr); xx < Math.min(W, sd.px + rr); xx++) {
            var k = (yy * W + xx) * 3;
            cols[0].push(bl[k]); cols[1].push(bl[k + 1]); cols[2].push(bl[k + 2]);
        }
        var med = function(a) { a = a.slice().sort(function(p, q) { return p - q; }); return a[a.length >> 1]; };
        var mu = cols.map(med), sdv = cols.map(function(a, ci) { return med(a.map(function(v) { return Math.abs(v - mu[ci]); })) * 1.4826 + 4; });
        var free = new Uint8Array(n);
        for (i = 0; i < n; i++) {
            if (wk.grad[i] > T) continue;
            var d0 = (bl[i * 3] - mu[0]) / sdv[0], d1 = (bl[i * 3 + 1] - mu[1]) / sdv[1], d2 = (bl[i * 3 + 2] - mu[2]) / sdv[2];
            if (d0 * d0 + d1 * d1 + d2 * d2 < capk * capk) free[i] = 1;
        }
        var ero = awErode(free, W, H, r);
        // 点击处附近（2r 以内）最近的一个腐蚀后仍可走的像素作为起点
        var start = -1, bd = 1e9;
        for (var y2 = Math.max(0, sd.py - 2 * r); y2 <= Math.min(H - 1, sd.py + 2 * r); y2++) for (var x2 = Math.max(0, sd.px - 2 * r); x2 <= Math.min(W - 1, sd.px + 2 * r); x2++) {
            var d = (x2 - sd.px) * (x2 - sd.px) + (y2 - sd.py) * (y2 - sd.py);
            if (ero[y2 * W + x2] && d < bd) { bd = d; start = y2 * W + x2; }
        }
        if (start < 0) { lost++; return; }
        var reg = new Uint8Array(n), stack = [start];
        reg[start] = 1;
        while (stack.length) {
            var p = stack.pop(), px = p % W, py = (p - px) / W;
            if (px > 0 && ero[p - 1] && !reg[p - 1]) { reg[p - 1] = 1; stack.push(p - 1); }
            if (px < W - 1 && ero[p + 1] && !reg[p + 1]) { reg[p + 1] = 1; stack.push(p + 1); }
            if (py > 0 && ero[p - W] && !reg[p - W]) { reg[p - W] = 1; stack.push(p - W); }
            if (py < H - 1 && ero[p + W] && !reg[p + W]) { reg[p + W] = 1; stack.push(p + W); }
        }
        var grow = awDilate(reg, W, H, r), edge = awDilate(reg, W, H, 1);
        for (i = 0; i < n; i++) if (grow[i] && (free[i] || edge[i])) fill[i] = 1;
    });
    if (lost) notice('有 ' + lost + ' 个点附近太杂（纹理、家具），找不到成片的地面——换个空一点的地方点，或调大容差', true);
    // 只要大致轮廓（和手画一样沿边缘拉直线）：闭运算抹平小凹口、连上纹理处没填满的地方，开运算去掉细毛刺，2×2 格以内的障碍直接填掉
    var cr = Math.max(1, Math.round(cell * 0.4)), orr = Math.max(1, Math.round(cell * 0.2));
    fill = awErode(awDilate(fill, W, H, cr), W, H, cr);
    fill = awDilate(awErode(fill, W, H, orr), W, H, orr);
    awRemoveSmall(fill, W, H, 0, cell * cell * 4, true, 1);   // 区域里的小洞（家具、骨堆、花纹）填掉；大的石柱 / 岛保留
    awRemoveSmall(fill, W, H, 1, cell * cell * 0.25);         // 小碎块
    autoWall.fill = fill;
    return awContours(fill, W, H);
}

function awBlurRGB(rgb, W, H, r) {
    var out = new Float32Array(W * H * 3);
    for (var c = 0; c < 3; c++) {
        var ch = new Uint8Array(W * H);
        for (var i = 0; i < W * H; i++) ch[i] = rgb[i * 4 + c];
        var S = new Int32Array((W + 1) * (H + 1));
        for (var y = 0; y < H; y++) {
            var row = 0;
            for (var x = 0; x < W; x++) { row += ch[y * W + x]; S[(y + 1) * (W + 1) + x + 1] = S[y * (W + 1) + x + 1] + row; }
        }
        for (y = 0; y < H; y++) for (x = 0; x < W; x++) {
            var s = awWindow(S, W, H, x, y, r);
            out[(y * W + x) * 3 + c] = s[0] / s[1];
        }
    }
    return out;
}

// marching squares：填充区域的边界（像素中心坐标，半像素处）；贴着框边的那几段不算墙
function awContours(m, W, H) {
    var at = function(x, y) { return x < 0 || y < 0 || x >= W || y >= H ? 0 : m[y * W + x]; };
    var segs = [];
    var edgePt = function(x, y, e) { // 单元格 (x,y)-(x+1,y+1) 的边中点：0 上 1 右 2 下 3 左
        return e === 0 ? [x + 0.5, y] : e === 1 ? [x + 1, y + 0.5] : e === 2 ? [x + 0.5, y + 1] : [x, y + 0.5];
    };
    var TABLE = { 1: [[3, 2]], 2: [[2, 1]], 3: [[3, 1]], 4: [[0, 1]], 5: [[3, 0], [2, 1]], 6: [[0, 2]], 7: [[3, 0]],
        8: [[0, 3]], 9: [[0, 2]], 10: [[0, 1], [3, 2]], 11: [[0, 1]], 12: [[3, 1]], 13: [[2, 1]], 14: [[3, 2]] };
    for (var y = -1; y < H; y++) for (var x = -1; x < W; x++) {
        var code = (at(x, y) ? 8 : 0) | (at(x + 1, y) ? 4 : 0) | (at(x + 1, y + 1) ? 2 : 0) | (at(x, y + 1) ? 1 : 0);
        var t = TABLE[code];
        if (!t) continue;
        t.forEach(function(e) {
            var a = edgePt(x, y, e[0]), b = edgePt(x, y, e[1]);
            var onEdge = function(p) { return p[0] < 1.5 || p[1] < 1.5 || p[0] > W - 2.5 || p[1] > H - 2.5; };
            if (onEdge(a) && onEdge(b)) return;
            segs.push([a, b]);
        });
    }
    // 把线段串成折线
    var key = function(p) { return p[0] * 2 + ',' + p[1] * 2; };
    var adj = {};
    segs.forEach(function(s, i) {
        [0, 1].forEach(function(k) { var kk = key(s[k]); (adj[kk] = adj[kk] || []).push(i); });
    });
    var used = new Uint8Array(segs.length), out = [];
    var chain = function(start) {
        var s = segs[start];
        used[start] = 1;
        var pts = [s[0], s[1]];
        [1, 0].forEach(function(dir) { // 先往后接，再往前接
            for (;;) {
                var end = dir ? pts[pts.length - 1] : pts[0];
                var next = (adj[key(end)] || []).filter(function(i) { return !used[i]; })[0];
                if (next == null) break;
                used[next] = 1;
                var sg = segs[next], other = key(sg[0]) === key(end) ? sg[1] : sg[0];
                if (dir) pts.push(other); else pts.unshift(other);
            }
        });
        return pts;
    };
    // 先从端点（只连一条线段的点）开始，剩下的是闭合轮廓
    segs.forEach(function(s, i) {
        if (used[i]) return;
        if ((adj[key(s[0])] || []).length === 1 || (adj[key(s[1])] || []).length === 1) out.push(chain(i));
    });
    segs.forEach(function(s, i) { if (!used[i]) out.push(chain(i)); });
    return out;
}

// ---------- 折线工具 ----------
function awLen(pts) {
    var l = 0;
    for (var i = 1; i < pts.length; i++) l += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    return l;
}

function awSimplify(pts, eps) {
    if (pts.length < 3) return pts.slice();
    var closed = pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1];
    if (closed) { // 闭合的：从离起点最远的点切成两半分别精简
        var far = 0, fd = -1;
        pts.forEach(function(p, i) { var d = Math.hypot(p[0] - pts[0][0], p[1] - pts[0][1]); if (d > fd) { fd = d; far = i; } });
        var a = awRDP(pts.slice(0, far + 1), eps), b = awRDP(pts.slice(far), eps);
        return a.concat(b.slice(1));
    }
    return awRDP(pts, eps);
}

function awRDP(pts, eps) {
    if (pts.length < 3) return pts.slice();
    var keep = new Uint8Array(pts.length), stack = [[0, pts.length - 1]];
    keep[0] = keep[pts.length - 1] = 1;
    while (stack.length) {
        var r = stack.pop(), a = pts[r[0]], b = pts[r[1]], dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1e-9;
        var best = -1, bi = -1;
        for (var i = r[0] + 1; i < r[1]; i++) {
            var d = Math.abs(dy * (pts[i][0] - a[0]) - dx * (pts[i][1] - a[1])) / L;
            if (d > best) { best = d; bi = i; }
        }
        if (best > eps) { keep[bi] = 1; stack.push([r[0], bi], [bi, r[1]]); }
    }
    return pts.filter(function(p, i) { return keep[i]; });
}

// ---------- 绘制预览 ----------
function drawAutoWall() {
    if (!me.gm) return;
    if (autoWall.mode === 'trace' && autoWallActive()) { // 描过的段（红色）+ 正在描的那一段
        ctx.save();
        ctx.strokeStyle = '#ff5252';
        ctx.lineWidth = 4 / view.s;
        ctx.lineCap = 'round';
        var segs = autoWall.tseeds.filter(function(sd) { return !sd.link; }).map(function(sd) { return [sd.a, sd.b]; });
        if (gesture && gesture.auto && gesture.line) segs.push([gesture.a, gesture.b]);
        segs.forEach(function(sg) { ctx.beginPath(); ctx.moveTo(sg[0].x, sg[0].y); ctx.lineTo(sg[1].x, sg[1].y); ctx.stroke(); });
        ctx.fillStyle = '#ff5252';
        autoWall.tseeds.forEach(function(sd) { if (sd.link) { ctx.beginPath(); ctx.arc(sd.b.x, sd.b.y, 6 / view.s, 0, Math.PI * 2); ctx.fill(); } }); // 单击接线的点
        ctx.restore();
    }
    if (!autoWall.box && !autoWall.lines.length && !(autoWall.doors || []).length) return;
    var b = autoWall.box;
    ctx.save();
    if (b) {
        ctx.strokeStyle = 'rgba(0,229,255,0.6)';
        ctx.lineWidth = 1 / view.s;
        ctx.setLineDash([6 / view.s, 4 / view.s]);
        ctx.strokeRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
    }
    var wk = autoWall.work;
    if (autoWall.mode === 'floor' && autoWall.fill && wk && b) { // 填充区域淡淡地铺一层
        if (!wk.fillCanvas || wk.fillSrc !== autoWall.fill) {
            var c = wk.fillCanvas || document.createElement('canvas');
            c.width = wk.W; c.height = wk.H;
            var cx = c.getContext('2d'), id = cx.createImageData(wk.W, wk.H);
            for (var i = 0; i < autoWall.fill.length; i++) if (autoWall.fill[i]) { id.data[i * 4 + 1] = 229; id.data[i * 4 + 2] = 255; id.data[i * 4 + 3] = 60; }
            cx.putImageData(id, 0, 0);
            wk.fillCanvas = c; wk.fillSrc = autoWall.fill;
        }
        ctx.drawImage(wk.fillCanvas, b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
    }
    ctx.setLineDash([8 / view.s, 5 / view.s]);
    ctx.strokeStyle = '#00e5ff';
    ctx.lineWidth = 3 / view.s;
    ctx.lineJoin = 'round';
    autoWall.lines.forEach(function(pts) {
        ctx.beginPath();
        pts.forEach(function(p, i) { if (i) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); });
        ctx.stroke();
    });
    ctx.strokeStyle = '#ff9800'; // 认出来的门
    ctx.lineWidth = 5 / view.s;
    (autoWall.doors || []).forEach(function(pts) {
        ctx.beginPath();
        pts.forEach(function(p, i) { if (i) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); });
        ctx.stroke();
    });
    ctx.setLineDash([]);
    ctx.fillStyle = '#00e5ff';
    autoWall.seeds.forEach(function(s) { ctx.beginPath(); ctx.arc(s.x, s.y, 5 / view.s, 0, Math.PI * 2); ctx.fill(); });
    ctx.restore();
}

function initAutoWall() {
    var p = $('autoWallPanel');
    if (!p) return;
    p.addEventListener('click', function(e) {
        var b = e.target.closest('button');
        if (!b) return;
        e.stopPropagation();
        if (b.dataset.aw) {
            if (autoWall.mode !== b.dataset.aw) {
                if (autoWall.mode === 'trace' || b.dataset.aw === 'trace') autoWallClear();
                autoWall.mode = b.dataset.aw;
                autoWall.seeds = []; autoWall.fill = null; autoWall.lines = []; autoWall.doors = [];
                if (autoWall.mode === 'trace') autoWall.box = null;
                if (autoWall.mode !== 'floor' && (autoWall.work || autoWall.mode === 'trace')) awRun();
            }
        } else if (b.id === 'awGo') autoWallCommit();
        else if (b.id === 'awUndoSeed') { autoWall.seeds.pop(); awRun(); }
        else if (b.id === 'awAuto') { autoWall.thr = -1; awRun(); }
        autoWallSync();
        requestRender();
    });
    p.addEventListener('input', function(e) {
        var t = e.target;
        if (t.id === 'awThr') autoWall.thr = parseInt(t.value, 10);
        else if (t.id === 'awThick') autoWall.thick = parseInt(t.value, 10);
        else if (t.id === 'awSimp') autoWall.simp = parseInt(t.value, 10);
        else if (t.id === 'awTol') autoWall.tol = parseInt(t.value, 10);
        else if (t.id === 'awSens') autoWall.sens = parseInt(t.value, 10);
        else if (t.id === 'awTrTol') autoWall.trTol = parseInt(t.value, 10);
        else if (t.id === 'awTrBranch') autoWall.trBranch = t.checked;
        else return;
        autoWallSync();
        awSchedule();
    });
    // 右键轻点 = 取消当前的识别（拖框 / 预览 / 地板点）；右键拖动仍然是平移
    var board = $('board'), rdown = null;
    if (board) {
        board.addEventListener('pointerdown', function(e) {
            rdown = e.button === 2 && autoWallActive() ? { x: e.clientX, y: e.clientY } : null;
        }, true);
        board.addEventListener('pointerup', function(e) {
            var d = rdown;
            rdown = null;
            if (!d || e.button !== 2 || !autoWallActive() || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5) return;
            if (gesture && gesture.auto) gesture = null;
            if (autoWall.mode === 'trace' && autoWall.tseeds.length) { autoWall.tseeds.pop(); awRun(); autoWallSync(); requestRender(); notice('已撤销上一步'); }
            else if (autoWall.mode === 'floor' && autoWall.seeds.length) { autoWall.seeds.pop(); awRun(); autoWallSync(); requestRender(); notice('已撤销上一个地面点（没有点了再右键 = 取消）'); }
            else if (autoWall.box || autoWall.lines.length) { autoWallClear(); notice('已取消自动识别'); }
        }, true);
    }
    window.addEventListener('keydown', function(e) {
        if (!autoWallActive() || /INPUT|TEXTAREA|SELECT/.test((e.target && e.target.tagName) || '')) return;
        if (e.key === 'Escape' && (autoWall.box || autoWall.lines.length)) { autoWallClear(); e.preventDefault(); }
        else if (e.key === 'Enter' && (autoWall.lines.length || (autoWall.doors || []).length)) { autoWallCommit(); e.preventDefault(); }
    });
    autoWallSync();
}
