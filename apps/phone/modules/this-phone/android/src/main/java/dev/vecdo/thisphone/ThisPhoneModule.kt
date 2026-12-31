package dev.vecdo.thisphone

import android.app.LocaleManager
import android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION
import android.content.Intent.FLAG_GRANT_WRITE_URI_PERMISSION
import android.net.Uri
import android.os.Build
import android.os.LocaleList
import android.provider.OpenableColumns.DISPLAY_NAME
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.view.WindowManager.LayoutParams.FLAG_SECURE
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
 * waits here, and the picture of the app that the list of apps keeps.
 */
class ThisPhoneModule : Module() {
  private var hides = false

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

    // The system takes its picture of the app for the list of apps by itself, so it is told beforehand not to.
    Function("hideInSwitcher") { hides: Boolean ->
      this@ThisPhoneModule.hides = hides
      hide()
    }
    OnActivityEntersForeground {
      hide()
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
      files.releasePersistableUriPermission(right.uri, read or write)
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

  /** `null` before Android 13, where an app has no language of its own in the settings. */
  private fun languages(): LocaleManager? =
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) null
    else appContext.reactContext?.getSystemService(LocaleManager::class.java)
}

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
