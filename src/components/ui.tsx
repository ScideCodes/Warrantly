import { Pressable, Text, TextInput, View, reduceMotion, useThemeTransition } from '@/components/themeMotion';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import AppIcon, { type IconName } from '@/components/Icon';
import {
  ActivityIndicator,
  Animated,
  Easing,
  Pressable as NativePressable,
  StyleSheet,
  useWindowDimensions,
  type PressableProps,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  type ViewProps,
  type ViewStyle,
  type LayoutRectangle,
} from 'react-native';
import Reanimated from 'react-native-reanimated';
import { colors, CONTROL_H, EASE, FIELD_RADIUS, RADIUS, ROW_H, ROW_PAD, ROW_X, PRESS_DELAY, SEP_ICON, SPRING, TYPE, themed } from '@/theme';
import { segmentedLayout } from '@/segmentedLayout';
import { springAt, type SpringConfig } from '@/spring';

// The bencepc.hu controls as React Native components. Values and their sources: docs/visual-reference.md.
export type { IconName } from '@/components/Icon';
const ease = Easing.bezier(...EASE);

// Shared accessibility preference also controls theme colour transitions.
export { reduceMotion } from '@/components/themeMotion';

// The colour a control takes on what it sits on: white on the page, a grey step inside a card or a sheet.
export const Surface = createContext<'card' | 'card2' | 'sheetGroup' | 'sheetField'>('card');

// A native-driver spring that keeps the velocity of the spring it interrupts. React Native restarts a retargeted
// spring from rest, so a sheet closed while still rising stopped dead and fell back; Apple's springs carry their
// velocity into the new target (WWDC23 "Animate with springs"), so it curves round instead. The velocity comes from
// the same closed form the UI thread runs (src/spring.ts); JS only touches the value when a target changes.
// `from` and `velocity` describe the start when no spring of ours is running (first use, after stopSpring).
type Run = { from: number; to: number; v: number; at: number; c: SpringConfig };
const runs = new WeakMap<Animated.Value, Run>();
export function springTo(value: Animated.Value, to: number, c: SpringConfig, o: { from?: number; velocity?: number; done?: () => void; rest?: { restDisplacementThreshold: number; restSpeedThreshold: number } } = {}): void {
  const run = runs.get(value);
  const now = Date.now();
  const s = run ? springAt(run.c, run.from, run.to, run.v, (now - run.at) / 1000) : { x: o.from ?? to, v: o.velocity ?? 0 };
  runs.set(value, { from: s.x, to, v: s.v, at: now, c });
  value.stopAnimation(); // otherwise React Native seeds the new spring with the old one's starting velocity
  Animated.spring(value, { toValue: to, velocity: s.v, useNativeDriver: true, ...c, ...o.rest }).start(({ finished }) => finished && o.done?.());
}
// Stops the value where it is and forgets its spring: for a drag or setValue taking over.
export function stopSpring(value: Animated.Value, done?: (at: number) => void): void {
  runs.delete(value);
  value.stopAnimation(done);
}

type ButtonKind = 'prominent' | 'secondary' | 'destructive';
// Pill buttons: accent for the main action, a flat surface for the rest.
export function Button({
  title,
  onPress,
  kind = 'prominent',
  icon,
  disabled,
  busy,
  style,
  testID,
  accessibilityLabel,
}: {
  title: string;
  onPress: () => void;
  kind?: ButtonKind;
  icon?: IconName;
  disabled?: boolean;
  busy?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  accessibilityLabel?: string;
}) {
  const styles = useStyles();
  const surface = useContext(Surface);
  const prominent = kind === 'prominent';
  const ink = disabled ? colors.ink2 : prominent ? colors.onAccent : kind === 'destructive' ? colors.bad : colors.ink;
  return (
    <Pressable
      unstable_pressDelay={PRESS_DELAY}
      pressScale={0.98}
      testID={testID}
      onPress={onPress}
      disabled={disabled || busy}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: disabled ? colors.fill : prominent ? (pressed ? colors.accentDown : colors.accent) : colors[surface] },
        pressed && !prominent && { opacity: 0.7 },
        busy && styles.disabled,
        style,
      ]}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled: !!(disabled || busy), busy: !!busy }}
    >
      {busy ? <ActivityIndicator size="small" color={ink} /> : icon ? <AppIcon name={icon} size={20} color={ink} /> : null}
      <Text style={[styles.buttonText, { color: ink }]}>{title}</Text>
    </Pressable>
  );
}

