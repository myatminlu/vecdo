// What the app knows about how the Mac sleeps. No Electron here, so that tests can check it.

/** Whether `pmset -g` says that sleep is off, which keeps the Mac awake also with its lid closed. */
export const sleepDisabledIn = (pmset: string) => /^\s*SleepDisabled\s+1\s*$/m.test(pmset)

/** The script that changes it. macOS asks for the password of an administrator itself. */
export const lidAwakeScript = (on: boolean) =>
  `do shell script "/usr/bin/pmset -a disablesleep ${on ? 1 : 0}" with administrator privileges`
