import CryptoKit
import ExpoModulesCore
import Security
import UIKit

/// What only the system can do for Vecdo: the language of this app in the settings of the phone, the key that closes what
/// waits here, and the picture of the app that the switcher keeps.
public class ThisPhoneModule: Module {
  private var hides = false
  private var cover: UIView?
  private lazy var searchEnds = SearchEnds { [weak self] in self?.sendEvent("searchEnds") }

  public func definition() -> ModuleDefinition {
    Name("ThisPhone")
    OnCreate { Letters.begin() }
    OnDestroy { Letters.end() }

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
      if self.hides {
        self.closeQuestions()
        self.putCover()
      }
    }
    OnAppBecomesActive {
      self.cover?.removeFromSuperview()
      self.cover = nil
    }
    AsyncFunction("closeQuestions") {
      self.closeQuestions()
      // React Native closes the keyboard only of its own fields, and not of the search in a bar.
      self.windows.forEach { $0.endEditing(true) }
    }.runOnQueue(.main)

    // The system moves a page to the cursor only as somebody writes, and not when the keyboard or a button comes over it.
    AsyncFunction("showCursor") { self.showCursor() }.runOnQueue(.main)
    // A field begins with the end of a long text, where its cursor is.
    AsyncFunction("showFirst") { (field: String) in self.showFirst(field) }.runOnQueue(.main)

    // Since iOS 27 the search in a bar is not told any more that the user closed it, only who shows it.
    Events("searchEnds")
    AsyncFunction("watchSearch") {
      guard let search = self.windows.lazy.compactMap(\.rootViewController).compactMap(self.search).first else { return }
      search.delegate = self.searchEnds
    }.runOnQueue(.main)
  }

  private var windows: [UIWindow] {
    UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap(\.windows)
  }

  private func putCover() {
    guard cover == nil, let window = windows.first(where: { $0.windowLevel == .normal && !$0.isHidden }) else { return }
    let cover = UIView(frame: window.bounds)
    cover.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    cover.backgroundColor = .systemBackground
    window.addSubview(cover)
    self.cover = cover
  }

  /// Each question has a window of its own over the whole app, also over what covers it while it is locked. It goes away as
  /// if nobody had answered.
  private func closeQuestions() {
    for window in windows where window.windowLevel > .alert {
      guard let page = window.rootViewController, page.presentedViewController is UIAlertController else { continue }
      page.dismiss(animated: false)
      window.isHidden = true
      window.windowScene = nil
    }
  }

  /// In its field first, which moves a long text in itself, and then all of that in the page. The cursor says for a moment
  /// that it is at the top, each time that a space ends a line, so the page does not go by it.
  private func showCursor() {
    guard let field = windows.lazy.compactMap(self.written).first else { return }
    if let text = field as? UITextView, text.isScrollEnabled { text.scrollRangeToVisible(text.selectedRange) }
    var around = field.superview
    while let view = around, !(view is UIScrollView) { around = view.superview }
    guard let page = around as? UIScrollView else { return }
    page.scrollRectToVisible(page.convert(field.bounds, from: field).insetBy(dx: 0, dy: -12), animated: true)
  }

  /// To the top of the field and not to its cursor, which is only as high as a line: marks of Burmese stand above that.
  private func showFirst(_ name: String) {
    guard let field = windows.lazy.compactMap({ self.field(name, in: $0) }).first, !field.isFirstResponder else { return }
    field.selectedRange = NSRange(location: 0, length: 0)
    field.contentOffset = CGPoint(x: 0, y: -field.adjustedContentInset.top)
  }

  /// The field that the app calls so. React Native gives the name to the field or to what is around it.
  private func field(_ name: String, in view: UIView) -> UITextView? {
    if view.accessibilityIdentifier == name { return field(in: view) }
    return view.subviews.lazy.compactMap { self.field(name, in: $0) }.first
  }
  private func field(in view: UIView) -> UITextView? {
    view as? UITextView ?? view.subviews.lazy.compactMap { self.field(in: $0) }.first
  }

  /// Where the user writes now.
  private func written(in view: UIView) -> (UIView & UITextInput)? {
    if view.isFirstResponder { return view as? (UIView & UITextInput) }
    return view.subviews.lazy.compactMap(self.written).first
  }

  /// The search in the bar of a page, or of one in it.
  private func search(in page: UIViewController) -> UISearchController? {
    page.navigationItem.searchController ?? page.children.lazy.compactMap(self.search).first
  }
}

private final class SearchEnds: NSObject, UISearchControllerDelegate {
  private let tell: () -> Void
  init(tell: @escaping () -> Void) { self.tell = tell }

  func didDismissSearchController(_ search: UISearchController) {
    search.searchBar.text = nil
    tell()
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
