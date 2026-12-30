import { useState } from 'react';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Text } from '@/components/themeMotion';
import { Page } from '@/components/Page';
import { Button, Input, SectionHeader } from '@/components/ui';
import { portableBackup } from '@/backup';
import { shareText } from '@/dataTools';
import { getDb } from '@/db/client';
import { colors, themed, TYPE } from '@/theme';

export default function MovePhone() {
  const { t } = useTranslation();
  const styles = useStyles();
  const [pw, setPw] = useState('');
  const [repeat, setRepeat] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  async function send() {
    setBusy(true);
    setStatus('');
    try {
      const result = await portableBackup(await getDb(), pw);
      await shareText('warrantly-move-' + Date.now() + '.json', result.text, 'application/json');
      setPw(''); setRepeat('');
      setStatus(t('upgrade.sent', { count: result.count }));
    } catch (e) { setStatus(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }
  return <Page title={t('upgrade.move')} contentContainerStyle={styles.content}>
    <SectionHeader title={t('upgrade.old')} first />
    <Text style={styles.body}>{t('upgrade.how')}</Text>
    <Input secureTextEntry value={pw} editable={!busy} placeholder={t('restore.password')} accessibilityLabel={t('restore.password')} onChangeText={setPw} />
    <Input secureTextEntry value={repeat} editable={!busy} placeholder={t('upgrade.repeat')} accessibilityLabel={t('upgrade.repeat')} onChangeText={setRepeat} />
    <Button title={t('upgrade.create')} disabled={busy || pw.length < 8 || pw !== repeat} busy={busy} onPress={() => void send()} />
    {status ? <Text style={styles.body} accessibilityLiveRegion="polite">{status}</Text> : null}
    <SectionHeader title={t('upgrade.new')} />
    <Button kind="secondary" title={t('upgrade.fromFile')} disabled={busy} onPress={() => router.push('/restore?file=1')} />
    <Button kind="secondary" title={t('backup.restore')} disabled={busy} onPress={() => router.push('/restore')} />
  </Page>;
}
const useStyles = themed(() => ({ content: { gap: 14 }, body: { ...TYPE.body, color: colors.ink } }));
