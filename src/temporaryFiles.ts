import { Directory, File, Paths } from 'expo-file-system';

const exportsDir = 'warrantly-share';
const day = 86_400_000;

export function temporaryFile(name: string) {
  const dir = new Directory(Paths.cache, exportsDir);
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  return new File(dir, name);
}

// The recipient may still be reading a shared URI after the share sheet closes.
// Expire files on a subsequent cold start. A wipe removes them immediately.
export function cleanTemporaryFiles(wipe = false, now = Date.now()) {
  const expire = (file: File) => {
    if (wipe || (file.modificationTime ?? now) < now - day) file.delete();
  };
  function expireContents(dir: Directory) {
    for (const entry of dir.list()) {
      if (entry instanceof File) expire(entry);
      else expireContents(entry);
    }
    if (!dir.list().length) dir.delete();
  }
  if (Paths.cache.exists) {
    for (const entry of Paths.cache.list()) {
      if (entry instanceof File && /^warrantly[-.].*\.(json|pdf|zip|csv)$/i.test(entry.name)) expire(entry);
    }
  }
  for (const name of [exportsDir, 'pdf-pages', 'pdf-thumbs', 'pdf-text', 'DocumentPicker', 'Print']) {
    const dir = new Directory(Paths.cache, name);
    if (!dir.exists) continue;
    if (wipe) dir.delete();
    else for (const entry of dir.list()) {
      if (entry instanceof File) expire(entry);
      else expireContents(entry);
    }
  }
  const docs = new Directory(Paths.document, 'attachments');
  if (!wipe && docs.exists) for (const entry of docs.list()) {
    if (entry instanceof File && /^reviewed-\d+-[a-z0-9]+\.pdf$/.test(entry.name)) expire(entry);
  }
}