// Round 44dp button for page headers, bars and sheet toolbars.
export function RoundButton({ icon, label, onPress, size = 20, color = colors.ink, testID, disabled, selected }: { icon: IconName; label: string; onPress: () => void; size?: number; color?: string; testID?: string; disabled?: boolean; selected?: boolean }) {
  const styles = useStyles();
  const surface = useContext(Surface);
  return (
    <Pressable
      pressScale={0.94}
      testID={testID}
      onPress={onPress}
      disabled={disabled}
      hitSlop={4}
      style={({ pressed }) => [styles.round, { backgroundColor: colors[surface] }, pressed && { opacity: 0.7 }, disabled && { opacity: 0.4 }]}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled, selected }}
    >
      <AppIcon name={icon} size={size} color={color} />
    </Pressable>
  );
}

// Section header above a group: Prominent title, primary label colour, 20 above and 6 below.
export function SectionHeader({ title, first, trailing }: { title: string; first?: boolean; trailing?: ReactNode }) {
  const styles = useStyles();
  return (
    <View style={[styles.sectionHead, first && { marginTop: 8 }]}>
      <Text style={styles.sectionTitle} accessibilityRole="header">
        {title}
      </Text>
      {trailing}
    </View>
  );
}

// A grouped card: flat, rounded, clips its rows. In a sheet the dark card is one step lighter.
export function Group({ children, style, inSheet, ...rest }: ViewProps & { inSheet?: boolean }) {
  const styles = useStyles();
  return (
    <Surface.Provider value={inSheet ? 'sheetField' : 'card2'}>
      <View {...rest} style={[styles.group, inSheet && { backgroundColor: colors.sheetGroup }, style]}>
        {children}
      </View>
    </Surface.Provider>
  );
}

// The row press: --press at once, fading back over .3 s on the ease-out.
function usePressOpacity() {
  const v = useState(() => new Animated.Value(0))[0];
  return {
    opacity: v,
    onPressIn: () => {
      v.stopAnimation();
      v.setValue(1);
    },
    onPressOut: () => Animated.timing(v, { toValue: 0, duration: reduceMotion() ? 0 : 300, easing: ease, useNativeDriver: true }).start(),
  };
}

// One row in a group: 46 minimum, 11/16 padding, Body text. `separator` draws the 1px line above it, inset 16
// at both ends (or from 59 after an icon tile). `chevron` marks rows that open something.
export function Row({
  children,
  onPress,
  onLongPress,
  separator,
  iconInset,
  chevron,
  selected,
  style,
  accessibilityRole = 'button',
  accessibilityLabel,
  accessibilityState,
  testID,
  disabled,
}: {
  children: ReactNode;
  onPress?: () => void;
  onLongPress?: () => void;
  separator?: boolean;
  iconInset?: boolean;
  chevron?: boolean;
  selected?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityRole?: PressableProps['accessibilityRole'];
  accessibilityLabel?: string;
  accessibilityState?: PressableProps['accessibilityState'];
  testID?: string;
  disabled?: boolean;
}) {
  const styles = useStyles();
  const press = usePressOpacity();
  const body = (
    <>
      {separator && <View style={[styles.separator, { left: iconInset ? SEP_ICON : ROW_X }]} />}
      {children}
      {chevron && <Chevron />}
    </>
  );
  if (!onPress) return <View style={[styles.row, selected && styles.rowSelected, style]}>{body}</View>;
  return (
    <NativePressable
      testID={testID}
      onPress={onPress}
      onLongPress={onLongPress}
      onPressIn={press.onPressIn}
      onPressOut={press.onPressOut}
      unstable_pressDelay={PRESS_DELAY}
      disabled={disabled}
      style={[styles.row, selected && styles.rowSelected, disabled && styles.disabled, style]}
      accessibilityRole={accessibilityRole}
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ selected, disabled, ...accessibilityState }}
    >
      {/* Animate only a non-interactive overlay. Driving the touch surface's background with both
          Animated and theme CSS transitions made row holds and nested document buttons flash. */}
      <Animated.View pointerEvents="none" accessible={false} importantForAccessibility="no-hide-descendants"
        style={[StyleSheet.absoluteFill, { backgroundColor: colors.press, opacity: press.opacity }]} />
      {body}
    </NativePressable>
  );
}

export function Chevron() {
  const styles = useStyles();
  return <AppIcon name="chevron-forward" size={14} color={colors.chevron} style={styles.chevron} />;
}

