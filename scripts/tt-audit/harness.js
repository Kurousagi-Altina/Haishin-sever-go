// 跑团房间前端脚本的 Node 沙箱：不开浏览器，直接在 vm 里加载 www/js 的 tabletop 脚本，
// 方便批量测试纯函数（法术解析、升环、状态修正、专长注册表……）。
//
//   const { load } = require('./harness');
//   const tt = load();                  // 加载 tabletop.html 里的全部脚本（tabletop.js 顶层初始化会报错，但函数声明已提升，照样能用）
//   tt.run('spellActionFromRule(r, sh)', { r, sh });   // 在沙箱里求值，可传入变量
//   tt.get('SPELL_FIX');                // 取全局（含 const / let）
//
// DOM、网络、定时器都是假的：document 上的任何属性 / 调用都返回一个吞掉一切的桩对象，
// fetch 永远失败，setTimeout 不执行。所以只能测不依赖页面状态的逻辑；要测界面请用浏览器。
'use strict';
const vm = require('vm');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const WWW = path.join(ROOT, 'www');

function sink() {
    // 任何属性都返回自己、可被调用 / new 的桩；常见的「遍历终点」属性返回 null / 0，避免死循环
    const END = { parentNode: 1, parentElement: 1, nextSibling: 1, previousSibling: 1, nextElementSibling: 1,
        previousElementSibling: 1, firstChild: 1, lastChild: 1, firstElementChild: 1, offsetParent: 1, then: 1 };
    const ZERO = { length: 1, childElementCount: 1, offsetWidth: 1, offsetHeight: 1, clientWidth: 1, clientHeight: 1,
        scrollTop: 1, scrollLeft: 1, width: 1, height: 1, devicePixelRatio: 1 };
    const target = function() {};
    const p = new Proxy(target, {
        get(t, k) {
            if (k === Symbol.toPrimitive) return function() { return ''; };
            if (k === Symbol.iterator) return function* () {};
            if (k === 'toString' || k === 'valueOf') return function() { return ''; };
            if (typeof k === 'string' && END[k]) return null;
            if (typeof k === 'string' && ZERO[k]) return 0;
            if (k === 'value' || k === 'textContent' || k === 'innerHTML' || k === 'className') return '';
            if (k === 'checked' || k === 'hidden' || k === 'disabled') return false;
            if (k === 'querySelectorAll' || k === 'getElementsByClassName' || k === 'getElementsByTagName') return function() { return []; };
            if (k === 'getContext') return function() { return p; };
            return p;
        },
        set() { return true; },
        apply() { return p; },
        construct() { return p; },
        has() { return true; }
    });
    return p;
}

function scriptList() {
    const html = fs.readFileSync(path.join(WWW, 'tabletop.html'), 'utf8');
    const out = [];
    const re = /<script[^>]*src="(js\/[^"?]+)/g;
    let m;
    while ((m = re.exec(html))) out.push(m[1]);
    return out;
}

function load(opts) {
    opts = opts || {};
    const skip = opts.skip || [];
    const dom = sink();
    const store = new Map();
    const sandbox = {
        console: opts.quiet ? { log() {}, warn() {}, error() {}, info() {} } : console,
        document: dom,
        navigator: { userAgent: 'node', clipboard: dom, maxTouchPoints: 0 },
        location: { search: '', href: 'http://127.0.0.1/tabletop.html', origin: 'http://127.0.0.1', protocol: 'http:', host: '127.0.0.1', pathname: '/tabletop.html', hash: '', reload() {} },
        localStorage: { getItem: function(k) { return store.has(k) ? store.get(k) : null; }, setItem: function(k, v) { store.set(k, String(v)); }, removeItem: function(k) { store.delete(k); } },
        sessionStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
        setTimeout: function() { return 0; }, clearTimeout() {}, setInterval: function() { return 0; }, clearInterval() {},
        requestAnimationFrame: function() { return 0; }, cancelAnimationFrame() {},
        fetch: function() { return Promise.reject(new Error('沙箱里没有网络')); },
        EventSource: function() { return dom; }, Image: function() { return dom; }, Audio: function() { return dom; },
        FileReader: function() { return dom; }, Blob: function() { return dom; }, URL: { createObjectURL() { return ''; }, revokeObjectURL() {} },
        ResizeObserver: function() { return dom; }, MutationObserver: function() { return dom; }, IntersectionObserver: function() { return dom; },
        getComputedStyle: function() { return dom; }, matchMedia: function() { return { matches: false, addEventListener() {}, addListener() {} }; },
        addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
        alert() {}, confirm() { return false; }, prompt() { return null; },
        innerWidth: 1600, innerHeight: 900, devicePixelRatio: 1,
        performance: { now: function() { return Date.now(); } },
        crypto: require('crypto').webcrypto,
        TextEncoder, TextDecoder, Intl
    };
    sandbox.window = sandbox;
    sandbox.self = sandbox;
    sandbox.globalThis = sandbox;
    const ctx = vm.createContext(sandbox);
    const errors = [];
    scriptList().forEach(function(rel) {
        if (skip.indexOf(rel) >= 0) return;
        const file = path.join(WWW, rel);
        try {
            vm.runInContext(fs.readFileSync(file, 'utf8'), ctx, { filename: rel });
        } catch (e) {
            errors.push(rel + ': ' + (e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : e));
        }
    });
    let seq = 0;
    return {
        ctx: ctx,
        errors: errors,
        // 在沙箱里求值；vars 里的值以 __v.<名字> 形式注入，并在表达式里以同名局部变量出现
        run: function(expr, vars) {
            vars = vars || {};
            const key = '__v' + (++seq);
            sandbox[key] = vars;
            const names = Object.keys(vars);
            const code = '(function(' + names.join(',') + '){ return (' + expr + '); })(' + names.map(function(n) { return key + '[' + JSON.stringify(n) + ']'; }).join(',') + ')';
            try { return vm.runInContext(code, ctx); } finally { delete sandbox[key]; }
        },
        get: function(name) { return vm.runInContext(name, ctx); }
    };
}

function rules(file) {
    const dir = path.join(ROOT, 'dnd', 'rules', '01-核心规则', '玩家手册2024');
    return JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')).entries;
}

module.exports = { load: load, rules: rules, ROOT: ROOT };

if (require.main === module) {
    const tt = load();
    console.log('加载完成，脚本错误：' + (tt.errors.length ? '\n  ' + tt.errors.join('\n  ') : '无'));
}
