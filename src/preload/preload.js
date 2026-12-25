'use strict';

const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, callback) {
  if (typeof callback !== 'function') return () => {};
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('hibi', {
  getState: () => ipcRenderer.invoke('state:get'),
  appInfo: () => ipcRenderer.invoke('app:info'),

  addNote: (note) => ipcRenderer.invoke('notes:add', note),
  updateNote: (id, patch) => ipcRenderer.invoke('notes:update', { id, patch }),
  deleteNote: (id) => ipcRenderer.invoke('notes:delete', { id }),
  restoreNote: (note, index) => ipcRenderer.invoke('notes:restore', { note, index }),
  completeOccurrence: (id, date) => ipcRenderer.invoke('notes:complete', { id, date }),
  uncompleteOccurrence: (id, date) => ipcRenderer.invoke('notes:uncomplete', { id, date }),

  updateSettings: (patch) => ipcRenderer.invoke('settings:update', patch),
  syncStatus: () => ipcRenderer.invoke('sync:status'),
  syncToggle: (enable, cloudDir) => ipcRenderer.invoke('sync:toggle', Boolean(enable), cloudDir || null),
  syncNow: () => ipcRenderer.invoke('sync:now'),

  addStock: (name, expiry) => ipcRenderer.invoke('stock:add', { name, expiry: expiry || null }),
  setStockExpiry: (id, expiry) => ipcRenderer.invoke('stock:expiry', { id, expiry: expiry || null }),
  renameStock: (id, name) => ipcRenderer.invoke('stock:rename', { id, name }),
  adjustStock: (id, delta) => ipcRenderer.invoke('stock:adjust', { id, delta }),
  removeStock: (id) => ipcRenderer.invoke('stock:remove', { id }),
  restoreStock: (item, index) => ipcRenderer.invoke('stock:restore', { item, index }),
  addShopping: (name) => ipcRenderer.invoke('shopping:add', { name }),
  removeShopping: (id) => ipcRenderer.invoke('shopping:remove', { id }),
  addAiTask: (text) => ipcRenderer.invoke('ai:add', { text }),
  removeAiTask: (id) => ipcRenderer.invoke('ai:remove', { id }),
  mailConfigGet: () => ipcRenderer.invoke('mail:config:get'),
  mailConfigSet: (cfg) => ipcRenderer.invoke('mail:config:set', cfg),
  mailConfigClear: () => ipcRenderer.invoke('mail:config:clear'),
  sendShoppingMail: () => ipcRenderer.invoke('mail:send-shopping'),
  sendTestMail: () => ipcRenderer.invoke('mail:test'),

  speak: (text, lang, voice) => ipcRenderer.invoke('tts:speak', { text, lang, voice: voice || null }),
  ttsStatus: () => ipcRenderer.invoke('tts:status'),
  getWeather: (opts) => ipcRenderer.invoke('weather:get', opts || {}),

  transcribe: (wav, lang) => ipcRenderer.invoke('voice:transcribe', { wav, lang }),
  voiceStatus: () => ipcRenderer.invoke('voice:status'),

  hideWindow: () => ipcRenderer.send('window:hide'),
  resizeWindow: (width, height) => ipcRenderer.send('window:resize', { width, height }),
  startWindowDrag: () => ipcRenderer.send('window:drag-start'),
  dragWindow: (dx, dy) => ipcRenderer.send('window:drag-move', { dx, dy }),
  endWindowDrag: () => ipcRenderer.send('window:drag-end'),
  resetWindowPosition: () => ipcRenderer.send('window:reset-position'),
  quitApp: () => ipcRenderer.send('app:quit'),

  onSettingsChanged: (cb) => subscribe('settings:changed', cb),
  onDataChanged: (cb) => subscribe('data:changed', cb),
  onOpenSettings: (cb) => subscribe('ui:open-settings', cb),
  onMorningBrief: (cb) => subscribe('ui:morning-brief', cb),
});
