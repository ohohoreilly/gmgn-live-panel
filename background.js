// Shows a desktop notification when the content script asks. Nothing else; no network, no data stored.
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!msg || msg.type !== 'gmgn-notify') return;
  chrome.notifications.create({
    type: 'basic',
    iconUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
    title: String(msg.title || 'GMGN').slice(0, 80),
    message: String(msg.body || '').slice(0, 200),
    priority: 2
  });
});
