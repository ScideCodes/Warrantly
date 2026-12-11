import { StyleSheet, View as NativeView } from 'react-native';
import { View } from '@/components/themeMotion';
import { code128 } from '@/barcode';
import { colors, themed } from '@/theme';

// The perforation of a warranty ticket: a dashed line with a half-round notch cut into each end. The notches are
// page-coloured circles, so the ticket around it needs overflow: 'hidden'. `vertical` fills the parent's height.
export function TearLine({ vertical }: { vertical?: boolean }) {
  const styles = useStyles();
  return (
    <View style={vertical ? styles.vertical : styles.horizontal} pointerEvents="none" importantForAccessibility="no-hide-descendants">
      {/* Android draws dashes only on a full border, so a 2dp box is clipped to its top (or left) edge. */}
      <View style={vertical ? styles.clipV : styles.clipH}>
        <View style={[styles.dash, vertical ? styles.dashV : styles.dashH]} />
      </View>
      <View style={[styles.notch, vertical ? styles.top : styles.left]} />
      <View style={[styles.notch, vertical ? styles.bottom : styles.right]} />
    </View>
  );
}

// A scannable Code 128 of the serial number. Drawn as plain views, so no drawing library is needed. Nothing when
// the text cannot be encoded; the number itself is always printed under it by the caller.
export function Barcode({ value, color = colors.ink }: { value: string; color?: string }) {
  const widths = code128(value);
  if (!widths) return null;
  return (
    <NativeView style={{ flexDirection: 'row', alignSelf: 'stretch', height: 52, maxWidth: 270, width: '100%', marginHorizontal: 'auto' }} importantForAccessibility="no-hide-descendants">
      {widths.map((w, i) => <NativeView key={i} style={{ flex: w, backgroundColor: i % 2 ? 'transparent' : color }} />)}
    </NativeView>
  );
}

const useStyles = themed(() => StyleSheet.create({
  horizontal: { height: 18, justifyContent: 'center', alignSelf: 'stretch' },
  vertical: { width: 18, alignItems: 'center', alignSelf: 'stretch' },
  clipH: { height: 1, overflow: 'hidden', marginHorizontal: 14 },
  clipV: { width: 1, overflow: 'hidden', position: 'absolute', top: 12, bottom: 12 },
  dash: { borderWidth: 1, borderStyle: 'dashed', borderColor: colors.line },
  dashH: { height: 4 },
  dashV: { width: 4, position: 'absolute', top: 0, bottom: 0, left: 0 },
  notch: { position: 'absolute', width: 18, height: 18, borderRadius: 9, backgroundColor: colors.bg },
  top: { top: -9 },
  bottom: { bottom: -9 },
  left: { left: -9 },
  right: { right: -9 },
}));
