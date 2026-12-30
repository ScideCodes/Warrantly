// A public update must never replace the owner-only bundle.
module.exports = ({ config }) => {
  if (process.env.EXPO_PUBLIC_GMAIL_IMPORT !== '1') return config;
  if (!/^[a-f0-9]{64}$/.test(process.env.EXPO_PUBLIC_OWNER_SHA256 ?? '')) {
    throw new Error('Set EXPO_PUBLIC_OWNER_SHA256 for an owner-only Gmail build.');
  }
  return { ...config, updates: { ...config.updates, enabled: false } };
};
