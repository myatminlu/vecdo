package dev.vecdo.thisphone

import android.app.LocaleManager
import android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION
import android.content.Intent.FLAG_GRANT_WRITE_URI_PERMISSION
import android.graphics.Color.TRANSPARENT
import android.net.Uri
import android.os.Build
import android.os.LocaleList
import android.provider.OpenableColumns.DISPLAY_NAME
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.view.View
import android.view.ViewGroup
import android.view.Window
import android.view.WindowManager.LayoutParams.FLAG_SECURE
import android.view.inputmethod.InputMethodManager
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.core.view.WindowCompat
import com.facebook.react.bridge.ReactContext
import com.facebook.react.interfaces.ExtraWindowEventListener
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * What only the system can do for Vecdo: the language of this app in the settings of the phone, the key that closes what
 * waits here, the bars of the phone over the app, where its cursor is, and the picture of it that the list of apps keeps.
 */
class ThisPhoneModule : Module() {
  private var hides = false
  /** Until the app has said it, the bars are as the phone wants them. */
  private var dark: Boolean? = null

  /** The windows that stand over the one of the app, like that of the lock. */
  private val over = mutableSetOf<Window>()
  private val opens = object : ExtraWindowEventListener {
    override fun onExtraWindowCreate(window: Window) {
      over += window
      showBars(window)
    }
    override fun onExtraWindowDestroy(window: Window) {
      over -= window
    }
  }

  override fun definition() = ModuleDefinition {
    Name("ThisPhone")

    // The language that was chosen for this app alone, here or in the settings of the phone. Never the one of the phone.
    Function("language") {
      languages()?.applicationLocales?.takeIf { !it.isEmpty }?.get(0)?.language
    }
    Function("setLanguage") { language: String ->
      languages()?.applicationLocales = LocaleList.forLanguageTags(language)
    }

    AsyncFunction("sealText") { text: String, to: Uri ->
      put(close(text.toByteArray()), to)
    }
    AsyncFunction("unsealText") { from: Uri ->
      open(bytesOf(from)).decodeToString()
    }
    AsyncFunction("sealFile") { from: Uri, to: Uri ->
      put(close(bytesOf(from)), to)
    }
    AsyncFunction("unsealFile") { from: Uri, to: Uri ->
      put(open(bytesOf(from)), to)
    }

    // The page of the system on which the user takes a file lets the app read it for good.
    Function("forgetRights") {
      forgetRights()
    }
    // What its address ends with may be only a number.
    Function("nameOf") { file: Uri ->
      nameOf(file)
    }

    // The clock and the buttons of the phone lie over the app, so they follow what it shows there and not the phone.
    Function("setDark") { dark: Boolean ->
      this@ThisPhoneModule.dark = dark
      showBars()
    }

    // The system takes its picture of the app for the list of apps by itself, so it is told beforehand not to.
    Function("hideInSwitcher") { hides: Boolean ->
      this@ThisPhoneModule.hides = hides
      hide()
    }
    OnActivityEntersForeground {
      hide()
      showBars()
      keepCursor()
    }

    OnCreate {
      react()?.addExtraWindowEventListener(opens)
    }
    OnDestroy {
      react()?.removeExtraWindowEventListener(opens)
    }
  }

  /** Also of a file that another app gave the user to choose. */
  private fun bytesOf(uri: Uri): ByteArray =
    appContext.reactContext?.contentResolver?.openInputStream(uri)?.use { it.readBytes() } ?: throw NoFile()

  /** The name of a file as the app says it from which the user took it. */
  private fun nameOf(file: Uri): String? = runCatching {
    appContext.reactContext?.contentResolver?.query(file, arrayOf(DISPLAY_NAME), null, null, null)?.use {
      if (it.moveToFirst()) it.getString(0) else null
    }
  }.getOrNull()

  private fun forgetRights() {
    val files = appContext.reactContext?.contentResolver ?: return
    for (right in files.persistedUriPermissions) {
      val read = if (right.isReadPermission) FLAG_GRANT_READ_URI_PERMISSION else 0
      val write = if (right.isWritePermission) FLAG_GRANT_WRITE_URI_PERMISSION else 0
      // One that is gone meanwhile must not end the app, which does this when it begins.
      runCatching { files.releasePersistableUriPermission(right.uri, read or write) }
    }
  }

