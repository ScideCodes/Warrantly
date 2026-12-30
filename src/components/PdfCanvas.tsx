import { forwardRef, useEffect, useImperativeHandle, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Image, Pressable, Text, StyleSheet, View } from 'react-native';
import { GestureDetector, GestureHandlerRootView, usePanGesture, usePinchGesture, useSimultaneousGestures } from 'react-native-gesture-handler';
import Animated, { cancelAnimation, scrollTo, useAnimatedReaction, useAnimatedRef, useAnimatedStyle, useSharedValue, withDecay } from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';
import { useTranslation } from 'react-i18next';
import PdfPages, { type PdfPage } from '../../modules/pdf-pages';
import { bound, MAX_ZOOM, MIN_ZOOM, maxPdfScroll, zoomPosition } from '@/pdfViewport';
import { reduceMotion } from '@/components/themeMotion';

function PageImage({ item, index, source, pixels, width, label }: {
  item: PdfPage; index: number; source: string; pixels: number; width: number; label: string;
}) {
  const { t } = useTranslation();
  const [uri, setUri] = useState<string | null>(item.uri);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (item.uri) return;
    let active = true;
    void PdfPages.renderViewPage(source, pixels, index).then(value => {
      if (active) setUri(value);
    }).catch(() => { if (active) setUri(null); });
    return () => { active = false; };
  }, [source, pixels, index, item.uri, retry]);
  const style = [styles.page, { width, height: width * item.height / item.width }];
  if (uri === null) return <Pressable style={style} accessibilityRole="button" onPress={() => { setUri(''); setRetry(n => n + 1); }}><Text>{t('home.retry')}</Text></Pressable>;
  return uri ? <Image source={{ uri }} style={style} accessibilityLabel={label} /> : <View style={style}><ActivityIndicator /></View>;
}

export type PdfCanvasHandle = { zoomTo: (scale: number) => void };

