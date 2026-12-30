import { Text, View } from '@/components/themeMotion';
import { Barcode, TearLine } from '@/components/Ticket';
import { useEffect, useState } from 'react';
import { StyleSheet } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import * as Brightness from 'expo-brightness';
import { Page } from '@/components/Page';
import { Button, RoundButton } from '@/components/ui';
import { showAlert } from '@/components/Dialog';
import { daysLabel, displayName, formatDate, formatMoney } from '@/components/WarrantyRow';
import { getDb } from '@/db/client';
import { getWarranty, listAttachments, type Attachment, type Warranty } from '@/db/repo.ts';
import { openViewer } from '@/docOpen';
import { documentExists } from '@/documents';
import { goBack } from '@/nav';
import { serialEntries } from '@/serialNumbers';
import { colors, TYPE, themed } from '@/theme';
import { daysUntil, todayYmd } from '@/warranty';

// Counter mode: what a shop assistant asks for, large, on a white ticket with the screen at full brightness while
// it is open. The receipt button shows the document labelled as one, else the warranty card, else the first.
export default function Counter() {
  const styles = useStyles();
  const { t, i18n } = useTranslation();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [w, setW] = useState<Warranty | null>(null);
  const [receipt, setReceipt] = useState<Attachment | null>(null);
  const [choices, setChoices] = useState<Attachment[]>([]);
  const [serial, setSerial] = useState(0);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    void Brightness.setBrightnessAsync(1).catch(() => {}); // this screen only; the system level is untouched
    return () => void Brightness.restoreSystemBrightnessAsync().catch(() => {});
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      const db = await getDb();
      const n = Number(id);
      const [found, docs] = await Promise.all([getWarranty(db, n), listAttachments(db, n)]);
      if (!active) return;
      setW(found);
      const available = docs.filter(d => documentExists(d.local_path));
      setChoices(available);
      setReceipt(pickReceipt(available) ?? null); setSerial(0);
    })().catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [id]);

  const close = <RoundButton icon="close" label={t('nav.back')} onPress={goBack} testID="nav-back" />;
  if (!w) return <Page title={t('counter.title')} compact back={false} trailing={close}>{failed && <Text style={styles.note}>{t('counter.failed')}</Text>}</Page>;
  const date = (ymd: string) => formatDate(ymd, i18n.language);
  const days = daysUntil(w.end_date, todayYmd());
  const product = w.product_name ?? displayName(t, w);
  const serials = serialEntries(w);
  const facts = [
    { label: t('warranty.purchaseDate'), value: date(w.purchase_date) },
    { label: t('counter.validUntil'), value: date(w.end_date) },
    w.price !== null && w.currency && { label: t('counter.pricePaid'), value: formatMoney(w.price, w.currency, i18n.language) },
    w.order_number && { label: t('warranty.orderNumber'), value: w.order_number },
  ].filter((f): f is { label: string; value: string } => !!f);

  return (
    <Page title={t('counter.title')} compact back={false} trailing={close}
      footer={receipt
        ? <Button title={receipt.label === 'receipt' ? t('counter.showReceipt') : t(`docLabel.${receipt.label}`) + ' · ' + receipt.filename} icon="document-text-outline" onPress={() => { if (!openViewer({ ...receipt, warranty_id: w.id }, product)) showAlert(t('detail.documentMissing')); }} />
        : <Button title={t('upgrade.addReceipt')} onPress={() => router.replace({ pathname: '/warranty/[id]', params: { id: String(w.id), attach: '1' } })} />}
    >
      {receipt && !choices.some(d => d.label === 'receipt') && <Button kind="secondary" title={t('upgrade.addReceipt')}
        onPress={() => router.replace({ pathname: '/warranty/[id]', params: { id: String(w.id), attach: '1' } })} />}
      {choices.length > 1 && choices.map(d => <Button key={d.id} kind={receipt?.id === d.id ? undefined : 'secondary'} title={t(`docLabel.${d.label}`) + ' · ' + d.filename} onPress={() => setReceipt(d)} />)}
      {serials.length > 1 && serials.map((s,i) => <Button key={i} kind={i === serial ? undefined : 'secondary'} title={(s.label || t('serials.number', { n: i + 1 })) + ' · ' + s.value} onPress={() => setSerial(i)} />)}
      <View style={styles.ticket}>
        <View style={styles.head}>
          <View style={styles.fact}>
            <Text style={styles.product} accessibilityRole="header">{product}</Text>
            <Text style={styles.label}>{t('counter.boughtAt', { store: w.store_name })}</Text>
          </View>
          <View style={styles.facts}>
            {facts.map((f) => (
              <View key={f.label} style={styles.half} accessible>
                <Text style={styles.label}>{f.label}</Text>
                <Text style={styles.value} selectable>{f.value}</Text>
              </View>
            ))}
          </View>
        </View>
        <TearLine />
        <View style={styles.stub}>
          {serials.length > 0 && <Barcode value={serials[serial]?.value ?? serials[0].value} color="#15161b" />}
          {!!serials[serial] && <Text style={styles.serial} selectable>{[serials[serial].label, serials[serial].value].filter(Boolean).join(' · ')}</Text>}
          <Text style={[styles.status, days < 0 && styles.over]}>{(days < 0 ? t('counter.expired') : t('counter.inWarranty', { left: daysLabel(t, days) })).toUpperCase()}</Text>
        </View>
      </View>
    </Page>
  );
}

const ORDER = ['receipt', 'warranty_card'];
function pickReceipt(docs: Attachment[]): Attachment | undefined {
  return [...docs].sort((a, b) => rank(a) - rank(b))[0];
}
const rank = (d: Attachment) => { const i = ORDER.indexOf(d.label); return i < 0 ? ORDER.length : i; };

const useStyles = themed(() => StyleSheet.create({
  // Paper stays white in dark mode, so the text on it stays dark.
  ticket: { backgroundColor: '#fff', borderRadius: 24, overflow: 'hidden', marginTop: 8 },
  head: { padding: 22, gap: 18 },
  fact: { gap: 4 },
  product: { fontSize: 24, lineHeight: 30, fontWeight: '700', letterSpacing: -0.5, color: '#15161b' },
  facts: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 14 },
  half: { width: '50%', gap: 3, paddingRight: 8 },
  label: { ...TYPE.sub, color: '#5a5d68' },
  value: { ...TYPE.headline, color: '#15161b' },
  stub: { alignItems: 'center', gap: 12, paddingHorizontal: 22, paddingTop: 28, paddingBottom: 32 },
  serial: { ...TYPE.headline, letterSpacing: 2, color: '#15161b', textAlign: 'center' },
  status: { ...TYPE.foot, fontWeight: '700', color: '#0b7a5c', textAlign: 'center', marginTop: 8 },
  over: { color: '#c0271c' },
  note: { ...TYPE.sub, color: colors.ink2, textAlign: 'center', paddingVertical: 12 },
}));