  private fun hide() {
    val activity = appContext.currentActivity ?: return
    activity.runOnUiThread {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) activity.setRecentsScreenshotEnabled(!hides)
      // Before Android 13 there is only an app of which nobody takes a picture, also not its user.
      else activity.window.setFlags(if (hides) FLAG_SECURE else 0, FLAG_SECURE)
    }
  }

  /**
   * Before Android 9 the system puts the cursor into the first field that it shows, without the keyboard, and one that has
   * the cursor does not bring that for a press either. So the window itself has it, as long as nobody writes, and closes the
   * keyboard of a field that went away, as the system does by itself since then.
   */
  private fun keepCursor() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) return
    val activity = appContext.currentActivity ?: return
    activity.runOnUiThread {
      (activity.window.decorView as ViewGroup).run {
        descendantFocusability = ViewGroup.FOCUS_BEFORE_DESCENDANTS
        isFocusableInTouchMode = true
        // TalkBack reads no plain words that stand in something that takes the focus.
        importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) defaultFocusHighlightEnabled = false
        setOnFocusChangeListener { _, has ->
          if (has) activity.getSystemService(InputMethodManager::class.java).hideSoftInputFromWindow(windowToken, 0)
        }
        if (!hasFocus()) requestFocus()
      }
    }
  }

  private fun react() = appContext.reactContext as? ReactContext

  private fun showBars() {
    val activity = appContext.currentActivity as? ComponentActivity ?: return
    val dark = dark ?: return
    activity.runOnUiThread {
      activity.enableEdgeToEdge(
        SystemBarStyle.auto(TRANSPARENT, TRANSPARENT) { dark },
        SystemBarStyle.auto(BEHIND_BLACK, BEHIND_WHITE) { dark },
      )
      over.forEach(::showBars)
    }
  }
  private fun showBars(window: Window) {
    val light = !(dark ?: return)
    WindowCompat.getInsetsController(window, window.decorView).run {
      isAppearanceLightStatusBars = light
      isAppearanceLightNavigationBars = light
    }
  }

  /** `null` before Android 13, where an app has no language of its own in the settings. */
  private fun languages(): LocaleManager? =
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) null
    else appContext.reactContext?.getSystemService(LocaleManager::class.java)
}

/** What is behind the buttons of the phone before Android 10, as later ones draw it by themselves. */
private const val BEHIND_BLACK = 0xe6ffffff.toInt()
private const val BEHIND_WHITE = 0x801b1b1b.toInt()

private class NoKey : CodedException("This phone has no key")
private class NoFile : CodedException("There is no such file")

/** What was there stays until all of the new one is on the disk. */
private fun put(bytes: ByteArray, to: Uri) {
  val file = File(to.path ?: throw NoFile())
  val new = File("${file.path}~")
  new.outputStream().use {
    it.write(bytes)
    it.fd.sync()
  }
  if (!new.renameTo(file)) throw NoFile()
}

private const val SEAL = "dev.vecdo.phone.seal"
private const val STORE = "AndroidKeyStore"

private fun store(): KeyStore = KeyStore.getInstance(STORE).apply { load(null) }

/**
 * The key that closes what waits on this phone until a computer has it. A copy of the files says nothing without it, and
 * it never leaves the hardware for keys.
 */
private fun seal(): SecretKey? = store().getKey(SEAL, null) as? SecretKey

private fun makeSeal(): SecretKey = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, STORE).run {
  init(
    KeyGenParameterSpec.Builder(SEAL, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
      .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
      .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
      .setKeySize(256)
      .build(),
  )
  generateKey()
}

private const val CIPHER = "AES/GCM/NoPadding"
private const val NONCE = 12

/** With the nonce before it, which the keystore makes anew each time. */
private fun close(bytes: ByteArray): ByteArray = Cipher.getInstance(CIPHER).run {
  init(Cipher.ENCRYPT_MODE, seal() ?: makeSeal())
  iv + doFinal(bytes)
}

private fun open(closed: ByteArray): ByteArray = Cipher.getInstance(CIPHER).run {
  init(Cipher.DECRYPT_MODE, seal() ?: throw NoKey(), GCMParameterSpec(128, closed, 0, NONCE))
  doFinal(closed, NONCE, closed.size - NONCE)
}
