// Sora ships one file per weight, so a weight is chosen by family name; Android would otherwise fake bold.
const FAMILY: Record<string, string> = { '500': 'Sora_500Medium', '600': 'Sora_600SemiBold', '700': 'Sora_700Bold', '800': 'Sora_700Bold', '900': 'Sora_700Bold', bold: 'Sora_700Bold' };

export function fontFor(style: { fontFamily?: string; fontWeight?: string | number } | null | undefined) {
  if (style?.fontFamily) return undefined;
  return { fontFamily: FAMILY[String(style?.fontWeight)] ?? 'Sora_400Regular', fontWeight: 'normal' as const };
}
