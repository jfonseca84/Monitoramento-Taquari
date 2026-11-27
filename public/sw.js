// Serviço do aplicativo. Duas funções:
//  1) habilitar a instalação do site como aplicativo. NÃO guarda nada e NÃO intercepta nenhum pedido (o gerenciador de fetch vazio
//     deixa tudo seguir para a rede), então o nível do rio mostrado é sempre o do servidor, nunca uma cópia antiga;
//  2) receber os avisos no celular (push) e abrir o site na cidade certa quando a pessoa toca no aviso.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});

self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (e) { data = { body: event.data ? event.data.text() : '' }; }
  const title = String(data.title || 'Nível Taquari').slice(0, 120);
  event.waitUntil(self.registration.showNotification(title, {
    body: String(data.body || '').slice(0, 300),
    icon: typeof data.icon === 'string' && data.icon.indexOf('/push/') === 0 ? data.icon : '/icon-192.png',
    tag: String(data.tag || 'nivel-taquari').slice(0, 64),
    renotify: true,
    requireInteraction: data.urgent === true,
    vibrate: data.urgent === true ? [400, 150, 400, 150, 800] : [200, 100, 200],
    data: { url: typeof data.url === 'string' && data.url.charAt(0) === '/' ? data.url : '/' }
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '/';
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    for (const c of list) {
      if ('focus' in c) { if ('navigate' in c) c.navigate(url); return c.focus(); }
    }
    return self.clients.openWindow(url);
  }));
});
