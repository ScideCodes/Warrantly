import { useEffect, useRef, useSyncExternalStore } from 'react';
import * as Notifications from 'expo-notifications';
import { AndroidImportance, AndroidNotificationVisibility } from 'expo-notifications';
import { router, usePathname, type Href } from 'expo-router';
import { Platform } from 'react-native';
import i18n from '@/i18n';
import { listWarranties, type Db, type Warranty } from '@/db/repo.ts';
import { plannedCustomReminders } from '@/db/features.ts';
import { getReminderGroups, getReminderTime, getRemindersEnabled, getReturnRemindersEnabled } from '@/settings';
import { syncCalendar } from '@/calendarSync';
import { isLockEnabled } from '@/lock/store';
import { reminderDays, reminderPlan, returnDeadline, shortName, todayYmd } from '@/warranty';


// Show reminders that arrive while the app is open, too.
Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});

export async function notificationPermission() {
  const { granted, canAskAgain } = await Notifications.getPermissionsAsync();
  return granted ? 'allowed' : canAskAgain ? 'request' : 'denied';
}

let channelsReady = false;
async function ensureChannels() {
  if (channelsReady || Platform.OS !== 'android') return;
  // Product names stay off a locked screen: Android shows only "Warrantly" there (new channels; Android keeps
  // the visibility of a channel created by an older version).
  await Notifications.setNotificationChannelAsync('reminders', { name: i18n.t('reminder.channel'), importance: AndroidImportance.HIGH, lockscreenVisibility: AndroidNotificationVisibility.PRIVATE });
  // The expiry day is the one that must not be missed (section 16: "prominent").
  await Notifications.setNotificationChannelAsync('expiry', { name: i18n.t('reminder.channelExpiry'), importance: AndroidImportance.MAX, lockscreenVisibility: AndroidNotificationVisibility.PRIVATE });
  channelsReady = true;
}

// Replace all scheduled reminders with the nearest ones for confirmed warranties (rolling window).
// The home screen calls this on every load. Runs wait for each other (two at once would both cancel and
// then both schedule, so every reminder would arrive twice), and an unchanged plan is left alone.
let queue: Promise<unknown> = Promise.resolve();
let scheduled = '';
type Status = number | 'denied' | null;
let status: Status = null;
const watchers = new Set<() => void>();
function publish(value: Status) {
  status = value;
  watchers.forEach(fn => fn());
}
const subscribe = (fn: () => void) => { watchers.add(fn); return () => { watchers.delete(fn); }; };
export const useReminderStatus = () => useSyncExternalStore(subscribe, () => status, () => null);
export function cancelReminders() {
  const run = queue.then(async () => {
    scheduled = '';
    publish(null);
    await Notifications.cancelAllScheduledNotificationsAsync();
    await Notifications.dismissAllNotificationsAsync();
  });
  queue = run.catch(() => {});
  return run;
}
// Resolves 'denied' when there were reminders to schedule but notifications are not allowed.
export function rescheduleReminders(db: Db): Promise<void | 'denied'> {
  const run = queue.then(() => reschedule(db));
  queue = run.catch(() => {});
  return run;
}

async function reschedule(db: Db): Promise<void | 'denied'> {
  const warranties = await listWarranties(db, 'complete');
  const byId = new Map(warranties.map((w) => [w.id, w]));
  const now = new Date();
  const returns = getRemindersEnabled() && getReturnRemindersEnabled(); // its row is hidden while reminders are off
  const dates = warranties.map(w => ({ ...w, return_by: returnDeadline(w) }));
  const items = returns ? dates : dates.map(w => ({ ...w, return_by: null }));
  // The phone calendar copy follows the same dates; a calendar error never blocks the reminders.
  void syncCalendar(dates, todayYmd(now)).catch((e) => console.warn('calendar', e));
  const time = getReminderTime();
  // Custom dates (shortlist 12) are the user's own: sent even when the automatic ones are switched off.
  const custom = await plannedCustomReminders(db);
  const notes = new Map<string, string>();
  for (const c of custom) {
    const key = `${c.warranty_id}:${c.date}`;
    notes.set(key, [notes.get(key), c.note].filter(Boolean).join(' · '));
  }
  const groups = getRemindersEnabled() ? reminderDays(getReminderGroups()) : [];
  const first = new Date(now);
  if (now.getHours() * 60 + now.getMinutes() >= time) first.setDate(first.getDate() + 1);
  const plan = reminderPlan(items, todayYmd(first), Number.MAX_SAFE_INTEGER, groups, custom.map(c => ({ warrantyId: c.warranty_id, date: c.date })));
  const entries = plan.map(r => {
    const [y, m, d] = r.date.split('-').map(Number);
    const w = byId.get(r.warrantyId)!;
    const note = notes.get(`${w.id}:${r.date}`);
    const message = r.kind === 'return' ? returnContent(w) : r.kind === 'custom' ? customContent(w, note ?? null) : content(w, r.daysLeft);
    if (note && r.kind !== 'custom' && !isLockEnabled()) message.body = [message.body, note].join(' · ');
    const expiry = r.kind === 'expiry' && r.daysLeft === 0;
    return { content: message, date: new Date(y, m - 1, d, Math.floor(time / 60), time % 60),
      channelId: expiry ? 'expiry' : 'reminders', priority: expiry || r.kind !== 'expiry' || note !== undefined ? 0 : r.daysLeft <= 2 ? 1 : 2 };
  });
  // Group crowded days before applying the device budget. A single custom note stays intact.
  const days = new Map<number, typeof entries>();
  entries.forEach((job,i) => {
    const key = entries.length > 60 ? job.date.getTime() : i;
    const day = days.get(key) ?? [];
    day.push(job);
    days.set(key, day);
  });
  const jobs = Array.from(days.values(), day => {
    if (day.length === 1) return day[0];
    const urgent = day.find(j => j.channelId === 'expiry') ?? day[0];
    return { ...urgent, priority: Math.min(...day.map(j => j.priority)),
      content: { title: isLockEnabled() ? i18n.t('reminder.privateTitle') : i18n.t('upgrade.digest', { count: day.length }),
        data: { url: `/reminder-day?date=${todayYmd(urgent.date)}` },
        body: isLockEnabled() ? i18n.t('reminder.custom') : day.map(j => [j.content.title, j.content.body].join(' — ')).join('\n').slice(0, 1000) } };
  }).sort((a,b) => a.priority - b.priority || +a.date - +b.date).slice(0,60).sort((a,b) => +a.date - +b.date);
  const key = JSON.stringify(jobs);
  if (key === scheduled && (!jobs.length || (await Notifications.getPermissionsAsync()).granted)) return;

  scheduled = '';
  if (jobs.length) {
    await ensureChannels(); // Android 13 only shows the permission prompt once a channel exists
    const { granted } = await Notifications.requestPermissionsAsync();
    if (!granted) {
      publish('denied');
      await Notifications.cancelAllScheduledNotificationsAsync();
      return 'denied';
    }
  }
  await Notifications.cancelAllScheduledNotificationsAsync();
  if (jobs.length) {
    for (const { content, date, channelId } of jobs) {
      await Notifications.scheduleNotificationAsync({ content, trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date, channelId } });
    }
  }
  scheduled = key;
  publish(jobs[0]?.date.getTime() ?? null);
}

