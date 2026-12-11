import { Pressable, Text, View } from '@/components/themeMotion';
import { createContext, useEffect, useState } from 'react';
import { Keyboard, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import type { BottomTabBarProps } from 'expo-router/tabs';
import AppIcon, { type IconName } from '@/components/Icon';
import { colors, themed } from '@/theme';

// Room a tab page keeps free at the bottom for the dock floating over it (bar 68 + 14 gap + some air).
export const DOCK_SPACE = 92;
// Tab pages start their on-focus reload after the 150 ms tab slide, so its re-render does not land mid-slide.
export const AFTER_SLIDE_MS = 180;
// Set on the tab pages: Page adds DOCK_SPACE at the bottom and shows no back button.
export const InDock = createContext(false);
// The Add tab's form calls this when it is done (saved), instead of going back.
export const FormDone = createContext<(() => void) | null>(null);

// The bar of the three main pages: Tickets, Scan (the Add page), Settings.
export function Dock({ state, emitter, navigateToTab }: BottomTabBarProps) {
  const styles = useStyles();
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const current = state.routes[state.index]?.name;
  // The custom dock ignores tabBarHideOnKeyboard, so it hides itself instead of covering inputs.
  const [keyboard, setKeyboard] = useState(false);
  useEffect(() => {
    const subs = [Keyboard.addListener('keyboardDidShow', () => setKeyboard(true)), Keyboard.addListener('keyboardDidHide', () => setKeyboard(false))];
    return () => subs.forEach((s) => s.remove());
  }, []);
  if (keyboard) return null;
  const press = (name: string) => {
    const route = state.routes.find((r) => r.name === name);
    if (!route) return;
    const event = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
    if (current !== name && !event.defaultPrevented) navigateToTab(route.key);
  };
  const tab = (name: string, icon: IconName, label: string, testID: string, spoken = label) => {
    const on = current === name;
    const color = on ? colors.onAccent : colors.ink2;
    return (
      <Pressable testID={testID} pressScale={0.96} style={[styles.tab, on && styles.tabOn]} onPress={() => press(name)} accessibilityRole="tab" accessibilityLabel={spoken} accessibilityState={{ selected: on }}>
        <AppIcon name={icon} size={22} color={color} />
        <Text style={[styles.label, { color }]} numberOfLines={1} maxFontSizeMultiplier={1.3}>{label}</Text>
      </Pressable>
    );
  };
  return (
    <View style={[styles.wrap, { paddingBottom: insets.bottom + 14 }]} pointerEvents="box-none">
      <View style={styles.bar} accessibilityRole="tablist">
        {tab('index', 'home-outline', t('nav.tickets'), 'tab-list')}
        {tab('add', 'scan-outline', t('nav.scan'), 'tab-add', t('home.addLong'))}
        {tab('settings', 'options-outline', t('settings.title'), 'tab-settings')}
      </View>
    </View>
  );
}

const useStyles = themed(() => StyleSheet.create({
  wrap: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 20, paddingTop: 6, backgroundColor: colors.bg },
  // The tabs sit 8 dp inside the bar on every side (7 + the border), so their round ends follow its ends: 26 + 8 = 34.
  bar: { flexDirection: 'row', gap: 4, height: 68, width: '100%', maxWidth: 420, alignSelf: 'center', padding: 7, borderRadius: 34, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.card },
  tab: { flex: 1, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center', gap: 2 },
  tabOn: { backgroundColor: colors.accent },
  label: { fontSize: 11, lineHeight: 14, fontWeight: '700', maxWidth: '100%' },
}));
