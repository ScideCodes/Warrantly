// The owner's Gmail build (EXPO_PUBLIC_GMAIL_IMPORT=1) takes no over-the-air updates:
// public updates are bundled without Gmail and would remove it.
module.exports = ({ config }) =>
  process.env.EXPO_PUBLIC_GMAIL_IMPORT === '1'
    ? { ...config, updates: { ...config.updates, enabled: false } }
    : config;