// With the app lock on, a notification names no product (it shows over other apps and in the shade).
function content(w: Warranty, daysLeft: number): Notifications.NotificationContentInput {
  return {
    title: isLockEnabled() ? i18n.t('reminder.privateTitle') : w.product_name ? (w.origin === 'manual' || w.origin === 'scan' || w.status === 'complete' ? w.product_name : shortName(w.product_name)) : w.store_name,
    body: daysLeft === 0 ? i18n.t('reminder.today') : i18n.t('reminder.daysLeft', { count: daysLeft }),
    data: { url: `/warranty/key-${w.public_id}` },
  };
}

function customContent(w: Warranty, note: string | null): Notifications.NotificationContentInput {
  return { ...content(w, 0), body: (!isLockEnabled() && note) || i18n.t('reminder.custom') };
}

function returnContent(w: Warranty): Notifications.NotificationContentInput {
  return { ...content(w, 0), body: i18n.t('reminder.returnSoon', { count: 2 }) };
}

// shortcut: a test button on the detail screen; move it into Settings once that screen exists.
export async function sendTestReminder(w: Warranty, daysLeft: number): Promise<boolean> {
  await ensureChannels();
  const { granted } = await Notifications.requestPermissionsAsync();
  if (!granted) return false;
  await Notifications.scheduleNotificationAsync({
    content: content(w, Math.max(0, daysLeft)),
    trigger: { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds: 5, channelId: daysLeft <= 0 ? 'expiry' : 'reminders' },
  });
  return true;
}

// Tapping a reminder opens that warranty, also when the tap launched the app.
export function useReminderTaps(): void {
  const last = Notifications.useLastNotificationResponse();
  // A ref, not a dependency: leaving the warranty later must not replay the same tap.
  const pathname = usePathname();
  const here = useRef(pathname);
  useEffect(() => {
    here.current = pathname;
  }, [pathname]);
  useEffect(() => {
    const url = last?.notification.request.content.data?.url;
    if (typeof url !== 'string' || last?.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
    const target = /^\/warranty\/\d+$/.test(url) ? '/legacy-sticker' : url;
    if (here.current !== target) router.push(target as Href); // that warranty already open: no second copy on the stack
    void Notifications.clearLastNotificationResponseAsync(); // so the next app open does not navigate again
  }, [last]);
}

// Expand the delivery date from live records after unlock. No receipt contents or private notes
// need to be attached to a notification deep link.
export async function remindersOnDay(db: Db, date: string) {
  const enabled = getRemindersEnabled();
  const returns = enabled && getReturnRemindersEnabled();
  const list = (await listWarranties(db, 'complete')).map(w => ({ ...w, return_by: returns ? returnDeadline(w) : null }));
  const items = new Map(list.map(w => [w.id, w]));
  const custom = (await plannedCustomReminders(db)).filter(c => c.date === date);
  const plan = reminderPlan(list, date, Number.MAX_SAFE_INTEGER, enabled ? reminderDays(getReminderGroups()) : [],
    custom.map(c => ({ warrantyId: c.warranty_id, date: c.date })));
  const rows = new Map<number, { key: string; title: string; notes: string[] }>();
  for (const r of plan) {
    if (r.date !== date) continue;
    const w = items.get(r.warrantyId)!;
    const row = rows.get(w.id) ?? { key: w.public_id!, title: w.product_name || w.store_name, notes: [] as string[] };
    if (r.kind === 'expiry') row.notes.push(r.daysLeft ? i18n.t('reminder.daysLeft', { count: r.daysLeft }) : i18n.t('reminder.today'));
    else if (r.kind === 'return') row.notes.push(i18n.t('reminder.returnSoon', { count: r.daysLeft }));
    rows.set(w.id, row);
  }
  for (const c of custom) rows.get(c.warranty_id)?.notes.push(c.note || i18n.t('reminder.custom'));
  return [...rows.values()];
}