// A row's leading icon: a plain accent glyph.
export function IconTile({ name }: { name: IconName; color?: string }) {
  const styles = useStyles();
  return (
    <View style={styles.tile} importantForAccessibility="no-hide-descendants">
      <AppIcon name={name} size={22} color={colors.tint} />
    </View>
  );
}
// Colour names the settings rows pass in; the glyphs themselves are all accent now.
export const TILE = { blue: '#007aff', orange: '#ff9500', green: '#34c759', grey: '#8e8e93', purple: '#af52de', teal: '#30b0c7', yellow: '#ffcc00', indigo: '#5856d6', cyan: '#5ac8fa', red: '#ff3b30' } as const;

// Text field: 44 tall, 9/12 padding, 14 radius, filled with --card-2; focus draws a 2dp tint ring.
export function Input({ style, inSheet, ...props }: TextInputProps & { inSheet?: boolean }) {
  const styles = useStyles();
  const [focused, setFocused] = useState(false);
  return (
    <TextInput
      placeholderTextColor={colors.ink2}
      selectionColor={colors.tint}
      {...props}
      onFocus={(e) => {
        setFocused(true);
        props.onFocus?.(e);
      }}
      onBlur={(e) => {
        setFocused(false);
        props.onBlur?.(e);
      }}
      style={[styles.input, inSheet && { backgroundColor: colors.sheetField }, focused && styles.inputFocus, style]}
    />
  );
}
// A function, not a constant: it reads the live palette (a constant would keep the colours from start-up).
export const inputStyle = (): TextStyle => ({ minHeight: 48, paddingVertical: 9, paddingHorizontal: 14, borderRadius: FIELD_RADIUS, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.card, color: colors.ink, ...TYPE.body });

// iOS 27 switch: 64 x 28 track, 38 x 24 white knob 2dp in, 22dp travel on the spring; drawn in a 44dp hit area.
export function Switch({ value, onValueChange, accessibilityLabel, disabled, testID }: { testID?: string; value: boolean; onValueChange: (v: boolean) => void; accessibilityLabel?: string; disabled?: boolean }) {
  const styles = useStyles();
  const knob = useState(() => new Animated.Value(value ? 1 : 0))[0];
  const track = useState(() => new Animated.Value(value ? 1 : 0))[0];
  useEffect(() => {
    if (reduceMotion()) {
      knob.setValue(value ? 1 : 0);
      track.setValue(value ? 1 : 0);
      return;
    }
    Animated.spring(knob, { toValue: value ? 1 : 0, useNativeDriver: true, ...SPRING }).start();
    Animated.timing(track, { toValue: value ? 1 : 0, duration: 250, easing: ease, useNativeDriver: false }).start();
  }, [value, knob, track]);
  return (
    <Pressable
      testID={testID}
      onPress={() => onValueChange(!value)}
      disabled={disabled}
      style={[styles.switchHit, disabled && styles.disabled]}
      accessibilityRole="switch"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ checked: value, disabled }}
    >
      <Animated.View style={[styles.switchTrack, { backgroundColor: track.interpolate({ inputRange: [0, 1], outputRange: [colors.switchOff, colors.switchOn] }) }]}>
        <Animated.View style={[styles.switchKnob, { transform: [{ translateX: knob.interpolate({ inputRange: [0, 1], outputRange: [0, 20] }) }] }]} />
      </Animated.View>
    </Pressable>
  );
}

