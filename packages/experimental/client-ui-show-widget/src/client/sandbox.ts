export interface SandboxPayload {
  readonly code: string
  readonly title: string
  readonly maxHeight: number
  readonly theme: 'light' | 'dark'
  /** Resolved host palette custom properties, injected into the sandbox document. */
  readonly palette: Readonly<Record<string, string>>
  readonly chartSource?: string | undefined
}

const CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'none'; font-src 'none'"

/** One custom property declaration, filtered so a value can never close the style element. */
const SAFE_DECLARATION = /^[#a-z0-9(),.%\s/-]+$/iu

/** Escape one already-serialized JSON document so it cannot close the script element it sits in. */
function escapeJson(value: string): string {
  return value.replaceAll('<', '\\u003c').replaceAll('\u2028', '\\u2028').replaceAll('\u2029', '\\u2029')
}

/** Custom properties the sandbox inherits from the host palette. */
function declarations(palette: Readonly<Record<string, string>>): string {
  return Object.entries(palette)
    .filter(([name, value]) => /^--[a-z0-9-]+$/iu.test(name) && SAFE_DECLARATION.test(value) && !value.includes('<'))
    .map(([name, value]) => `${name}:${value}`)
    .join(';')
}

export function buildSandboxHtml(payload: SandboxPayload): string {
  const { chartSource, ...serializable } = payload
  const json = escapeJson(JSON.stringify(serializable))
  const chart = chartSource === undefined
    ? ''
    : `<script>${chartSource.replace(/<\/script/gi, '<\\/script')}</script>`
  return `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${CSP}"><style>:root{${declarations(payload.palette)}}html,body{margin:0;padding:0;background:transparent;color:var(--color-text-primary,#222);font:13px/1.6 system-ui,sans-serif}html{overflow:hidden}#root{min-height:1px}#root>svg{display:block;width:100%;max-width:100%;height:auto}</style></head><body><div id="root"></div><script id="payload" type="application/json">${json}</script>${chart}<script>
(function(){
  var root = document.getElementById('root');
  var payload = JSON.parse(document.getElementById('payload').textContent || '{}');
  // Parsing a fragment never runs it. A widget's behavior — a Chart.js chart, an interactive
  // control — lives in its inline scripts, so each one is re-created as a live script, in document
  // order, after the markup is in place.
  function render(code){
    root.innerHTML = code;
    var scripts = root.querySelectorAll('script');
    for (var index = 0; index < scripts.length; index++) {
      var original = scripts[index];
      var live = document.createElement('script');
      for (var attribute = 0; attribute < original.attributes.length; attribute++) {
        live.setAttribute(original.attributes[attribute].name, original.attributes[attribute].value);
      }
      live.textContent = original.textContent;
      original.parentNode.replaceChild(live, original);
    }
  }
  render(payload.code);
  document.documentElement.dataset.theme = payload.theme;
  function post(type, data){ parent.postMessage(Object.assign({ type: type }, data || {}), '*'); }
  document.addEventListener('click', function(event){
    var node = event.target;
    var anchor = node && node.closest ? node.closest('a') : null;
    if (!anchor) return;
    event.preventDefault();
    post('widget:link', { href: anchor.href });
  }, true);
  // A fragment that scrolls inside the frame keeps its wheel; only a fully visible one hands the
  // wheel to the transcript so the conversation scrolls under the widget.
  document.addEventListener('wheel', function(event){
    if (document.documentElement.style.overflow !== 'auto') post('widget:wheel', { deltaY: event.deltaY });
  }, { passive: true });
  // An SVG sized only through its viewBox can resolve height:auto against the current frame
  // viewport instead of its intrinsic ratio — the frame height we set, fed back as the drawing
  // height. Then preserveAspectRatio letterboxes the drawing with a gap on each side and it never
  // follows the column. Give the fragment's own graphic its ratio height for the current width
  // every time, in both directions, so a narrower column or a zoomed page rescales it.
  function fitSvg(){
    var nodes = root.querySelectorAll('svg');
    var row = root.clientWidth;
    for (var index = 0; index < nodes.length; index++) {
      var svg = nodes[index];
      var box = svg.viewBox && svg.viewBox.baseVal;
      if (!box || box.width <= 0 || box.height <= 0) continue;
      // Stretch the graphic that already spans the row: the fragment's root element, or its sole
      // SVG when a wrapper holds it. An icon keeps the size its own markup gives it.
      var rect = svg.getBoundingClientRect();
      if (svg.parentNode !== root && !(nodes.length === 1 && row > 0 && rect.width >= row * 0.5)) continue;
      svg.style.width = '100%';
      svg.style.height = '';
      var width = svg.getBoundingClientRect().width || row;
      if (width <= 0) continue;
      svg.style.height = Math.round(width * box.height / box.width) + 'px';
    }
  }
  // Only content boxes decide the frame height. The document element's scrollHeight never drops
  // below the frame's own viewport, so counting it would pin every later measurement to the tallest
  // height the widget ever reported and the frame could never shrink again on a narrower column or
  // a zoomed page.
  function contentHeight(){
    var body = document.body;
    var candidates = [
      root.getBoundingClientRect().height,
      root.scrollHeight,
      body.getBoundingClientRect().height,
      body.scrollHeight
    ];
    var svg = root.querySelector('svg');
    if (svg && svg.viewBox && svg.viewBox.baseVal && svg.viewBox.baseVal.width > 0) {
      var width = svg.getBoundingClientRect().width || root.clientWidth;
      if (width > 0) candidates.push(width * svg.viewBox.baseVal.height / svg.viewBox.baseVal.width);
    }
    var tallest = 0;
    for (var index = 0; index < candidates.length; index++) {
      var candidate = candidates[index];
      if (typeof candidate === 'number' && isFinite(candidate) && candidate > tallest) tallest = candidate;
    }
    return Math.max(1, Math.ceil(tallest));
  }
  function measure(){
    fitSvg();
    var content = contentHeight();
    // A fragment taller than the configured ceiling keeps its overflow reachable instead of being cut.
    document.documentElement.style.overflow = content > payload.maxHeight ? 'auto' : 'hidden';
    post('widget:resize', { height: Math.min(content, payload.maxHeight) });
  }
  function remeasure(){
    measure();
    requestAnimationFrame(measure);
  }
  // Content and its late layout changes decide the frame height, so every replacement, late font or
  // image, and every resize inside the sandbox reports again; a chart that paints after its script
  // still fits.
  new ResizeObserver(remeasure).observe(root);
  // A column resize changes the frame width without changing the root height, so the ratio-based
  // SVG height must be recomputed from the new width as well.
  window.addEventListener('resize', remeasure);
  root.addEventListener('load', remeasure, true);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(remeasure);
  setTimeout(remeasure, 60);
  setTimeout(remeasure, 300);
  function capture(requestId){
    var width = Math.max(1, Math.ceil(document.documentElement.scrollWidth));
    var height = Math.min(contentHeight(), payload.maxHeight);
    post('widget:capture-progress', { requestId: requestId, phase: 'serialize' });
    var markup = new XMLSerializer().serializeToString(root.cloneNode(true));
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height + '"><foreignObject width="100%" height="100%"><div xmlns="http://www.w3.org/1999/xhtml">' + markup + '</div></foreignObject></svg>';
    var image = new Image();
    image.onload = function(){
      var canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      var context = canvas.getContext('2d');
      if (!context) { post('widget:error', { message: 'canvas unavailable' }); return; }
      context.drawImage(image, 0, 0);
      post('widget:capture-result', { requestId: requestId, dataUrl: canvas.toDataURL('image/png'), width: width, height: height });
    };
    image.onerror = function(){ post('widget:error', { message: 'capture serialization failed' }); };
    image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }
  window.addEventListener('message', function(event){
    var data = event.data;
    if (!data || typeof data !== 'object') return;
    if (data.type === 'widget:update' || data.type === 'widget:finalize') {
      render(String(data.code || ''));
      remeasure();
    }
    else if (data.type === 'widget:theme') {
      document.documentElement.dataset.theme = data.theme === 'dark' ? 'dark' : 'light';
      remeasure();
    }
    else if (data.type === 'widget:capture-prepare') post('widget:capture-ready', { requestId: data.requestId, height: Math.min(contentHeight(), payload.maxHeight) });
    else if (data.type === 'widget:capture') capture(data.requestId);
  });
  window.addEventListener('load', function(){ post('widget:ready', {}); remeasure(); });
  post('widget:ready', {});
})();
<\/script></body></html>`
}
