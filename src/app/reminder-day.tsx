import { useState, useCallback } from 'react';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { getDb } from '@/db/client';
import { remindersOnDay } from '@/reminders';
import { isValidYmd } from '@/warranty';
import { ListPage } from '@/components/Page';
import { formatDate } from '@/components/WarrantyRow';
import { Row } from '@/components/ui';
import { Text, View } from '@/components/themeMotion';
import { TYPE, colors } from '@/theme';

type DayRows = Awaited<ReturnType<typeof remindersOnDay>>;

export default function ReminderDay() {
  const { t, i18n } = useTranslation();
  const { date } = useLocalSearchParams<{ date: string }>();
  const [rows, setRows] = useState<DayRows | null>(null);
  const [failed, setFailed] = useState(false);
  useFocusEffect(useCallback(() => {
    let open = true;
    if (date && isValidYmd(date)) {
      void getDb().then(db => remindersOnDay(db, date)).then(items => {
        if (open) { setRows(items); setFailed(false); }
      }).catch(() => { if (open) setFailed(true); });
    } else setFailed(true);
    return () => { open = false; };
  }, [date]));
  return <ListPage title={t('settings.remindersSection')} lead={date && isValidYmd(date) ? formatDate(date, i18n.language) : ''}
    data={rows ?? []} keyExtractor={row => row.key}
    ListEmptyComponent={<Text style={{ ...TYPE.body, color: colors.ink2 }}>{t(failed ? 'upgrade.refresh' : rows ? 'upgrade.noAlerts' : 'form.loading')}</Text>}
    renderItem={({ item, index }) => <Row separator={index > 0} chevron onPress={() => router.push(`/warranty/key-${item.key}`)}>
      <View style={{ flex: 1, paddingVertical: 12, gap: 6 }}>
        <Text style={{ ...TYPE.headline, color: colors.ink }}>{item.title}</Text>
        <Text style={{ ...TYPE.body, color: colors.ink2 }}>{item.notes.join('\n')}</Text>
      </View>
    </Row>} />;
}
