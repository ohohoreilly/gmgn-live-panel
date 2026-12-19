// Shows a desktop notification when the content script asks, and opens the settings page from the toolbar icon. No network, no data stored.
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!msg || msg.type !== 'gmgn-notify') return;
  chrome.notifications.create({
    type: 'basic',
    iconUrl: 'icons/icon128.png',
    title: String(msg.title || 'GMGN').slice(0, 80),
    message: String(msg.body || '').slice(0, 200),
    priority: 2
  });
});

// Clicking the toolbar icon opens the settings page.
chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());
