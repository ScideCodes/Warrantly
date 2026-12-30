import { duplicatePairs } from '@/duplicates';
import { listWarranties, listArchived } from '@/db/repo';
import { showAlert } from '@/components/Dialog';
import ChoicePills from '@/components/ChoicePills';
import PriceField from '@/components/PriceField';
import { getDefaultCurrency } from '@/settings';
import { getLocales } from 'expo-localization';
import SerialNumbersEditor from '@/components/SerialNumbersEditor';
import { serialFields, validSerialEntries } from '@/serialNumbers';
import { takeScannedSerial } from '@/serial';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Pressable, Text, View } from '@/components/themeMotion';
import { Page } from '@/components/Page';
import { Button, Group, Input, Row, SectionHeader, Switch } from '@/components/ui';
import { SheetBody, SheetFrame } from '@/components/Sheet';
import { useDatePicker } from '@/components/DatePicker';
import AppIcon from '@/components/Icon';
import { getDb } from '@/db/client';
import { getInboxItem, type InboxItem } from '@/db/features';
import { saveReviewedImport } from '@/db/importReview';
import { correctedChoices, formatSourceText, reviewDraft, reviewValid, sourceExcerpt, type ReviewDraft, type ReviewProduct } from '@/importReview';
import { forgetChoices, readChoices, rememberChoices } from '@/importChoices';
import { formatDate } from '@/components/WarrantyRow';
import { todayYmd } from '@/warranty';
import { colors, TYPE, themed } from '@/theme';
import { readImportDocument } from '@/documents';
import { cancelIndex } from '@/docIndex';
import { askAboutReceipt } from '@/ocr';

const localCurrency = () => getDefaultCurrency() || (getLocales()[0]?.currencyCode ?? 'EUR');

