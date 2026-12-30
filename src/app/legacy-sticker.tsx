import { useTranslation } from 'react-i18next';
import { Page } from '@/components/Page';
import { Button } from '@/components/ui';
import { router } from 'expo-router';
export default function LegacySticker() {
  const { t } = useTranslation();
  return <Page title={t('sticker.scan')} lead={t('upgrade.legacy')}>
    <Button title={t('home.search')} onPress={() => router.replace('/')} />
  </Page>;
}
