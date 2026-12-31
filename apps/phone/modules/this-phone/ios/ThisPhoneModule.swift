import CryptoKit
import ExpoModulesCore
import Security
import UIKit

/// What only the system can do for Vecdo: the language of this app in the settings of the phone, the key that closes what
/// waits here, and the picture of the app that the switcher keeps.
public class ThisPhoneModule: Module {
  private var hides = false
  private var cover: UIView?

  public func definition() -> ModuleDefinition {
    Name("ThisPhone")

    // The language that was chosen for this app alone, here or in the settings of the phone. Never the one of the phone.
    Function("language") { () -> String? in
      guard let app = Bundle.main.bundleIdentifier,
        let chosen = UserDefaults.standard.persistentDomain(forName: app)?["AppleLanguages"] as? [String],
        let first = chosen.first
      else { return nil }
      return Locale(identifier: first).language.languageCode?.identifier
    }
    Function("setLanguage") { (language: String) in
      UserDefaults.standard.set([language], forKey: "AppleLanguages")
    }

    AsyncFunction("sealText") { (text: String, to: URL) in
      try Seal.close(Data(text.utf8)).write(to: to, options: .atomic)
    }
    AsyncFunction("unsealText") { (from: URL) -> String in
      String(decoding: try Seal.open(Data(contentsOf: from)), as: UTF8.self)
    }
    AsyncFunction("sealFile") { (from: URL, to: URL) in
      try Seal.close(Data(contentsOf: from)).write(to: to, options: .atomic)
    }
    // What is open again nobody reads while the phone is locked.
    AsyncFunction("unsealFile") { (from: URL, to: URL) in
      try Seal.open(Data(contentsOf: from)).write(to: to, options: [.atomic, .completeFileProtection])
    }

    // The system takes its picture for the switcher right after the app went to the background, before the app itself
    // could draw anything. So the cover is put there natively, over all that is on the screen.
    Function("hideInSwitcher") { (hides: Bool) in
      self.hides = hides
    }
    OnAppEntersBackground {
      if self.hides { self.putCover() }
    }
    OnAppBecomesActive {
      self.cover?.removeFromSuperview()
      self.cover = nil
    }
  }

  private func putCover() {
    guard cover == nil,
      let window = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).flatMap(\.windows)
        .first(where: \.isKeyWindow)
    else { return }
    let cover = UIView(frame: window.bounds)
    cover.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    cover.backgroundColor = .systemBackground
    window.addSubview(cover)
    self.cover = cover
  }
}

final class NoKey: Exception, @unchecked Sendable {
  override var reason: String { "This phone has no key" }
}
final class KeychainFailed: GenericException<OSStatus>, @unchecked Sendable {
  override var reason: String { "The keychain says \(param)" }
}

/// The key that closes what waits on this phone until a computer has it. A copy of the files, or a backup on another
/// phone, says nothing without it.
private enum Seal {
  static func close(_ data: Data) throws -> Data {
    // With the 12 bytes of its nonce before it, as here always, it is one piece.
    guard let closed = try AES.GCM.seal(data, using: try kept() ?? made()).combined else { throw NoKey() }
    return closed
  }

  static func open(_ data: Data) throws -> Data {
    guard let key = try kept() else { throw NoKey() }
    return try AES.GCM.open(AES.GCM.SealedBox(combined: data), using: key)
  }

  private static func kept() throws -> SymmetricKey? {
    try Keychain.read("seal").map { SymmetricKey(data: $0) }
  }
  private static func made() throws -> SymmetricKey {
    let key = SymmetricKey(size: .bits256)
    try Keychain.keep(key.withUnsafeBytes { Data($0) }, as: "seal")
    return key
  }
}

/// The key in the keychain, for this phone alone and only while it is unlocked. It is in no backup.
private enum Keychain {
  static func read(_ account: String) throws -> Data? {
    var found: CFTypeRef?
    let query = place(account).merging([kSecReturnData: true]) { $1 }
    let status = SecItemCopyMatching(query as CFDictionary, &found)
    if status == errSecItemNotFound { return nil }
    guard status == errSecSuccess, let data = found as? Data else { throw KeychainFailed(status) }
    return data
  }

  static func keep(_ data: Data, as account: String) throws {
    let item = place(account).merging([
      kSecValueData: data,
      kSecAttrAccessible: kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
    ]) { $1 }
    let status = SecItemAdd(item as CFDictionary, nil)
    guard status == errSecSuccess else { throw KeychainFailed(status) }
  }

  private static func place(_ account: String) -> [CFString: Any] {
    [kSecClass: kSecClassGenericPassword, kSecAttrService: "dev.vecdo.phone.key", kSecAttrAccount: account]
  }
}
