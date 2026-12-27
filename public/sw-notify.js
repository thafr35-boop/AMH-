/* AMH Call & Debt Reminder Notification Click Handler */
self.addEventListener('notificationclick', function (event) {
  var notification = event.notification;
  var data = (notification && notification.data) || {};
  if (notification && typeof notification.close === 'function') {
    notification.close();
  }

  var phone = data && data.partyPhone ? String(data.partyPhone).replace(/[^0-9+]/g, '') : '';
  if (event.action === 'call' && phone) {
    event.waitUntil(self.clients.openWindow('tel:' + phone));
    return;
  }

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (clientList) {
      for (var i = 0; i < clientList.length; i++) {
        var client = clientList[i];
        if (client && 'focus' in client) {
          if (data && data.partyId && typeof client.postMessage === 'function') {
            client.postMessage({
              type: 'AMH_OPEN_CUSTOMER_REMINDER',
              detail: {
                partyId: data.partyId,
                partyPhone: data.partyPhone || '',
                reminderId: data.reminderId || '',
                reminderKind: data.reminderKind || 'call',
              },
            });
          }
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow('/');
      }
      return undefined;
    })
  );
});