// Stable touch targets with a separate selection lens; whole options reflow at large text sizes.
export function Segmented<K extends string>({ options, value, onChange, large }: { options: { key: K; label: string; icon?: IconName }[]; value: K; onChange: (k: K) => void; large?: boolean }) {
  const styles = useStyles();
  const transition = useThemeTransition();
  const { fontScale } = useWindowDimensions();
  const [width, setWidth] = useState(0);
  const [rects, setRects] = useState<Record<string, LayoutRectangle>>({});
  // Each label's own width, laid out bold off screen: the letter-count estimate stacks short labels
  // on narrow phones. Keyed by label so a language switch re-measures.
  const [textWidths, setTextWidths] = useState<Record<string, number>>({});
  const labels = options.map((o) => o.label);
  const measured = labels.every((l) => textWidths[`${fontScale}:${l}`] !== undefined)
    ? Math.max(...labels.map((l) => textWidths[`${fontScale}:${l}`] ?? 0)) : undefined;
  const { columns, optionWidth, icons } = segmentedLayout(width, fontScale, labels, large, measured);
  const selected = rects[value];
  // Only the decorative lens moves; touch targets, text and the grid stay still.
  // Recreate the lens when text/width reflows so resizing never sweeps over the UI.
  const layoutKey = `${width}:${fontScale}:${columns}:${large}`;
  return (
    <View style={[styles.seg, large && styles.segLarge]} accessibilityRole="radiogroup" onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      {selected && (
        <Reanimated.View key={layoutKey} pointerEvents="none" accessible={false} importantForAccessibility="no-hide-descendants"
          testID="segmented-selection"
          style={[styles.segLens, large && styles.segLensLarge, {
            width: selected.width, height: selected.height,
            transform: [{ translateX: selected.x }, { translateY: selected.y }],
            transitionProperty: ['transform', 'backgroundColor'],
            transitionDuration: transition.transitionDuration === '0ms' ? '0ms' : '180ms',
            transitionTimingFunction: 'ease-out',
          }]} />
      )}
      <View pointerEvents="none" accessible={false} importantForAccessibility="no-hide-descendants" style={styles.segMeasure}>
        {labels.map((l) => (
          <Text key={l} style={[styles.segText, { fontWeight: '600', flexShrink: 0 }]}
            onLayout={(e) => {
              const w = e.nativeEvent.layout.width;
              const k = `${fontScale}:${l}`;
              setTextWidths((prev) => (prev[k] === w ? prev : { ...prev, [k]: w }));
            }}>{l}</Text>
        ))}
      </View>
      {options.map((o) => {
        const on = o.key === value;
        return (
          <NativePressable
            key={o.key}
            onPress={() => { if (!on) onChange(o.key); }}
            unstable_pressDelay={PRESS_DELAY}
            onLayout={(event) => {
              const rect = event.nativeEvent.layout;
              setRects((previous) => {
                const old = previous[o.key];
                return old && old.x === rect.x && old.y === rect.y && old.width === rect.width && old.height === rect.height
                  ? previous : { ...previous, [o.key]: rect };
              });
            }}
            style={({ pressed }) => [styles.segOption, large && styles.segOptionLarge, optionWidth !== undefined && { flex: 0, width: optionWidth }, columns < options.length && { minHeight: 44 }, pressed && { opacity: 0.72 }, !selected && on && styles.segOn]}
            accessibilityRole="radio"
            testID={`choice-${o.key}`}
            accessibilityLabel={o.label}
            accessibilityState={{ checked: on }}
          >
            {o.icon && icons && <AppIcon name={o.icon} size={17} color={on ? colors.bg : colors.ink} />}
            <Text style={[styles.segText, on && { fontWeight: '600', color: colors.bg }]} numberOfLines={1}>
              {o.label}
            </Text>
          </NativePressable>
        );
      })}
    </View>
  );
}

const useStyles = themed(() => StyleSheet.create({
  disabled: { opacity: 0.45 },
  button: { minHeight: 52, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 12, paddingHorizontal: 16, borderRadius: 26 },
  buttonText: { ...TYPE.button, textAlign: 'center', flexShrink: 1 },
  round: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  sectionHead: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', gap: 8, marginTop: 24, marginBottom: 8, paddingHorizontal: 4 },
  sectionTitle: { ...TYPE.section, color: colors.ink, flexShrink: 1, minWidth: 0 },
  group: { backgroundColor: colors.card, borderRadius: RADIUS, overflow: 'hidden' },
  row: { minHeight: ROW_H, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: ROW_PAD, paddingHorizontal: ROW_X },
  rowSelected: { backgroundColor: colors.tintSoft },
  separator: { position: 'absolute', top: 0, right: ROW_X, height: StyleSheet.hairlineWidth, backgroundColor: colors.line },
  chevron: { marginLeft: 'auto' },
  tile: { width: 29, height: 29, alignItems: 'center', justifyContent: 'center' },
  input: inputStyle(),
  inputFocus: { outlineWidth: 2, outlineColor: colors.tint, outlineStyle: 'solid' },
  switchHit: { width: 50, minHeight: CONTROL_H, justifyContent: 'center' },
  switchTrack: { width: 50, height: 30, borderRadius: 15 },
  switchKnob: { position: 'absolute', top: 3, left: 3, width: 24, height: 24, borderRadius: 12, backgroundColor: '#fff' },
  seg: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, padding: 2, borderRadius: 22, backgroundColor: colors.card2 },
  segLarge: { borderRadius: 22 },
  segOption: { flex: 1, minHeight: 40, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 12, borderRadius: 20 },
  segOptionLarge: { minHeight: 40, paddingHorizontal: 8, borderRadius: 20 },
  segOn: { backgroundColor: colors.ink },
  segLens: { position: 'absolute', top: 0, left: 0, borderRadius: 20, backgroundColor: colors.ink },
  segLensLarge: { borderRadius: 20 },
  segMeasure: { position: 'absolute', left: 0, top: 0, opacity: 0, alignItems: 'flex-start' },
  segText: { ...TYPE.seg, color: colors.ink, textAlign: 'center', flexShrink: 1 },
}));
