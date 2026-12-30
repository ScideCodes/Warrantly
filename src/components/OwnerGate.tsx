import { useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { useTranslation } from 'react-i18next';
import { observeActivation, ownerReady } from '@/ownerActivation';
import { verifyOwnerSignIn } from '@/google';
import { colors, TYPE, useTheme } from '@/theme';

export function OwnerGate({ children }: { children: ReactNode }) {
  const ready = useSyncExternalStore(observeActivation, ownerReady, ownerReady);
  return ready ? children : <Activation />;
}

function Activation() {
  const { t } = useTranslation();
  const { dark } = useTheme();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(false);

  async function signIn() {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      await verifyOwnerSignIn();
    } catch (e) {
      setError(e instanceof Error && e.message === t('owner.wrong') ? t('owner.wrong') : t('owner.retry'));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }}>
      <StatusBar style={dark ? 'light' : 'dark'} />
      <ScrollView contentContainerStyle={styles.center}>
        <View style={styles.body}>
          <Image accessible={false} source={require('../../assets/icon.png')} style={styles.icon} />
          <Text style={[TYPE.large, styles.text, { color: colors.ink }]} accessibilityRole="header">{t('owner.title')}</Text>
          <Text style={[TYPE.body, styles.text, { color: colors.ink2 }]}>{t('owner.body')}</Text>
          <Pressable testID="owner-signin" accessibilityRole="button" disabled={busy}
            onPress={signIn} accessibilityState={{ busy, disabled: busy }}
            style={({ pressed }) => [styles.button, { backgroundColor: pressed ? colors.accentDown : colors.accent }]}>
            {busy && <ActivityIndicator color={colors.onAccent} />}
            <Text style={[TYPE.body, styles.text, { fontWeight: '600', color: colors.onAccent }]}>
              {t(busy ? 'owner.checking' : 'owner.signIn')}
            </Text>
          </Pressable>
          {!!error && <Text accessibilityLiveRegion="polite" style={[TYPE.body, styles.text, { color: colors.bad }]}>{error}</Text>}
          <Text style={[TYPE.foot, styles.text, { color: colors.ink2 }]}>{t('owner.hint')}</Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  center: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: 28 },
  body: { width: '100%', maxWidth: 380, gap: 16 },
  icon: { width: 84, height: 84, alignSelf: 'center', borderRadius: 22, marginBottom: 8 },
  text: { textAlign: 'center', flexShrink: 1 },
  button: { minHeight: 52, padding: 14, marginTop: 16, borderRadius: 26, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8 },
});
