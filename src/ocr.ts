import PdfPages from '../modules/pdf-pages';
import { ocrRows } from './ocrRows.ts';
import { smartRead } from './smartFill.ts';

// ML Kit text recognition on the phone, as printed rows.
export const readImageText = async (uri: string): Promise<string[]> => ocrRows(await PdfPages.recognizeLines(uri));

// What the phone's AI model reads from a receipt's text; empty on phones without it.
export const askAboutReceipt = (text: string, today: string) => smartRead(text, today, (prompt) => PdfPages.askNano(prompt));

// One question to the phone's AI model; null when it has none ready or takes too long.
export async function askNano(prompt: string, timeoutMs = 30000): Promise<string | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([PdfPages.askNano(prompt), new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs); })]);
  } finally {
    clearTimeout(timer);
  }
}
