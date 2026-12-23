'use strict';

/**
 * Tiny Win32 helper: keeps the transparent widget at the bottom of the normal window z-order
 * (i.e. "pinned to the desktop") without ever stealing focus.
 */
function createDesktopLayer(logger) {
  const log = logger || console;
  let api = null;

  if (process.platform === 'win32') {
    try {
      const koffi = require('koffi');
      const user32 = koffi.load('user32.dll');
      const SetWindowPos = user32.func('bool __stdcall SetWindowPos(void *hWnd, void *hWndInsertAfter, int X, int Y, int cx, int cy, uint32_t uFlags)');
      let GetWindowLongPtrW = null;
      let SetWindowLongPtrW = null;
      try {
        GetWindowLongPtrW = user32.func('intptr_t __stdcall GetWindowLongPtrW(void *hWnd, int nIndex)');
        SetWindowLongPtrW = user32.func('intptr_t __stdcall SetWindowLongPtrW(void *hWnd, int nIndex, intptr_t dwNewLong)');
      } catch (_) { /* optional */ }
      api = { koffi, SetWindowPos, GetWindowLongPtrW, SetWindowLongPtrW };
    } catch (err) {
      log.warn('[desktop-layer] koffi unavailable:', err.message);
    }
  }

  function hwndOf(win) {
    const buf = win.getNativeWindowHandle();
    if (!buf || buf.length < 4) return null;
    return buf.length >= 8 ? buf.readBigUInt64LE(0) : BigInt(buf.readUInt32LE(0));
  }

  // Mark as a tool window so it never shows up in Alt+Tab.
  function markToolWindow(win) {
    if (!api || !api.GetWindowLongPtrW || !api.SetWindowLongPtrW) return;
    try {
      const hwnd = hwndOf(win);
      const GWL_EXSTYLE = -20;
      const WS_EX_TOOLWINDOW = 0x00000080;
      const WS_EX_APPWINDOW = 0x00040000;
      let ex = Number(api.GetWindowLongPtrW(hwnd, GWL_EXSTYLE));
      ex = (ex | WS_EX_TOOLWINDOW) & ~WS_EX_APPWINDOW;
      api.SetWindowLongPtrW(hwnd, GWL_EXSTYLE, BigInt(ex >>> 0));
    } catch (err) {
      log.warn('[desktop-layer] markToolWindow failed:', err.message);
    }
  }

  // Put the window at the very bottom of the z-order, above wallpaper but below normal apps.
  function pinBottom(win) {
    if (!api || !win || win.isDestroyed()) return false;
    try {
      const hwnd = hwndOf(win);
      const HWND_BOTTOM = 1n;
      const SWP_NOSIZE = 0x0001;
      const SWP_NOMOVE = 0x0002;
      const SWP_NOACTIVATE = 0x0010;
      const SWP_NOOWNERZORDER = 0x0200;
      const SWP_NOSENDCHANGING = 0x0400;
      return Boolean(api.SetWindowPos(hwnd, HWND_BOTTOM, 0, 0, 0, 0,
        SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE | SWP_NOOWNERZORDER | SWP_NOSENDCHANGING));
    } catch (err) {
      log.warn('[desktop-layer] pinBottom failed:', err.message);
      return false;
    }
  }

  return {
    available: Boolean(api),
    markToolWindow,
    pinBottom,
  };
}

module.exports = { createDesktopLayer };
