/**
 * Cross-browser WebExtensions: Firefox (`browser.*`, Promises) and Chromium (`chrome.*`).
 * Firefox may lack `storage.session` on older versions — falls back to `storage.local`.
 */
(function () {
  const root =
    typeof globalThis.browser !== 'undefined' && globalThis.browser.runtime
      ? globalThis.browser
      : globalThis.chrome;

  if (!root || !root.runtime) {
    console.error('[FAExt] WebExtensions API not found');
  }

  function getSessionStorage() {
    try {
      if (root.storage && root.storage.session) {
        return root.storage.session;
      }
    } catch (_) {
      /* ignore */
    }
    return root.storage.local;
  }

  function lastErrorMessage() {
    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.lastError) {
      return chrome.runtime.lastError.message;
    }
    return null;
  }

  globalThis.FAExt = {
    root,
    runtime: root.runtime,
    tabs: root.tabs,
    storageSession: getSessionStorage(),

    /**
     * Promise-based sendMessage (works in Firefox and Chromium).
     */
    sendMessage(message) {
      const rt = root.runtime;
      if (!rt || typeof rt.sendMessage !== 'function') {
        return Promise.reject(new Error('runtime.sendMessage missing'));
      }
      try {
        const maybe = rt.sendMessage(message);
        if (maybe != null && typeof maybe.then === 'function') {
          return maybe;
        }
      } catch (e) {
        return Promise.reject(e);
      }
      return new Promise((resolve, reject) => {
        try {
          rt.sendMessage(message, (response) => {
            const err = lastErrorMessage();
            if (err) {
              reject(new Error(err));
              return;
            }
            resolve(response);
          });
        } catch (e) {
          reject(e);
        }
      });
    },
  };
})();
