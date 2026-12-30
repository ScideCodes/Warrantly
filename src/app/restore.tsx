import { Text, View } from '@/components/themeMotion';
import { useEffect, useState } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { ActivityIndicator, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { listBackups, PORTABLE_LIMIT, type RecoverySource, type RecoveryCounts, PasswordNeededError, restoreBackup, type BackupStep } from '@/backup';
import { backupStepText } from '@/backupSteps';
import { WrongPasswordError } from '@/backup/format.ts';
import { getDb } from '@/db/client';
import { rescheduleReminders } from '@/reminders';
import { Page } from '@/components/Page';
import { showAlert } from '@/components/Dialog';
import { Button, Group, Input } from '@/components/ui';
import { appLanguage } from '@/i18n';
import { applyTheme, colors, TYPE, themed } from '@/theme';

import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import { clearRecent, getSetting, getUsername, setUsername } from '@/settings';
import { updateWidget } from '@/widget';

// Never replace the live database until the selected snapshot has passed a read-only check.
export default function Restore() {
  const styles = useStyles();
  const { t, i18n } = useTranslation();
  const local = useLocalSearchParams<{ file?: string }>().file === '1';
  const [points, setPoints] = useState<{ id: string; createdTime: string }[]>([]);
  const [source, setSource] = useState<RecoverySource | null>(null);
  const [account, setAccount] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(!local);
  const [step, setStep] = useState<BackupStep | null>(null);
  const [counts, setCounts] = useState<RecoveryCounts | null>(null);
  const [done, setDone] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (local) return;
    let active = true;
    listBackups().then(items => {
      if (!active) return;
      setAccount(getSetting('backup_account'));
      setPoints(items);
      if (!items.length) setMessage(t('restore.none'));
    }).catch(e => { if (active) setMessage(String(e)); }).finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [local, attempt, t]);
  function select(src: RecoverySource, label: string) {
    setSource(src);
    setName(label);
    setCounts(null);
    setMessage('');
  }
  async function pick() {
    setBusy(true);
    try {
      const picked = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true, type: ['application/json', 'application/octet-stream', 'text/plain'] });
      if (picked.canceled) return;
      const file = new File(picked.assets[0].uri);
      if (file.size > PORTABLE_LIMIT) throw new Error(t('upgrade.tooLarge'));
      select({ portable: await file.text() }, picked.assets[0].name);
    } catch (e) { setMessage(String(e)); }
    finally { setBusy(false); }
  }
  async function check(inspect: boolean, partial = false) {
    if (!source || busy) return;
    setBusy(true);
    setStep(null);
    setMessage('');
    try {
      const db = await getDb();
      if (!local && (!account || getSetting('backup_account') !== account)) throw new Error(t('upgrade.accountChanged'));
      const missing = await restoreBackup(db, source, password || null, setStep, { inspect, partial, counts: setCounts });
      if (inspect || (missing && !partial)) return;
      clearRecent();
      setDone(true);
      setSource(null);
      setPassword('');
      if (getUsername() === null) setUsername('');
      applyTheme();
      await i18n.changeLanguage(appLanguage());
      const status = await rescheduleReminders(db).catch(() => 'denied');
      if (status === 'denied') setMessage(t('upgrade.denied'));
      await updateWidget(db).catch(() => {});
    } catch (e) {
      setMessage(e instanceof PasswordNeededError ? t('restore.needPassword') : e instanceof WrongPasswordError ? t('restore.wrong') : String(e));
    } finally { setBusy(false); }
  }
  function confirm() {
    const partial = !!counts?.missing.length;
    showAlert(t('restore.confirmTitle'), [t('restore.confirmBody', { date: name }), partial ? t('upgrade.partialWarning') : ''].join(' '), [
      { text: t('restore.cancel'), style: 'cancel' },
      { text: t('restore.confirm'), style: 'destructive', onPress: () => void check(false, partial) },
    ]);
  }
  return <Page title={t('restore.title')} contentContainerStyle={styles.content}>
    {!done && (local ? <Button title={t('upgrade.fromFile')} disabled={busy} onPress={() => void pick()} /> : <>
      <Text style={styles.body}>{account}</Text>
      {points.map(point => {
        const date = new Date(point.createdTime).toLocaleString(i18n.language);
        return <Button key={point.id} disabled={busy} kind={source === point.id ? undefined : 'secondary'} title={date} onPress={() => select(point.id, date)} />;
      })}
      {!points.length && !busy && <Button kind="secondary" title={t('home.retry')} onPress={() => { setBusy(true); setMessage(''); retry(n => n + 1); }} />}
    </>)}
    {!done && source && <>
      <Text style={styles.title}>{name}</Text>
      <Group style={styles.panel}>
        <Text style={styles.label} nativeID="restore-pw">{t('restore.password')}</Text>
        <Input testID="restore-password" value={password} editable={!busy} onChangeText={v => { setPassword(v); setCounts(null); }} secureTextEntry autoCapitalize="none" accessibilityLabelledBy="restore-pw" />
        <Text style={styles.hint}>{t('restore.passwordHint')}</Text>
      </Group>
      <Button testID="check-transfer" kind="secondary" title={t('upgrade.inspect')} disabled={busy} onPress={() => void check(true)} />
    </>}
    {busy && <View style={styles.row}><ActivityIndicator color={colors.tint} /><Text style={styles.hint}>{step ? backupStepText(t, step) : t('restore.working')}</Text></View>}
    {counts && <>
      <Text style={styles.title}>{t('upgrade.inventory', { tickets: counts.tickets, docs: counts.verified, total: counts.total, reminders: counts.reminders })}</Text>
      {!!counts.missing.length && <Text style={styles.error}>{t('upgrade.partialWarning') + '\n' + counts.missing.slice(0, 8).join('\n')}</Text>}
      {!done && <Button testID="apply-transfer" title={t(counts.missing.length ? 'upgrade.partial' : 'restore.button')} disabled={busy} onPress={confirm} />}
      {done && <>
        <Text style={styles.body}>{t('upgrade.checkMove')}</Text>
        {counts.sample && <Button testID="sample-pdf" kind="secondary" title={t('upgrade.sample')} onPress={() => router.push({ pathname: '/document', params: { path: counts.sample!, title: t('upgrade.sample') } })} />}
        <Button testID="finish-transfer" title={t('upgrade.finish')} onPress={() => router.dismissTo('/')} />
      </>}
    </>}
    {message ? <Text style={styles.error} accessibilityLiveRegion="polite">{message}</Text> : null}
  </Page>;
}

const useStyles = themed(() => StyleSheet.create({
  content: { gap: 16 },
  row: { flexDirection: 'row', gap: 12, alignItems: 'center', paddingHorizontal: 4 },
  title: { ...TYPE.headline, color: colors.ink, paddingHorizontal: 4 },
  body: { ...TYPE.body, color: colors.ink2, paddingHorizontal: 4 },
  panel: { paddingVertical: 12, paddingHorizontal: 16, gap: 10 },
  label: { ...TYPE.foot, color: colors.ink2 },
  hint: { ...TYPE.foot, color: colors.ink2 },
  error: { ...TYPE.foot, color: colors.bad, paddingHorizontal: 4 },
}));
