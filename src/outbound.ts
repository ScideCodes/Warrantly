import { useEffect, useState } from 'react';
import { router } from 'expo-router';
import { deleteDocuments } from '@/documents';

type Receiver = (path: string, reviewed: string) => void;
const sessions = new Map<string, Receiver>();

// Redaction is a separate route. Only the screen that requested the reviewed copy receives it.
export function deliverCopy(token: string, original: string, reviewed: string): boolean {
  const receive = sessions.get(token);
  if (!receive) return false;
  receive(original, reviewed);
  return true;
}
export function useOutbound() {
  const [session] = useState(() => Date.now().toString(36) + Math.random().toString(36).slice(2));
  const [copies, setCopies] = useState<Record<string, string>>({});
  useEffect(() => {
    const temporary: string[] = [];
    sessions.set(session, (path, copy) => {
      temporary.push(copy);
      setCopies(current => ({ ...current, [path]: copy }));
    });
    return () => {
      sessions.delete(session);
      if (temporary.length) deleteDocuments(temporary);
    };
  }, [session]);
  return {
    copies,
    review: (path: string) => router.push({ pathname: '/redact', params: { path, session } }),
    preview: (path: string, title: string) => router.push({ pathname: '/document', params: { path: copies[path] ?? path, title } }),
    choose: <T extends { local_path?: string; filename: string }>(doc: T): T => {
      const copy = doc.local_path && copies[doc.local_path];
      return copy ? { ...doc, local_path: copy, filename: 'redacted-' + doc.filename } : doc;
    },
  };
}
