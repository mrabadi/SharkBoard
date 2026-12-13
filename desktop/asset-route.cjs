const types = {
  html: 'text/html; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  svg: 'image/svg+xml',
  png: 'image/png',
  woff2: 'font/woff2',
};

function editorURL(value) {
  const url = URL.canParse(value) ? new URL(value) : null;
  if (url?.protocol === 'sharkboard:' && url.host === 'app' && !url.username && !url.password) return url;
  return null;
}

function assetRoute(value) {
  const url = editorURL(value);
  if (!url) return null;
  const file = url.pathname.slice(1) || 'index.html';
  const allowed = /^(index\.html|renderer\/[\w-]+\.(mjs|css)|assets\/[\w-]+\.(svg|png|woff2)|desktop\/pdf\.mjs)$/;
  if (!allowed.test(file)) return null;
  return {file, type: types[file.split('.').at(-1)]};
}

function isEditor(value) {
  return editorURL(value)?.pathname === '/index.html';
}

module.exports = {assetRoute, isEditor};