export default function ImportReview() {
  const { inbox } = useLocalSearchParams<{ inbox: string }>();
  const { t, i18n } = useTranslation();
  const styles = useStyles();
  const [item, setItem] = useState<InboxItem | null>(null);
  const [draft, setDraft] = useState<ReviewDraft | null>(null);
  const [baseline, setBaseline] = useState<ReviewDraft | null>(null);
  const [suggestion, setSuggestion] = useState<ReviewDraft | null>(null);
  const [remember, setRemember] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [sourceModal, setSourceModal] = useState<{ value: string; label: string; mode: 'excerpt' | 'full' } | null>(null);
  const saving = useRef(false);
  const readAs = useRef('');
  const scanTarget = useRef<{ product: number; serial: number } | null>(null);
  useFocusEffect(useCallback(() => {
    const serial = takeScannedSerial();
    const target = scanTarget.current;
    scanTarget.current = null;
    if (serial && target) setDraft(d => d && ({ ...d, products: d.products.map((p, index) => index === target.product
      ? { ...p, serials: (p.serials ?? [{ label: '', value: '' }]).map((entry, i) => i === target.serial ? { ...entry, value: serial } : entry) }
      : p) }));
  }, []));
  const { pickDate, datePicker } = useDatePicker();
  useEffect(() => {
    let active = true;
    void getDb().then(db => getInboxItem(db, Number(inbox))).then(async found => {
      if (!active) return;
      if (!found) { setError(i18n.t('importReview.gone')); return; }
      if (!found.text.trim()) {
        try {
          cancelIndex(); // Give the foreground import priority over background document indexing.
          found.text = await readImportDocument(found.local_path, () => !active);
          if (!active) return;
          await (await getDb()).runAsync('UPDATE inbox SET text = ? WHERE id = ?', [found.text, found.id]);
        } catch { if (active) setError(i18n.t('importReview.readFailed')); }
      }
      if (!active) return;
      const initial = reviewDraft(found.text, todayYmd());
      readAs.current = initial.store;
      const choices = readChoices(initial.store);
      const rules = reviewDraft(found.text, todayYmd(), choices);
      setItem(found);
      setDraft(rules);
      setBaseline(rules);
      setSuggestion(null);
      // A late model answer can only be applied by tapping a specific suggestion.
      void askAboutReceipt(found.text, todayYmd()).then(smart => {
        if (active && !saving.current && Object.keys(smart).length) setSuggestion(reviewDraft(found.text, todayYmd(), choices, smart));
      }).catch(() => {});
    }).catch(() => { if (active) setError(i18n.t('importReview.loadFailed')); });
    return () => { active = false; };
  }, [inbox, attempt, i18n]);
  const update = (index: number, patch: Partial<ReviewProduct>) => setDraft(d => d && ({ ...d, products: d.products.map((p, i) => i === index ? { ...p, ...patch } : p) }));
  function showSource(value: string, label: string) {
    setSourceModal({ value, label, mode: 'excerpt' });
  }
  async function save(confirmed = false) {
    if (!draft || !item || saving.current || !reviewValid(draft)) return;
    saving.current = true; setBusy(true); setError(null);
    try {
      const db = await getDb();
      if (!confirmed) {
        const existing = [...await listWarranties(db, 'complete'), ...await listWarranties(db, 'needs_input'), ...await listArchived(db)];
        const candidates = draft.products.filter(p => p.selected).map((p, i) => ({ id: -(i + 1), product_name: p.name, store_name: draft.store, purchase_date: draft.date, order_number: draft.order || null, ...serialFields({ serial_numbers: JSON.stringify(p.serials ?? []) }), coverage: p.coverage ?? null, bundle_id: null, status: 'complete' }));
        const matches = duplicatePairs([...existing, ...candidates], new Set(), true);
        if (matches.length) {
          saving.current = false; setBusy(false);
          showAlert(t('duplicateImport.title'), t('duplicateImport.body', { products: [...new Set(matches.map(p => (p.a.id > 0 ? p.a : p.b).product_name))].join(', ') }), [
            { text: t('detail.cancel'), style: 'cancel' },
            { text: t('duplicateImport.save'), onPress: () => void save(true) },
          ]);
          return;
        }
      }
      await saveReviewedImport(db, item.id, draft);
      // Corrections are optional convenience. Failure here must never invite a second import.
      if (remember) { try { rememberChoices(readAs.current, correctedChoices(draft.products)); } catch { /* records already saved */ } }
      router.dismissTo('/'); // replace would stack a second tab group over the old one
    } catch (e) {
      setError(e instanceof Error ? e.message : t('importReview.saveFailed'));
      saving.current = false; setBusy(false);
    }
  }
  const count = draft?.products.filter(p => p.selected).length ?? 0;
  const sourceButton = (value: string, label: string) => (
    <Pressable
      onPress={() => showSource(value, label)}
      accessibilityRole="button"
      accessibilityLabel={`${t('importReview.source')}: ${label}`}
      style={styles.source}
    >
      <Text style={styles.link}>{t('importReview.source')}</Text>
    </Pressable>
  );
  return <>
    <Page title={t('importReview.title')} lead={t('importReview.lead')}
      footer={draft ? <Button testID="review-save" title={t('importReview.save', { count })} onPress={() => void save()} busy={busy} disabled={!reviewValid(draft) || busy || (!!item?.replacement_key && draft.products.length > 1 && !draft.products[draft.replacementIndex ?? -1]?.selected)} /> : undefined}>
      {!draft ? <View style={styles.status}>{error ? <><Text style={styles.error}>{error}</Text><Button kind="secondary" title={t('home.retry')} onPress={() => { setError(null); setAttempt(a => a + 1); }} /></> : <ActivityIndicator color={colors.ink2} />}</View> : <>
        <Button kind="secondary" title={t('importReview.preview')} onPress={() => router.push({ pathname: '/document', params: { path: item!.local_path, title: item!.filename } })} />
        <SectionHeader title={t('importReview.purchase')} />
        <Group style={styles.group}>
          <View style={styles.field}><View style={styles.heading}><Text style={styles.label}>{t('form.store')}</Text>{sourceButton(draft.store, t('form.store'))}</View><Input testID="review-store" accessibilityLabel={t('form.store')} value={draft.store} placeholder={t('importReview.required')} onChangeText={store => setDraft(d => d && ({ ...d, store }))} editable={!busy} /></View>
          <View style={styles.field}><View style={styles.heading}><Text style={styles.label}>{t('form.purchaseDate')}</Text>{sourceButton(draft.date, t('form.purchaseDate'))}</View><Button testID="review-date" kind="secondary" title={draft.date ? formatDate(draft.date, i18n.language) : t('importReview.chooseDate')} disabled={busy} onPress={() => pickDate({ title: t('form.purchaseDate'), value: draft.date || todayYmd(), onPick: date => setDraft(d => d && ({ ...d, date })) })} /></View>
          <View style={styles.field}><Text style={styles.label}>{t('form.orderNumber')}</Text><Input accessibilityLabel={t('form.orderNumber')} value={draft.order} onChangeText={order => setDraft(d => d && ({ ...d, order }))} editable={!busy} /></View>
        </Group>
        <ChoicePills disabled={busy} options={(['receipt', 'warranty_card', 'other'] as const).map(label => ({
          key: label, label: t(`docLabel.${label}`), selected: label === draft.label,
          onPress: () => setDraft(d => d && ({ ...d, label })),
        }))} />
        {suggestion && (['store', 'date', 'order'] as const).map(k => suggestion[k] && suggestion[k] !== draft[k] && baseline?.[k] === draft[k] ?
          <View key={k}>{sourceButton(suggestion[k], suggestion[k])}
          <Button kind="secondary" disabled={busy} title={t('upgrade.suggest', { value: suggestion[k] })} onPress={() => setDraft(d => d && ({ ...d, [k]: suggestion[k] }))} /></View> : null)}
        {item?.replacement_key && <Text style={styles.hint}>{t('upgrade.choosePart')}</Text>}
        {draft.products.length > 1 && <Text style={styles.hint}>{t('upgrade.bundleInfo')}</Text>}
        <SectionHeader title={t('importReview.products')} />
        {draft.products.map((product, index) => <Group key={index} style={styles.product}>
          <Row onPress={() => !busy && update(index, { selected: !product.selected })} accessibilityRole="checkbox" accessibilityState={{ checked: product.selected }} accessibilityLabel={product.name || t('importReview.product', { n: index + 1 })}>
            <AppIcon name={product.selected ? 'checkbox' : 'square-outline'} size={24} color={product.selected ? colors.tint : colors.ink2} />
            <Text style={styles.label}>{t('importReview.product', { n: index + 1 })}</Text>
          </Row>
          {product.selected && <View style={styles.productFields}>
            {item?.replacement_key && draft.products.length > 1 && <Button kind="secondary" title={t(draft.replacementIndex === index ? 'upgrade.chosen' : 'upgrade.choosePart')} disabled={busy}
              onPress={() => setDraft(d => d && ({ ...d, replacementIndex: index }))} />}
            {suggestion && draft.products.length === 1 && suggestion.products.length === 1 && (['name','price','months','serials'] as const).map(key => {
              const next = suggestion.products[0];
              const value = key === 'serials' ? next.serials?.[0]?.value : key === 'price' && next.price ? `${next.price} ${next.currency}` : next[key];
              if (!value || product.checkPrice && key === 'price' || JSON.stringify(next[key]) === JSON.stringify(product[key]) ||
                JSON.stringify(baseline?.products[0]?.[key]) !== JSON.stringify(product[key]) || (key === 'price' && product.currency !== baseline?.products[0]?.currency)) return null;
              return <View key={key}>{sourceButton(String(value), String(value))}
                <Button kind="secondary" title={t('upgrade.suggest', { value: String(value) })} disabled={busy}
                onPress={() => update(index, key === 'price' ? { price: next.price, currency: next.currency } : { [key]: next[key] })} /></View>;
            })}
            {product.remembered && <Text style={styles.hint}>{t('importReview.remembered')}</Text>}
            <View style={styles.heading}><Text style={styles.label}>{t('form.product')}</Text>{sourceButton(product.original, t('form.product'))}</View>
            <Input testID={`review-product-${index}`} accessibilityLabel={`${t('form.product')} ${index + 1}`} value={product.name} placeholder={t('importReview.required')} onChangeText={name => update(index, { name })} editable={!busy} />
            <View style={styles.heading}><Text style={styles.label}>{t('importReview.months')}</Text>{sourceButton(product.original || product.months, t('importReview.months'))}</View>
            <Input testID={`review-months-${index}`} accessibilityLabel={`${t('importReview.months')} ${index + 1}`} keyboardType="number-pad" value={product.months} placeholder={t('importReview.enterMonths')} onChangeText={months => update(index, { months })} editable={!busy} />
            <View style={styles.heading}><Text style={styles.label}>{t('form.startDate')}</Text>{sourceButton(product.start || draft.date, t('form.startDate'))}</View>
            <Button kind="secondary" disabled={busy} title={product.start ? formatDate(product.start, i18n.language) : t('upgrade.sameDate')}
              onPress={() => pickDate({ title: t('form.startDate'), value: product.start || draft.date || todayYmd(), onPick: start => update(index, { start }) })} />
            {product.start ? <Button kind="secondary" disabled={busy} title={t('upgrade.sameDate')} onPress={() => update(index, { start: '' })} /> : null}
            {product.checkPrice && !product.price && <Text style={styles.hint}>{t('upgrade.checkPrice')}</Text>}
            <PriceField amount={product.price ?? ''} currency={product.currency ?? localCurrency()} disabled={busy}
              onAmount={price => update(index, { price, currency: product.currency ?? localCurrency() })} onCurrency={currency => update(index, { currency })} />
            <View style={styles.field}>
              <Text style={styles.label}>{t('form.coverage')}</Text>
              <ChoicePills disabled={busy} options={([null, 'store', 'extended'] as const).map(coverage => ({
                key: String(coverage), label: t(`coverageShort.${coverage ?? 'standard'}`), selected: (product.coverage ?? null) === coverage,
                onPress: () => update(index, { coverage }),
              }))} />
            </View>
            <SerialNumbersEditor entries={product.serials ?? [{ label: '', value: '' }]} onChange={serials => update(index, { serials })}
              disabled={busy} showErrors={!validSerialEntries(product.serials ?? [])}
              onScan={serial => { scanTarget.current = { product: index, serial }; router.push('/scan-serial'); }} />
            {(!product.name.trim() || !/^(?:[1-9]|[1-9]\d|1[01]\d|120)$/.test(product.months)) && <Text style={styles.hint}>{t('importReview.checkMissing')}</Text>}
          </View>}
        </Group>)}
        <Button kind="secondary" title={t('importReview.add')} disabled={busy || draft.products.length >= 100} onPress={() => setDraft(d => d && ({ ...d, products: [...d.products, { original: '', name: '', months: '', selected: true }] }))} />
        <Group style={styles.remember}><Text style={styles.flex}>{t('importReview.remember')}</Text><Switch value={remember} onValueChange={setRemember} disabled={busy} accessibilityLabel={t('importReview.remember')} /></Group>
        <Text style={styles.hint}>{t('importReview.local')}</Text>
        <Button kind="secondary" title={t('importReview.forget')} disabled={busy} onPress={() => { forgetChoices(readAs.current); setRemember(false); }} />
        {!reviewValid(draft) && <Text style={styles.hint}>{t('importReview.requiredHint')}</Text>}
        {error && <Text style={styles.error}>{error}</Text>}
      </>}
    </Page>
    <SheetFrame
      open={sourceModal !== null}
      onClose={() => setSourceModal(null)}
      title={`${t('importReview.source')}${sourceModal?.label ? ` · ${sourceModal.label}` : ''}`}
    >
      <SheetBody>
        {item?.text ? (
          <View style={styles.sourceContainer}>
            <View style={styles.segmented}>
              <Pressable
                onPress={() => setSourceModal(m => m && ({ ...m, mode: 'excerpt' }))}
                style={[styles.segment, sourceModal?.mode === 'excerpt' && styles.segmentActive]}
                accessibilityRole="tab"
                accessibilityState={{ selected: sourceModal?.mode === 'excerpt' }}
              >
                <Text style={[styles.segmentText, sourceModal?.mode === 'excerpt' && styles.segmentTextActive]}>
                  {t('importReview.excerpt')}
                </Text>
              </Pressable>
              <Pressable
                onPress={() => setSourceModal(m => m && ({ ...m, mode: 'full' }))}
                style={[styles.segment, sourceModal?.mode === 'full' && styles.segmentActive]}
                accessibilityRole="tab"
                accessibilityState={{ selected: sourceModal?.mode === 'full' }}
              >
                <Text style={[styles.segmentText, sourceModal?.mode === 'full' && styles.segmentTextActive]}>
                  {t('importReview.fullText')}
                </Text>
              </Pressable>
            </View>

            {sourceModal?.mode === 'excerpt' && sourceModal.value.trim() ? (
              <View style={styles.matchPill}>
                <AppIcon name="search-outline" size={14} color={colors.tint} />
                <Text style={styles.matchText} numberOfLines={1}>
                  {sourceModal.value.trim()}
                </Text>
              </View>
            ) : null}

            <View style={styles.readerCard}>
              <Text selectable style={styles.readerText}>
                {sourceModal?.mode === 'excerpt'
                  ? (sourceExcerpt(item.text, sourceModal.value) ?? formatSourceText(item.text))
                  : formatSourceText(item.text)}
              </Text>
            </View>
          </View>
        ) : (
          <Text style={styles.evidence}>{t('importReview.noText')}</Text>
        )}
      </SheetBody>
    </SheetFrame>
    {datePicker}
  </>;
}
const useStyles = themed(() => StyleSheet.create({
  group: { padding: 16, gap: 16 }, field: { gap: 6 }, heading: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  label: { ...TYPE.body, color: colors.ink, flexShrink: 1 }, hint: { ...TYPE.foot, color: colors.ink2, marginVertical: 10 },
  source: { minHeight: 44, justifyContent: 'center' }, link: { ...TYPE.foot, color: colors.link }, product: { marginBottom: 12 },
  productFields: { paddingHorizontal: 16, paddingBottom: 16, gap: 8 }, remember: { marginTop: 20, padding: 16, flexDirection: 'row', alignItems: 'center', gap: 12 },
  flex: { ...TYPE.body, color: colors.ink, flex: 1 }, evidence: { ...TYPE.body, color: colors.ink, padding: 8 }, error: { ...TYPE.sub, color: colors.bad, marginVertical: 12 }, status: { padding: 20, gap: 12 },
  sourceContainer: { gap: 12, paddingBottom: 8 },
  segmented: { flexDirection: 'row', backgroundColor: colors.card, borderRadius: 14, padding: 3, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  segment: { flex: 1, paddingVertical: 8, alignItems: 'center', justifyContent: 'center', borderRadius: 11 },
  segmentActive: { backgroundColor: colors.tintSoft },
  segmentText: { ...TYPE.foot, color: colors.ink2, fontWeight: '500' },
  segmentTextActive: { color: colors.tint, fontWeight: '600' },
  matchPill: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: colors.tintSoft, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 12, alignSelf: 'flex-start' },
  matchText: { ...TYPE.foot, color: colors.tint, fontWeight: '500' },
  readerCard: { backgroundColor: colors.card, borderRadius: 20, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, padding: 16, minHeight: 120 },
  readerText: { ...TYPE.body, color: colors.ink, lineHeight: 22 },
}));
