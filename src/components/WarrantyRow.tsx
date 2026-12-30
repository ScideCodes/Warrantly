import { memo } from 'react';
import { Text, View } from '@/components/themeMotion';
import AppIcon from '@/components/Icon';
import { router, type Href } from 'expo-router';
import type { TFunction } from 'i18next';
import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { Warranty } from '@/db/repo.ts';
import { colors, TYPE, themed } from '@/theme';
import { TearLine } from '@/components/Ticket';
import { Row, TILE } from '@/components/ui';
import type { Density } from '@/settings';
import { ago, daysUntil, shortName, todayYmd, urgency } from '@/warranty';
import { dateFormat } from '@/calendar';

export function daysLabel(t: TFunction, daysLeft: number): string {
  if (daysLeft < 0) return t('warranty.expiredAgo', { count: -daysLeft });
  return daysLeft === 0 ? t('warranty.expiresToday') : t('warranty.daysLeft', { count: daysLeft });
}

export function lengthLabel(t: TFunction, w: Warranty): string {
  const months = t('warranty.months', { count: w.warranty_months });
  return w.length_is_suggested ? t('warranty.suggested', { value: months }) : months;
}

export function agoLabel(t: TFunction, ymd: string, today: string): string {
  const { unit, count } = ago(ymd, today);
  return unit === 'days' && count === 0 ? t('warranty.today') : t(`warranty.ago_${unit}`, { count });
}

// Imported names get shortened for the list; names the user typed or confirmed are shown as typed.
export function displayName(t: TFunction, w: Warranty): string {
  if (!w.product_name) return t('warranty.unknownProduct');
  if (w.origin === 'manual' || w.origin === 'scan' || w.status === 'complete') return w.product_name;
  return shortName(w.product_name);
}

// Keep the existing public helper while sharing precision rules with the price editor.
export { formatMoney } from '@/money';

export function formatDate(ymd: string, language: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  return dateFormat(language, { year: 'numeric', month: 'short', day: 'numeric' }).format(new Date(y, m - 1, d)).replace(/\s+/g, '\u00A0');
}

