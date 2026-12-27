// ==UserScript==
// @name         中转站 · 账户余额
// @namespace    codex-plus-plus
// @version      1.4.5
// @description  New API 兼容站点账号登录与余额查询。定位逻辑改编自 Codex Relay Balance 0.3.7。
// @match        app://-/*
// @run-at       document-end
// ==/UserScript==

codexPlus.extension((ctx)=>{ctx.effect(()=>{
  "use strict";

  const VERSION = "1.4.5";
  const API_KEY = "__relayAccountBadge";
  const ROOT_ID = "relay-account-script";
  const PANEL_ID = "relay-account-panel";
  const STYLE_ID = "relay-account-script-style";
  const POSITION_GAP_PX = 8;
  const APP_MENU_TOP_BAR_SELECTOR = '[class*="ApplicationMenuTopBar"]';
  const LEGACY_APP_HEADER_SELECTOR = ".app-header-tint";
  const NATIVE_APP_HEADER_SELECTOR = "header.draggable";
  const APP_HEADER_SURFACE_SELECTOR = '[data-testid="app-shell-header-context-menu-surface"]';
  const HEADER_TOOLBAR_CLUSTER_SELECTOR = ".ms-auto.flex.shrink-0.items-center";
  const HEADER_TOOLBAR_CLASS_SELECTOR = '[class*="ms-auto"][class*="shrink-0"][class*="items-center"]';
  const TOP_OBSTACLE_SELECTOR = "button,[role='button'],input,select,textarea,a[href],[data-testid]";
  const FLOATING_TOP_PX = 2;
  const FLOATING_SAFE_GAP_PX = 8;
  const FLOATING_SCAN_TOP_PX = 96;
  const FLOATING_COMPACT_WIDTH_PX = 32;
  const WINDOW_BUTTON_SAFE_RIGHT_PX = 132;
  const PANEL_GAP_PX = 8;
  const PANEL_MARGIN_PX = 12;
  window[API_KEY]?.destroy?.();
  let state={panelOpen:false},destroyed=false, layoutRaf=0, observedLayoutNodes=new WeakSet();
  const resizeObserver=new ResizeObserver(schedulePositionUpdate);
  function safeText(value) {
    return String(value == null ? "" : value).trim();
  }

  function visibleRect(node) {
    const rect = node?.getBoundingClientRect?.();
    return rect && rect.width > 0 && rect.height > 0 ? rect : null;
  }

  function normalizeRect(rect) {
    if (!rect) return null;
    const left = Number(rect.left);
    const top = Number(rect.top);
    const right = Number(rect.right);
    const bottom = Number(rect.bottom);
    if (![left, top, right, bottom].every(Number.isFinite)) return null;
    const width = Math.max(0, right - left);
    const height = Math.max(0, bottom - top);
    if (!width || !height) return null;
    return { left, top, right, bottom, width, height };
  }

  function rectsOverlap(first, second, gap = 0) {
    return (
      first.left < second.right + gap &&
      first.right > second.left - gap &&
      first.top < second.bottom + gap &&
      first.bottom > second.top - gap
    );
  }

  function visibleTopRect(node) {
    const rect = normalizeRect(node?.getBoundingClientRect?.());
    if (!rect) return null;
    try {
      const style = window.getComputedStyle(node);
      if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") return null;
    } catch (_) {
      // 受限 WebView 无法读取样式时，保留几何位置作为降级判断。
    }
    return rect;
  }

  function findAppHeaderElement() {
    const applicationMenuTopBar = document.querySelector(APP_MENU_TOP_BAR_SELECTOR);
    if (visibleTopRect(applicationMenuTopBar)) return applicationMenuTopBar;

    const menuBar = document.querySelector('[role="menubar"]');
    const menuTopBar = menuBar?.closest?.(APP_MENU_TOP_BAR_SELECTOR);
    if (visibleTopRect(menuTopBar)) return menuTopBar;

    const legacyHeader = document.querySelector(LEGACY_APP_HEADER_SELECTOR);
    if (visibleTopRect(legacyHeader)) return legacyHeader;

    const nativeHeaders = Array.from(document.querySelectorAll?.(NATIVE_APP_HEADER_SELECTOR) || [])
      .map((node) => ({ node, rect: normalizeRect(node.getBoundingClientRect?.()) }))
      .filter(({ rect }) => rect && rect.top <= FLOATING_TOP_PX + 2 && rect.width >= window.innerWidth * 0.75)
      .sort((left, right) => right.rect.width - left.rect.width);
    if (nativeHeaders[0]?.node) return nativeHeaders[0].node;

    const headerSurface = document.querySelector(APP_HEADER_SURFACE_SELECTOR);
    return visibleTopRect(headerSurface) ? headerSurface : null;
  }

  function findHelpButton() {
    const header = findAppHeaderElement();
    const scope = header || document;
    const candidates = Array.from(scope.querySelectorAll?.("button, [role='button'], a") || []);
    return candidates.find((button) => {
      const rect = visibleTopRect(button);
      if (!rect || rect.top >= FLOATING_SCAN_TOP_PX) return false;
      const text = safeText(button.textContent).replace(/\s+/g, "");
      const label = safeText(button.getAttribute?.("aria-label")).replace(/\s+/g, "");
      const title = safeText(button.getAttribute?.("title")).replace(/\s+/g, "");
      return [text, label, title].some((value) => /^(帮助|Help)$/i.test(value));
    });
  }

  function isPrimaryTopObstacleNode(node) {
    return !!node?.matches?.(
      `button,[role='button'],input,select,textarea,a[href],#${ROOT_ID},#${PANEL_ID}`,
    );
  }

  function isTopChromeObstacleNode(node, rect, header) {
    if (!node || node === root || node === panel || root?.contains(node) || panel?.contains(node)) {
      return false;
    }
    if (!rect || rect.bottom <= 0 || rect.top >= FLOATING_SCAN_TOP_PX || rect.right <= 0 || rect.left >= window.innerWidth) {
      return false;
    }

    let style = null;
    try {
      style = window.getComputedStyle(node);
    } catch (_) {
      style = null;
    }
    if (style?.display === "none" || style?.visibility === "hidden" || style?.opacity === "0") return false;

    const inKnownHeader = !!(
      header?.contains?.(node) ||
      node.closest?.(
        `${APP_MENU_TOP_BAR_SELECTOR}, ${LEGACY_APP_HEADER_SELECTOR}, ${NATIVE_APP_HEADER_SELECTOR}, ${APP_HEADER_SURFACE_SELECTOR}`,
      )
    );
    const isTopRight = rect.right > window.innerWidth / 2;
    const isFixedPlugin = style?.position === "fixed" && rect.height <= 72 && rect.width <= 360 && isTopRight;
    return isPrimaryTopObstacleNode(node) && (inKnownHeader || isTopRight) || isFixedPlugin;
  }

  function collectTopObstacleEntries(header) {
    if (!document.body?.querySelectorAll) return [];
    const entries = Array.from(document.body.querySelectorAll(TOP_OBSTACLE_SELECTOR))
      .map((node) => ({ node, rect: normalizeRect(node.getBoundingClientRect?.()) }))
      .filter(({ node, rect }) => isTopChromeObstacleNode(node, rect, header));

    return entries.filter((entry, index) => {
      if (isPrimaryTopObstacleNode(entry.node)) return true;
      return !entries.some((other, otherIndex) => {
        if (otherIndex === index || !entry.node.contains?.(other.node)) return false;
        if (!rectsOverlap(entry.rect, other.rect)) return false;
        return other.rect.width <= entry.rect.width && other.rect.height <= entry.rect.height;
      });
    });
  }

  function findHeaderToolbarAnchor(header) {
    if (!header) return null;
    const buttons = Array.from(header.querySelectorAll?.("button") || [])
      .map((button) => ({ button, rect: normalizeRect(button.getBoundingClientRect?.()) }))
      .filter(({ button, rect }) => {
        if (!rect || rect.left <= window.innerWidth / 2) return false;
        if (button.closest?.(`#${ROOT_ID}, #${PANEL_ID}`)) return false;
        const cluster = button.closest?.(HEADER_TOOLBAR_CLUSTER_SELECTOR);
        return !!(
          (cluster && header.contains(cluster)) ||
          button.closest?.(HEADER_TOOLBAR_CLASS_SELECTOR) ||
          header.contains(button)
        );
      })
      .sort((left, right) => left.rect.left - right.rect.left);
    const first = buttons[0];
    if (!first) return null;
    const measuredGap = buttons[1] ? buttons[1].rect.left - first.rect.right : 0;
    let gap = 0;
    try {
      const styles = first.button.parentElement ? window.getComputedStyle(first.button.parentElement) : null;
      gap = Math.max(
        FLOATING_SAFE_GAP_PX,
        Number.parseFloat(styles?.columnGap || styles?.gap || "0") || 0,
        measuredGap,
      );
    } catch (_) {
      gap = Math.max(FLOATING_SAFE_GAP_PX, measuredGap);
    }
    return { rect: first.rect, gap };
  }

  function candidateRectFromLeft(left, top, width, height) {
    return { left, right: left + width, top, bottom: top + height, width, height };
  }

  function resolveFloatingLayout(width, height, viewportWidth, viewportHeight, obstacleRects, anchors) {
    const safeWidth = Math.min(
      Math.max(1, Number(width) || 94),
      Math.max(1, viewportWidth - PANEL_MARGIN_PX * 2),
    );
    const compactWidth = Math.min(FLOATING_COMPACT_WIDTH_PX, safeWidth);
    const safeHeight = Math.max(1, Number(height) || 28);
    const maxTop = Math.max(FLOATING_TOP_PX, viewportHeight - safeHeight - PANEL_MARGIN_PX);
    const topObstacles = (obstacleRects || [])
      .map(normalizeRect)
      .filter(
        (rect) =>
          rect &&
          rect.bottom > 0 &&
          rect.top < FLOATING_SCAN_TOP_PX &&
          rect.right > 0 &&
          rect.left < viewportWidth,
      );

    const candidateFits = (candidate) =>
      candidate.left >= PANEL_MARGIN_PX &&
      candidate.right <= viewportWidth - PANEL_MARGIN_PX &&
      candidate.top >= 0 &&
      candidate.bottom <= viewportHeight;
    const candidateIsClear = (candidate) =>
      candidateFits(candidate) &&
      !topObstacles.some((obstacle) => rectsOverlap(candidate, obstacle, FLOATING_SAFE_GAP_PX));

    const rowGaps = (layoutTop, rightLimit) => {
      const safeRightLimit = Math.min(
        Math.max(PANEL_MARGIN_PX, rightLimit),
        viewportWidth - PANEL_MARGIN_PX,
      );
      if (safeRightLimit <= PANEL_MARGIN_PX) return [];
      const scanRect = candidateRectFromLeft(
        PANEL_MARGIN_PX,
        layoutTop,
        safeRightLimit - PANEL_MARGIN_PX,
        safeHeight,
      );
      const blocked = topObstacles
        .filter((obstacle) => rectsOverlap(scanRect, obstacle, FLOATING_SAFE_GAP_PX))
        .map((obstacle) => ({
          left: Math.max(PANEL_MARGIN_PX, obstacle.left - FLOATING_SAFE_GAP_PX),
          right: Math.min(safeRightLimit, obstacle.right + FLOATING_SAFE_GAP_PX),
        }))
        .filter((obstacle) => obstacle.right > obstacle.left)
        .sort((left, right) => left.left - right.left);

      const gaps = [];
      let cursor = PANEL_MARGIN_PX;
      for (const obstacle of blocked) {
        if (obstacle.left > cursor) gaps.push({ left: cursor, right: obstacle.left });
        cursor = Math.max(cursor, obstacle.right);
      }
      if (cursor < safeRightLimit) gaps.push({ left: cursor, right: safeRightLimit });
      return gaps;
    };

    const findRightmostClearLayout = (layoutTop, rightLimit) => {
      const gaps = rowGaps(layoutTop, rightLimit).sort((left, right) => right.right - left.right);
      for (const gap of gaps) {
        if (gap.right - gap.left >= safeWidth) {
          const candidate = candidateRectFromLeft(gap.right - safeWidth, layoutTop, safeWidth, safeHeight);
          if (candidateIsClear(candidate)) {
            return { top: layoutTop, left: candidate.left, width: safeWidth, compact: false };
          }
        }
        if (gap.right - gap.left >= compactWidth) {
          const candidate = candidateRectFromLeft(gap.right - compactWidth, layoutTop, compactWidth, safeHeight);
          if (candidateIsClear(candidate)) {
            return { top: layoutTop, left: candidate.left, width: compactWidth, compact: true };
          }
        }
      }
      return null;
    };

    const normalizedAnchors = (anchors || [])
      .map((anchor) => ({
        rect: normalizeRect(anchor?.rect || anchor),
        gap: Math.max(FLOATING_SAFE_GAP_PX, Number(anchor?.gap) || 0),
      }))
      .filter(({ rect }) => rect);
    for (const anchor of normalizedAnchors) {
      const layoutTop = Math.min(
        maxTop,
        Math.max(FLOATING_TOP_PX, anchor.rect.top + (anchor.rect.height - safeHeight) / 2),
      );
      const rightLimit = Math.min(
        viewportWidth - PANEL_MARGIN_PX,
        Math.max(PANEL_MARGIN_PX, anchor.rect.left - anchor.gap),
      );
      const candidate = candidateRectFromLeft(rightLimit - safeWidth, layoutTop, safeWidth, safeHeight);
      if (candidateIsClear(candidate)) {
        return { top: layoutTop, left: candidate.left, width: safeWidth, compact: false };
      }
      const compactCandidate = candidateRectFromLeft(rightLimit - compactWidth, layoutTop, compactWidth, safeHeight);
      if (candidateIsClear(compactCandidate)) {
        return { top: layoutTop, left: compactCandidate.left, width: compactWidth, compact: true };
      }
      const anchoredGap = findRightmostClearLayout(layoutTop, rightLimit);
      if (anchoredGap) return anchoredGap;
    }

    const defaultTop = normalizedAnchors[0]
      ? Math.min(
          maxTop,
          Math.max(
            FLOATING_TOP_PX,
            normalizedAnchors[0].rect.top + (normalizedAnchors[0].rect.height - safeHeight) / 2,
          ),
        )
      : FLOATING_TOP_PX;
    const safeRightLimit = Math.max(PANEL_MARGIN_PX, viewportWidth - WINDOW_BUTTON_SAFE_RIGHT_PX);
    const defaultRight = Math.min(
      safeRightLimit,
      Math.max(PANEL_MARGIN_PX, viewportWidth - PANEL_MARGIN_PX - safeWidth),
    );
    const defaultCandidate = candidateRectFromLeft(
      defaultRight - safeWidth,
      defaultTop,
      safeWidth,
      safeHeight,
    );
    if (candidateIsClear(defaultCandidate)) {
      return { top: defaultTop, left: defaultCandidate.left, width: safeWidth, compact: false };
    }

    const clearGap = findRightmostClearLayout(defaultTop, safeRightLimit);
    if (clearGap) return clearGap;

    const fallbackCandidate = candidateRectFromLeft(
      Math.max(PANEL_MARGIN_PX, defaultRight - compactWidth),
      defaultTop,
      compactWidth,
      safeHeight,
    );
    return { top: defaultTop, left: fallbackCandidate.left, width: compactWidth, compact: true };
  }

  function updateLayoutResizeObservers(header, entries) {
    if (!resizeObserver) return;
    const nodes = [header, document.body, ...(entries || []).map((entry) => entry.node)];
    for (const node of nodes) {
      if (!node || observedLayoutNodes.has(node) || root?.contains(node) || panel?.contains(node)) continue;
      try {
        resizeObserver.observe(node);
        observedLayoutNodes.add(node);
      } catch (_) {
        // 个别动态节点不可观察时，继续依赖 MutationObserver 和定时器。
      }
    }
  }

  function schedulePositionUpdate() {
    if (!root || destroyed || layoutRaf) return;
    const run = () => {
      layoutRaf = 0;
      updatePosition();
    };
    layoutRaf = typeof window.requestAnimationFrame === "function"
      ? window.requestAnimationFrame(run)
      : window.setTimeout(run, 16);
  }

  function updatePosition() {
    if (!root) return;
    const header = findAppHeaderElement();
    const help = findHelpButton();
    const toolbarAnchor = findHeaderToolbarAnchor(header);
    const helpRect = normalizeRect(help?.getBoundingClientRect?.());
    const anchor = helpRect
      ? { rect: helpRect, gap: POSITION_GAP_PX }
      : toolbarAnchor || null;
    const entries = collectTopObstacleEntries(header);

    root.style.setProperty("--codex-relay-balance-width", "auto");
    const rootRect = normalizeRect(root.getBoundingClientRect?.());
    const height = Math.max(28, helpRect?.height || rootRect?.height || 30);
    const layout = resolveFloatingLayout(
      rootRect?.width || 94,
      height,
      Math.max(1, window.innerWidth || document.documentElement?.clientWidth || 1),
      Math.max(1, window.innerHeight || document.documentElement?.clientHeight || 1),
      entries.map((entry) => entry.rect),
      [{rect:{left:window.innerWidth-155,top:6,width:20,height:30,right:window.innerWidth-135,bottom:36},gap:8}, ...(anchor ? [anchor] : [])],
    );

    root.style.setProperty("--codex-relay-balance-top", `${Math.round(layout.top)}px`);
    root.style.setProperty("--codex-relay-balance-left", `${Math.round(layout.left)}px`);
    root.style.removeProperty("--codex-relay-balance-right");
    root.style.setProperty("--codex-relay-balance-height", `${Math.round(height)}px`);
    root.style.setProperty("--codex-relay-balance-width", layout.compact ? `${layout.width}px` : "auto");
    root.dataset.layout = layout.compact ? "compact" : "top-toolbar";
    updateLayoutResizeObservers(header, entries);

    if (!panel || !state.panelOpen) return;
    panel.hidden = false;
    const badgeRect = visibleRect(root);
    const panelRect = panel.getBoundingClientRect();
    if (!badgeRect || !panelRect) return;
    const maxLeft = Math.max(PANEL_MARGIN_PX, window.innerWidth - panelRect.width - PANEL_MARGIN_PX);
    const left = Math.min(Math.max(PANEL_MARGIN_PX, badgeRect.left), maxLeft);
    const maxTop = Math.max(PANEL_MARGIN_PX, window.innerHeight - panelRect.height - PANEL_MARGIN_PX);
    const top = Math.min(Math.max(PANEL_MARGIN_PX, badgeRect.bottom + PANEL_GAP_PX), maxTop);
    panel.style.setProperty("--codex-relay-panel-left", `${left}px`);
    panel.style.setProperty("--codex-relay-panel-top", `${top}px`);
  }

  const root=document.createElement('button'), panel=document.createElement('div'), style=document.createElement('style');
  root.id=ROOT_ID; panel.id=PANEL_ID; style.id=STYLE_ID;
  root.type='button'; root.textContent='余额 · 登录'; panel.hidden=true;
  style.textContent=`#${ROOT_ID},#${PANEL_ID}{position:fixed;z-index:2147483600;-webkit-app-region:no-drag;pointer-events:auto}
    #${ROOT_ID}{top:var(--codex-relay-balance-top,6px);left:var(--codex-relay-balance-left,70%);height:var(--codex-relay-balance-height,28px);width:var(--codex-relay-balance-width,auto);box-sizing:border-box;background:#e4f6ef;color:#095a47;border:1px solid #afd5c8;border-radius:18px;cursor:pointer;font:600 12px system-ui;padding:0 11px;white-space:nowrap;overflow:hidden}
    #${ROOT_ID}[data-layout=compact]{padding:0;font-size:0} #${ROOT_ID}[data-layout=compact]::before{content:'余';font-size:12px}
    #${PANEL_ID}{top:var(--codex-relay-panel-top,44px);left:var(--codex-relay-panel-left,12px)} #${PANEL_ID}[hidden]{display:none!important}`;
  const view=panel;
  view.innerHTML=`<style>@scope (#relay-account-panel) {
  *{-webkit-app-region:no-drag;pointer-events:auto}
  [hidden]{display:none!important}
  form input{user-select:text!important;-webkit-user-select:text!important;cursor:text;caret-color:currentColor;display:block;line-height:20px}
  form input:focus{outline:2px solid #15917b;outline-offset:1px}
  label{display:block}

  section{color-scheme:light dark;background:Canvas;color:CanvasText;width:min(342px,calc(100vw - 24px));max-height:calc(100vh - 36px);overflow:auto;padding:17px;box-sizing:border-box;border:1px solid #84919750;border-radius:16px;box-shadow:0 10px 36px #00152b21;font:13px/1.55 system-ui}
  header,footer,p{display:flex;justify-content:space-between;align-items:center;gap:8px;margin:0 0 10px}header{font-weight:650;font-size:15px}input,button{font:inherit;color:inherit;border-radius:8px;padding:7px 10px;border:1px solid #81919366;background:transparent}input{box-sizing:border-box;width:100%;margin:4px 0 10px}button{cursor:pointer}button:disabled{opacity:.55}#rba-login,#rba-refresh{background:#126d5c;color:white;flex:1}#rba-login{width:100%}#rba-close{border:0;font-size:18px;padding:0 5px}strong{font-size:28px;display:block;margin:4px 0 14px}small{display:block;overflow-wrap:anywhere;opacity:.78;margin-top:8px;font-size:12px}details{margin:12px 0;padding:10px 0;border-block:1px solid #84919744}summary{cursor:pointer;font-weight:600}select{font:inherit;border-radius:6px;padding:3px;margin-top:8px;color:inherit;background:Canvas}#rba-rows{max-height:240px;overflow:auto}.model{padding:10px 0 4px}.model p{margin:0 0 5px}.model span{overflow-wrap:anywhere}.model i{display:block;height:3px;background:#21a887;border-radius:3px}.model small{margin:4px 0}}</style>
  <section><header>中转站余额<button id="rba-close" aria-label="收起">×</button></header>
  <form><label>站点首页<input id="rba-site" value="https://ugq.ai/" type="url" required placeholder="https://你的中转站域名"></label><label>账号<input id="rba-user" required autocomplete="off"></label><label>密码<input id="rba-pw" type="password" required autocomplete="off"></label><button id="rba-login">登录</button></form>
  <div id="rba-data" hidden><small id="rba-who"></small><strong id="rba-amount"></strong><p>累计消耗<b id="rba-used"></b></p><p>累计请求<b id="rba-count"></b></p><p>今日消耗<b id="rba-today"></b></p><details id="rba-models"><summary>分模型 Token 统计</summary><select id="rba-period" aria-label="统计时段"><option value="today">今天</option><option value="yesterday">昨天</option><option value="three">近 3 天</option><option value="week">近 7 天</option><option value="month">近 30 天</option></select><small id="rba-summary"></small><div id="rba-rows"></div></details><footer><button id="rba-refresh">刷新</button><button id="rba-verify" hidden>重新验证</button><button id="rba-logout">退出登录</button></footer></div>
  <small role="status" id="rba-note">登录成功后自动查询余额。拓展不保存密码。</small></section>`;
  const $=id=>view.querySelector('#rba-'+id),form=view.querySelector('form');
  let origin='',uid='',unit=0,busy=false,last=0,lastBalance='';
  const lifetime=new AbortController();
  function toggle(open){state.panelOpen=open;panel.hidden=!open;if(!open){seq++;$('pw').value=''}else {
      models();
      requestAnimationFrame(()=>{
        if(destroyed||!state.panelOpen||form.hidden||panel.contains(document.activeElement))return;
        const field=['site','user','pw'].map($).find(el=>!el.value);
        field?.focus({preventScroll:true});
      });
    }root.setAttribute('aria-expanded',String(open));schedulePositionUpdate()}
  function show(text,msg){root.title=root.textContent=text;$('note').textContent=msg;schedulePositionUpdate()}
  function urlFor(value){const u=new URL(value);if(u.protocol!=='https:'||u.username||u.password||u.pathname!=='/'||u.search||u.hash)throw Error();return u.origin}
  function money(q){if(!['number','string'].includes(typeof q)||!String(q).trim()||!Number.isFinite(+q))return '—';return unit?'$'+(+q/unit).toFixed(2):Number(q).toLocaleString()+' 点'}
  let session='';
  function verification(open){
    form.hidden=!open;
    $('site').readOnly=$('user').readOnly=open;
    $('login').textContent=open?'验证当前账号':'登录';
    $('verify').textContent=open?'取消验证':'重新验证';
    $('pw').value='';
    if(open)$('pw').focus();
  }
  $('verify').onclick=()=>verification(form.hidden);
  function forget(){if(session)ctx.backend.call('forget',{session}).catch(()=>{});session=''}
  async function request(path,body){
    if(path!=='/api/user/login'&&(!session||!uid))throw Error('missing_session');
    const result=await ctx.backend.call('relay',{origin,path,session,body,expectedId:uid||undefined}).catch(()=>{throw Error('backend')});
    if(result.error)throw Error(result.error);
    if(result.session)session=result.session;
    return result.data;
  }
  function explain(code){
    const labels={renew_denied:'站点拒绝续期，请点击「重新验证」。',renew_unavailable:'未能续期，请点击「重新验证」。',missing_session:'本机会话已中断，请重新验证。',account_mismatch:'站点返回了其他账号，已忽略该结果。',invalid_quota:'站点没有返回有效的账户额度。',backend:'本机后台未响应，请热重载拓展。',credentials:'请核对用户名和密码。',captcha:'站点要求人机验证。', '2fa':'站点要求二次验证，当前版本不支持。',cookie:'站点未返回登录会话。',dns:'无法解析站点域名。',network:'无法连接站点，请稍后重试。',reset:'连接被中途断开（ECONNRESET），请稍后重试。',certificate:'站点证书验证失败，请检查系统时间和证书。',refused:'站点拒绝了连接。',timeout:'站点响应超时。',html:'接口返回了网页，未取得登录结果。',identity:'未取得已登录的用户信息。',format:'站点返回的数据格式不兼容。',api:'站点拒绝了请求。','401':'查询接口返回 401，请点击「重新验证」。','403':'站点拒绝访问。','429':'请求频繁，请稍后再试。'};
    return labels[code]||(/^\d{3}$/.test(code)?'HTTP '+code:'请重试。');
  }
  let seq=0,cacheKey='',cacheAt=0;
  function range(period,now=new Date()){
    const start=new Date(now);start.setHours(0,0,0,0);
    const end=period==='yesterday'?+start-1000:+now;
    const days={three:2,week:6,month:29,yesterday:1,today:0}[period]??0;
    start.setDate(start.getDate()-days);
    return [Math.floor(+start/1000),Math.floor(end/1000)];
  }
  function aggregate(rows,start,end){
    const map=new Map();
    for(const r of rows){
      if(r.type!=null&&Number(r.type)!==2)continue;
      const time=Number(r.created_at);
      if(!Number.isFinite(time))throw Error('format');
      if(time<start||time>end)continue;
      const name=String(r.model_name||'未知模型');
      const a=map.get(name)||{name,input:0,output:0,total:0,count:0};
      const i=Number(r.prompt_tokens??r.input_tokens??NaN),o=Number(r.completion_tokens??r.output_tokens??NaN);
      if(![i,o].every(n=>Number.isSafeInteger(n)&&n>=0))throw Error('format');
      a.input+=i;a.output+=o;a.total+=i+o;a.count++;map.set(name,a);
    }
    return [...map.values()].sort((a,b)=>b.total-a.total);
  }
  async function pages(start,end,valid){
    const seen=new Set(),rows=[];let total;
    for(let p=1;p<=50;p++){
      const data=await request(`/api/log/self?type=2&p=${p}&page_size=100&start_timestamp=${start}&end_timestamp=${end}`);
      if(!valid())return;
      const batch=data?.items??data?.logs??data;
      if(!Array.isArray(batch))throw Error('format');
      if(data.total!=null)total=Number(data.total);
      if(!batch.length)return {rows,partial:total>rows.length};
      const before=rows.length;
      for(const r of batch){
        if(r.id!=null&&Number(r.id)!==0){if(seen.has(String(r.id)))continue;seen.add(String(r.id))}
        rows.push(r);
      }
      if(rows.length===before)return {rows,partial:true};
      if(Number.isFinite(total)&&rows.length>=total)return {rows,partial:false};
      if(p===1&&!Number.isFinite(total)&&batch.length<Number(data.page_size||100))return {rows,partial:true};
      if(p===1&&!seen.size)return {rows,partial:true};
    }
    return {rows,partial:true};
  }
  function tokenMillions(value){return (value/1_000_000).toFixed(2)+'M'}
  async function models(force=false){
    if(!uid||!state.panelOpen||!$('models').open||destroyed)return;
    const period=$('period').value,[start,end]=range(period),key=[uid,start,period].join(':');
    if(!force&&cacheKey===key&&Date.now()-cacheAt<60000)return;
    const ticket=++seq,valid=()=>seq===ticket&&!destroyed;
    if(cacheKey!==key)$('rows').replaceChildren();cacheAt=0;$('summary').textContent='正在读取用量日志…';
    try{
      const result=await pages(start,end,valid);if(!valid())return;
      const list=aggregate(result.rows,start,end);
      const sum=list.reduce((s,r)=>s+r.total,0);
      $('summary').textContent=(result.partial?'部分日志 · ':'')+(list.length?`${list.length} 个模型 · ${tokenMillions(sum)} Token`:'此时段暂无用量');
      $('rows').replaceChildren();
      for(const r of list){
        const row=document.createElement('div');row.className='model';
        const top=document.createElement('p'),label=document.createElement('span'),value=document.createElement('b');
        label.textContent=r.name;value.textContent=tokenMillions(r.total);top.append(label,value);
        const bar=document.createElement('i');bar.style.width=(sum?r.total/sum*100:0)+'%';
        const sub=document.createElement('small');sub.textContent=`输入 ${tokenMillions(r.input)} · 输出 ${tokenMillions(r.output)} · ${r.count} 次`;
        row.append(top,bar,sub);$('rows').append(row);
      }
      cacheKey=key;cacheAt=Date.now();
    }catch(e){if(valid()){
      if(['401','missing_session','renew_denied','renew_unavailable'].includes(e.message))$('verify').hidden=false;
      const reason={'403':'账号无权读取用量日志。','404':'站点不支持此用量日志接口。',format:'站点日志格式不兼容。','301':'日志接口发生重定向。','302':'日志接口发生重定向。'}[e.message]||explain(e.message);
      $('summary').textContent='日志未更新：'+reason+($('rows').childElementCount?' 下方为上次结果。':'');
    }}
    finally{schedulePositionUpdate()}
  }
  $('models').ontoggle=()=>{if($('models').open)models();else seq++;schedulePositionUpdate()};
  $('period').onchange=()=>models(true);
  function reset(msg){verification(false);$('verify').hidden=true;forget();seq++;cacheKey='';$('models').open=false;$('rows').replaceChildren();$('summary').textContent='';uid='';unit=0;lastBalance='';form.hidden=false;$('data').hidden=true;for(const id of ['amount','used','count','today','who'])$(id).textContent='';show('余额 · 登录',msg)}
  async function sync(login=false){
    if(busy||destroyed||(!uid&&!login))return;
    const verifying=login&&!!uid;
    let authenticated=false;
    if(verifying)seq++;
    busy=true;last=Date.now();$('login').disabled=$('refresh').disabled=$('verify').disabled=$('logout').disabled=true;
    try{
      if(login){
        if(!verifying)try{origin=urlFor($('site').value.trim())}catch{return reset('请输入 HTTPS 站点首页地址，不含路径和参数。')}
        const body={username:$('user').value.trim(),password:$('pw').value};$('pw').value='';
        show('余额 …','正在登录 '+origin);
        const info=await request('/api/user/login',body);
        if(info?.require_2fa||info?.two_factor_required)return reset('站点要求二次验证，当前版本不支持。');
        if(!/^[1-9]\d*$/.test(info?.id))return reset('未返回用户 ID，请确认登录接口是否兼容。');
        if(!session)return reset('登录未完成，未建立会话。');
        authenticated=true;uid=String(info.id);
        verification(false);$('verify').hidden=true;
        if(!verifying){
        form.hidden=true;$('data').hidden=false;
        $('who').textContent=origin+' · ID '+uid;
        for(const id of ['amount','used','count','today'])$(id).textContent='—';
        }
        show('余额 …','登录成功，正在查询余额…');
      }
      if(!login||verifying)void models(true);
      const [d,status]=await Promise.all([request('/api/user/self'),unit?null:request('/api/status').catch(()=>null)]);
      if(d?.id!=null&&String(d.id)!==uid)throw Error('account_mismatch');
      if(Number.isFinite(+status?.quota_per_unit)&&+status.quota_per_unit>0)unit=+status.quota_per_unit;
      const amount=money(d?.quota);if(amount==='—')throw Error('invalid_quota');
      form.hidden=true;$('data').hidden=false;
      $('who').textContent=origin+' · '+(d.username||'ID '+uid);
      $('amount').textContent=amount;$('used').textContent=money(d.used_quota);
      $('count').textContent=d.request_count==null?'—':Number(d.request_count).toLocaleString();
      $('today').textContent='—';
      lastBalance='余额 '+amount;
      show(lastBalance,new Date().toLocaleTimeString()+' 更新 · 每 5 分钟刷新'+(unit?'':' · 未获取换算比例'));
      if(login&&!verifying)toggle(false);
      const now=new Date(),end=Math.floor(+now/1000),start=Math.floor(now.setHours(0,0,0,0)/1000);
      const today=await request(`/api/log/self/stat?type=2&start_timestamp=${start}&end_timestamp=${end}`).catch(()=>null);
      $('today').textContent=money(today?.quota);
    }catch(e){
      if(uid&&['401','missing_session','renew_denied','renew_unavailable'].includes(e.message))$('verify').hidden=false;
      const msg=(verifying&&!authenticated?'验证失败：':uid?'余额查询失败：':'登录失败：')+(login&&!authenticated&&e.message==='401'?'站点拒绝登录，请核对账号和密码。':explain(e.message));
      if(!uid)reset(msg);else show(lastBalance||'余额 · 未更新',msg+(lastBalance?' 当前显示上次成功查询的余额。':''));
    }finally{busy=false;$('login').disabled=$('refresh').disabled=$('verify').disabled=$('logout').disabled=false}
  }
  form.onsubmit=e=>{e.preventDefault();sync(true)};
  root.onclick=()=>toggle(!state.panelOpen);$('close').onclick=()=>toggle(false);
  $('refresh').onclick=()=>sync();$('logout').onclick=async()=>{
    if(busy)return;seq++;busy=true;verification(false);$('verify').hidden=true;$('logout').disabled=$('refresh').disabled=true;
    try{await request('/api/user/logout');reset('已退出登录。')}catch{reset('已停止查询，未能确认站点会话已注销。')}
    finally{busy=false;$('logout').disabled=$('refresh').disabled=false}
  };
  const opts={signal:lifetime.signal};
  for(const type of ['pointerdown','mousedown','click','keydown','keyup','keypress','beforeinput','input','compositionstart','compositionupdate','compositionend','paste','copy','cut']){
    panel.addEventListener(type,e=>{
      e.stopPropagation();
      if(type==='pointerdown'&&e.button===0&&e.target.matches('input'))e.target.focus({preventScroll:true});
      if(type==='keydown'&&e.key==='Escape'&&!e.isComposing){toggle(false);root.focus()}
    },opts);
  }
  document.addEventListener('pointerdown',e=>{if(state.panelOpen&&!e.composedPath().includes(panel)&&e.target!==root)toggle(false)},opts);
  document.addEventListener('keydown',e=>{if(state.panelOpen&&e.key==='Escape'&&!e.isComposing)toggle(false)},opts);
  window.addEventListener('resize',schedulePositionUpdate,opts);
  window.addEventListener('focus',()=>{if(Date.now()-last>300000)sync()},opts);
  function mount(){if(!document.body||destroyed)return;if(!style.isConnected)document.head.append(style);if(!root.isConnected)document.body.append(root);if(!panel.isConnected)document.body.append(panel);schedulePositionUpdate()}
  const pos=setInterval(mount,2000), timer=setInterval(()=>{if(!document.hidden)sync()},300000);
  window[API_KEY]={version:VERSION,destroy(){destroyed=true;lifetime.abort();clearInterval(pos);clearInterval(timer);resizeObserver.disconnect();cancelAnimationFrame(layoutRaf);root.remove();panel.remove();style.remove();delete window[API_KEY]}};
  mount();
  return window[API_KEY].destroy;
});});
