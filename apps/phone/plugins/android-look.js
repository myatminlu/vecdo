const { AndroidConfig, withAndroidColors, withAndroidColorsNight, withAndroidStyles } = require('expo/config-plugins')

// What Android itself draws for the app, above all the question of an alert: React Native asks with the dialog of
// AppCompat, which looks like the Android of 2014 until its theme says otherwise. So it gets the round shape and the type
// of Material 3 here, and the colours of `src/look/look.ts`.

const COLOURS = {
  light: { activityBackground: '#ffffff', dialog: '#f3f3f5', text: '#111114', soft: '#62626c' },
  dark: { activityBackground: '#000000', dialog: '#232329', text: '#ffffff', soft: '#9b9ba5' },
}

const STYLES = [
  ['AppTheme', 'Theme.AppCompat.DayNight.NoActionBar', { colorAccent: '@color/text', alertDialogTheme: '@style/Ask' }],
  [
    'Ask',
    'ThemeOverlay.AppCompat.Dialog.Alert',
    {
      colorAccent: '@color/text',
      colorBackgroundFloating: '@color/dialog',
      dialogCornerRadius: '28dp',
      'android:textColorPrimary': '@color/soft',
      'android:windowTitleStyle': '@style/Ask.Title',
      buttonBarPositiveButtonStyle: '@style/Ask.Button',
      buttonBarNegativeButtonStyle: '@style/Ask.Button',
      buttonBarNeutralButtonStyle: '@style/Ask.Button',
    },
  ],
  ['Ask.Title', 'RtlOverlay.DialogWindowTitle.AppCompat', { 'android:textAppearance': '@style/Ask.Title.Text' }],
  [
    'Ask.Title.Text',
    'TextAppearance.AppCompat.Headline',
    { 'android:textSize': '22sp', 'android:textColor': '@color/text' },
  ],
  ['Ask.Button', 'Widget.AppCompat.Button.ButtonBar.AlertDialog', { 'android:textAllCaps': 'false' }],
]

const coloured = (colours) => (config) => {
  for (const [name, value] of Object.entries(colours)) {
    config.modResults = AndroidConfig.Colors.assignColorValue(config.modResults, { name, value })
  }
  return config
}

module.exports = (config) => {
  let look = withAndroidColors(config, coloured(COLOURS.light))
  look = withAndroidColorsNight(look, coloured(COLOURS.dark))
  return withAndroidStyles(look, (styled) => {
    for (const [name, parent, items] of STYLES) {
      for (const [item, value] of Object.entries(items)) {
        styled.modResults = AndroidConfig.Styles.setStylesItem({
          xml: styled.modResults,
          parent: { name, parent },
          item: AndroidConfig.Resources.buildResourceItem({ name: item, value }),
        })
      }
    }
    return styled
  })
}

module.exports.COLOURS = COLOURS
