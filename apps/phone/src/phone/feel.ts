import {
  AndroidHaptics,
  NotificationFeedbackType,
  notificationAsync,
  performAndroidHapticsAsync,
  selectionAsync,
} from 'expo-haptics'

const ANDROID = process.env.EXPO_OS === 'android'

/** What the hand feels: `pick` when something is chosen, `done` when something went, `stop` when all is stopped. */
export function feel(what: 'pick' | 'done' | 'stop'): void {
  const felt = ANDROID
    ? performAndroidHapticsAsync(
        { pick: AndroidHaptics.Segment_Tick, done: AndroidHaptics.Confirm, stop: AndroidHaptics.Reject }[what],
      )
    : what === 'pick'
      ? selectionAsync()
      : notificationAsync(what === 'done' ? NotificationFeedbackType.Success : NotificationFeedbackType.Warning)
  // A phone without a motor.
  felt.catch(() => {})
}