// One ticket for a warranty everywhere (home, attention list, other covers on the detail screen): name, store and
// end date, a bar for the fraction of the full term left, then a perforation and a stub with the days.
// Colour only backs up what the stub says. `to` overrides where a tap goes (the attention list opens the
// resolve form directly). `density` compact drops the bar. `selecting` turns a tap into select/deselect.
export const WarrantyRow = memo(function WarrantyRow({ warranty: w, parts, to, style, density = 'comfortable', selecting, selected, onToggle, onLongPress }: {
  warranty: Warranty; parts?: number; to?: Href; style?: StyleProp<ViewStyle>; density?: Density;
  selecting?: boolean; selected?: boolean; onToggle?: (id: number) => void; onLongPress?: (id: number) => void;
}) {
  const styles = useStyles();
  const { t, i18n } = useTranslation();
  const days = daysUntil(w.end_date, todayYmd());
  const tone = urgencyColor(days);
  const product = [parts && parts > 1 ? t('upgrade.parts', { count: parts }) : '', displayName(t, w)].filter(Boolean).join(' · ');
  const left = daysLabel(t, days);
  const date = formatDate(w.end_date, i18n.language);
  const store = w.coverage ? `${w.store_name} · ${t(`coverage.${w.coverage}`)}` : w.store_name;
  const compact = density === 'compact';
  return (
    <Row
      onPress={selecting ? () => onToggle?.(w.id) : () => router.push(to ?? `/warranty/${w.id}`)}
      // Keep the handler present after bulk mode starts: removing it while a finger is down makes
      // Pressability treat release as another tap and immediately toggle the selected item back off.
      onLongPress={onLongPress ? () => { if (!selecting) onLongPress(w.id); } : undefined}
      accessibilityRole={selecting ? 'checkbox' : 'button'}
      accessibilityLabel={`${product}, ${left}, ${store}, ${t(days < 0 ? 'warranty.endedOn' : 'warranty.endsOn', { date })}`}
      accessibilityState={selecting ? { checked: !!selected } : undefined}
      selected={selecting && selected}
      style={[styles.ticket, compact && styles.ticketCompact, style]}
    >
      <View style={styles.body}>
        {selecting && (
          <View style={[styles.check, selected && styles.checkOn]} importantForAccessibility="no-hide-descendants">
            {selected && <AppIcon name="checkmark" size={15} color={colors.onAccent} />}
          </View>
        )}
        <View style={styles.text}>
          <View style={styles.nameLine}>
            {!!w.favorite && (
              <View accessible accessibilityLabel={t('row.pinned')}>
                <AppIcon name="star" size={13} color={colors.warn} />
              </View>
            )}
            <Text style={styles.title} numberOfLines={compact ? 1 : 2}>{product}</Text>
          </View>
          <Text style={styles.meta} numberOfLines={compact ? 1 : 2}>{store ? `${store} · ${date}` : date}</Text>
          {!compact && (
            <View style={styles.track}>
              <View style={[styles.fill, { width: `${days < 0 ? 0 : Math.max(5, Math.min(100, Math.round(100 * days / Math.max(1, daysUntil(w.end_date, w.warranty_start_date)))))}%`, backgroundColor: tone }]} />
            </View>
          )}
        </View>
      </View>
      <TearLine vertical />
      <View style={styles.stub}>
        <Text style={[styles.days, { color: tone }]} numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.3}>{days === 0 ? t('upgrade.today') : Math.abs(days)}</Text>
        <Text style={[styles.unit, { color: tone }]} numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.3}>{days === 0 ? '' : t(days < 0 ? 'warranty.stubAgo' : 'warranty.stubDays', { count: Math.abs(days) })}</Text>
      </View>
    </Row>
  );
});

// The colour that backs up a days-left figure.
export function urgencyColor(days: number): string {
  const level = urgency(days);
  return level === 'soon' ? colors.bad : level === 'warning' ? colors.warn : level === 'expired' ? colors.ink2 : colors.tint;
}

// Tile colours per category, from the reference's tile palette (which colour goes with which category is Warrantly's).
export const CATEGORY_TILE: Record<string, string> = {
  electronics: TILE.blue,
  computers: TILE.indigo,
  phones: TILE.green,
  appliances: TILE.orange,
  home: TILE.teal,
  tools: TILE.grey,
  vehicles: TILE.purple,
  other: TILE.cyan,
};

const useStyles = themed(() => StyleSheet.create({
  ticket: { alignItems: 'stretch', gap: 0, minHeight: 92, paddingVertical: 0, paddingHorizontal: 0, borderRadius: 16, overflow: 'hidden', backgroundColor: colors.card },
  ticketCompact: { minHeight: 72 },
  body: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 12, paddingLeft: 16, paddingRight: 6, paddingVertical: 12 },
  check: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, borderColor: colors.ink2, alignItems: 'center', justifyContent: 'center' },
  checkOn: { backgroundColor: colors.tint, borderColor: colors.tint },
  text: { flex: 1, minWidth: 0, gap: 5 },
  nameLine: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  title: { fontSize: 15, lineHeight: 20, fontWeight: '600', color: colors.ink, flexShrink: 1 },
  meta: { ...TYPE.cap, color: colors.ink2 },
  track: { height: 5, borderRadius: 3, backgroundColor: colors.line, marginTop: 3, overflow: 'hidden' },
  fill: { height: 5, borderRadius: 3 },
  stub: { width: 70, alignItems: 'center', justifyContent: 'center', paddingRight: 4 },
  days: { fontSize: 26, lineHeight: 32, fontWeight: '700', includeFontPadding: false },
  unit: { fontSize: 11, lineHeight: 14, fontWeight: '600' },
}));
