// Gmail import needs the restricted gmail.readonly scope, which public apps may use only after a yearly
// CASA security assessment. So it is only in the owner's own build, made with EXPO_PUBLIC_GMAIL_IMPORT=1.
// Public builds and updates never set it, and then no sign-in asks for Gmail.

export function isGmailImportEnabled(): boolean {
  return process.env.EXPO_PUBLIC_GMAIL_IMPORT === '1';
}

export function useGmailImport(): boolean {
  return isGmailImportEnabled();
}
