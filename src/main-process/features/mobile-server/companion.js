'use strict';

// Switches the phone companion server on and off while the app runs.
const QRCode = require('qrcode');
const { createMobileServer } = require('./server');

const OFF = Object.freeze({
  listening: false,
  port: 7823,
  host: '127.0.0.1',
  allowLan: false,
  authRequired: true,
  urls: [],
  clientCount: 0,
  error: null
});

function createMobileCompanion(options) {
  let server = null;
  const getStatus = () => (server ? server.getStatus() : { ...OFF });

  function close() {
    server?.close();
    server = null;
  }

  return {
    // Without allowLan the server decides from SCORPION_MOBILE_ALLOW_LAN.
    start(overrides = {}) {
      close();
      server = createMobileServer({ ...options, ...overrides });
    },
    close,
    getStatus,
    broadcast: (channel, data) => server?.broadcast(channel, data),
    // The address for the phone's camera; null when there is none to reach.
    async getPairing() {
      const { listening, urls } = getStatus();
      const url = (urls.find((u) => !u.virtual) || urls[0])?.url;
      if (!listening || !url) return null;
      return { url, qr: await QRCode.toDataURL(url, { width: 400, margin: 2 }) };
    }
  };
}

module.exports = { createMobileCompanion };