// Pages stay at their fit-width layout and remain virtualized. Only the viewport
// transform and native scroll offset move per frame, entirely on the UI thread.
export const PdfCanvas = forwardRef<PdfCanvasHandle, { pages: PdfPage[]; source: string; pixels: number; width: number; onZoom: (scale: number) => void }>(function PdfCanvas({ pages, source, pixels, width, onZoom }, ref) {
  const { t } = useTranslation();
  const [height, setHeight] = useState(1);
  const list = useAnimatedRef<FlatList<PdfPage>>();
  const layouts = useMemo(() => {
    let offset = 0;
    const result = [];
    for (const [index, page] of pages.entries()) {
      const length = width * page.height / page.width + 8;
      const layout = { index, offset, length };
      offset += length;
      result.push(layout);
    }
    return result;
  }, [pages, width]);
  const last = layouts.at(-1);
  const contentHeight = last ? last.offset + last.length : 0;
  const scale = useSharedValue(1);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const pinching = useSharedValue(false);
  const startScale = useSharedValue(1);
  const anchorX = useSharedValue(0);
  const anchorY = useSharedValue(0);
  const panX = useSharedValue(0);
  const panY = useSharedValue(0);
  const singleFingerPan = useSharedValue(false);
  const reduced = reduceMotion();

  useEffect(() => () => cancelAnimation(y), [y]);
  useEffect(() => {
    scheduleOnUI(() => {
      'worklet';
      cancelAnimation(y);
      y.set(bound(y.value, 0, maxPdfScroll(contentHeight, height, scale.value)));
    });
  }, [contentHeight, height, scale, y]);

  useAnimatedReaction(() => y.value, (offset) => scrollTo(list, 0, offset, false));
  const transform = useAnimatedStyle(() => ({
    transform: [{ translateX: x.value }, { scale: scale.value }],
  }));

  useImperativeHandle(ref, () => ({
    zoomTo(next) {
      scheduleOnUI(() => {
        'worklet';
        cancelAnimation(y);
        const position = zoomPosition(scale.value, next, x.value, y.value, width / 2, height / 2, width, height, contentHeight);
        scale.set(position.scale);
        x.set(position.x);
        y.set(position.y);
        scheduleOnRN(onZoom, position.scale);
      });
    },
  }), [contentHeight, height, onZoom, scale, width, x, y]);

  const pinch = usePinchGesture({
    onActivate: (event) => {
      'worklet';
      cancelAnimation(y);
      pinching.set(true);
      startScale.set(scale.value);
      anchorX.set((event.focalX - x.value) / scale.value);
      anchorY.set(y.value + event.focalY / scale.value);
    },
    onUpdate: (event) => {
      'worklet';
      const next = bound(startScale.value * event.scale, MIN_ZOOM, MAX_ZOOM);
      scale.set(next);
      x.set(bound(event.focalX - anchorX.value * next, width * (1 - next), 0));
      y.set(bound(anchorY.value - event.focalY / next, 0, maxPdfScroll(contentHeight, height, next)));
    },
    onFinalize: () => {
      'worklet';
      pinching.set(false);
      scheduleOnRN(onZoom, scale.value);
    },
  });
  const pan = usePanGesture({
    minDistance: 4,
    averageTouches: true,
    onActivate: () => {
      'worklet';
      cancelAnimation(y);
      panX.set(x.value);
      panY.set(y.value);
      singleFingerPan.set(false);
    },
    onUpdate: (event) => {
      'worklet';
      if (pinching.value || event.numberOfPointers !== 1) {
        singleFingerPan.set(false);
        // Rebase while two fingers are down so lifting one never jumps the page.
        panX.set(x.value - event.translationX);
        panY.set(y.value + event.translationY / scale.value);
        return;
      }
      singleFingerPan.set(true);
      x.set(bound(panX.value + event.translationX, width * (1 - scale.value), 0));
      y.set(bound(panY.value - event.translationY / scale.value, 0, maxPdfScroll(contentHeight, height, scale.value)));
    },
    onDeactivate: (event) => {
      'worklet';
      if (singleFingerPan.value && !pinching.value && !reduced) {
        y.set(withDecay({ velocity: -event.velocityY / scale.value, clamp: [0, maxPdfScroll(contentHeight, height, scale.value)] }));
      }
    },
  });
  const gesture = useSimultaneousGestures(pan, pinch);

  return (
    <GestureHandlerRootView style={styles.fill} onLayout={(event) => setHeight(Math.max(1, event.nativeEvent.layout.height))}>
      <GestureDetector gesture={gesture}>
        <View style={styles.viewport} collapsable={false} testID="pdf-canvas" accessible accessibilityRole="adjustable" accessibilityLabel={t('viewer.title')}
          accessibilityActions={[{ name: 'increment', label: t('viewer.scrollDown') }, { name: 'decrement', label: t('viewer.scrollUp') }]}
          onAccessibilityAction={(event) => {
            const direction = event.nativeEvent.actionName === 'increment' ? 1 : -1;
            y.set(bound(y.value + direction * height / scale.value, 0, maxPdfScroll(contentHeight, height, scale.value)));
          }}>
          <Animated.View style={[styles.fill, { width, transformOrigin: 'top left' }, transform]}>
            <Animated.FlatList
              ref={list}
              data={pages}
              scrollEnabled={false}
              removeClippedSubviews={false}
              keyExtractor={(_, index) => String(index)}
              getItemLayout={(_, index) => layouts[index]}
              initialNumToRender={2}
              windowSize={3}
              // This spare native scroll range exposes the bottom of the last
              // page when scaled. Gesture bounds prevent showing the blank area.
              ListFooterComponent={<View style={{ height }} />}
              renderItem={({ item, index }) => <PageImage item={item} index={index} source={source} pixels={pixels} width={width} label={t('viewer.page', { page: index + 1, count: pages.length })} />}
            />
          </Animated.View>
        </View>
      </GestureDetector>
    </GestureHandlerRootView>
  );
});

const styles = StyleSheet.create({
  fill: { flex: 1 },
  viewport: { flex: 1, overflow: 'hidden' },
  page: { marginBottom: 8, backgroundColor: '#fff' },
});
