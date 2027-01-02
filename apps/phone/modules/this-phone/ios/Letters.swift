import ExpoModulesCore
import ExpoUI
import React
import SwiftUI
import UIKit

/// How Burmese looks where the system writes the words itself: in its bars, and in what SwiftUI draws. The font of the
/// system has none of these letters and takes them from another one. Here that is the one of the app. All other letters,
/// and how high a line is, stay as they are.
enum Letters {
  private static let made = NSCache<NSString, UIFont>()

  /// None of it is taken back: when the app loads anew, an old module may end after the next one has begun.
  static func begin() {
    // React Native asks here for the font of the system, also for the names in the bars.
    RCTSetDefaultFontHandler { size, weight in system(size, weight ?? "regular") }
    ViewModifierRegistry.register("letters") { params, appContext, _ in
      try LettersModifier(from: params, appContext: appContext)
    }
  }

  static func with(_ system: UIFont, bold: Bool) -> UIFont {
    let burmese = UIFontDescriptor(name: bold ? "VECTORMyanmarRound-Bold" : "VECTORMyanmarRound-Regular", size: 0)
    let both = system.fontDescriptor.addingAttributes([.cascadeList: [burmese]])
    return UIFont(descriptor: both, size: system.pointSize)
  }

  private static func system(_ size: CGFloat, _ weight: String) -> UIFont {
    let name = "\(size) \(weight)" as NSString
    if let font = made.object(forKey: name) { return font }
    let heavy = weights[weight] ?? .regular
    let font = with(.systemFont(ofSize: size, weight: heavy), bold: heavy.rawValue > UIFont.Weight.medium.rawValue)
    made.setObject(font, forKey: name)
    return font
  }

  /// As React Native calls them.
  private static let weights: [String: UIFont.Weight] = [
    "ultralight": .ultraLight, "thin": .thin, "light": .light, "regular": .regular, "medium": .medium,
    "semibold": .semibold, "bold": .bold, "heavy": .heavy, "black": .black,
  ]
}

/// The letters of a text that SwiftUI draws, as large as the system has them for what the text is.
struct LettersModifier: ViewModifier, Record {
  enum Style: String, Enumerable {
    case body, headline, footnote
  }
  @Field var style: Style = .body
  @Environment(\.dynamicTypeSize) private var large
  @Environment(\.legibilityWeight) private var weight

  func body(content: Content) -> some View {
    content.font(Font(Letters.with(system, bold: style == .headline || weight == .bold) as CTFont))
  }

  private var system: UIFont {
    let traits = UITraitCollection(traitsFrom: [
      UITraitCollection(preferredContentSizeCategory: UIContentSizeCategory(large)),
      UITraitCollection(legibilityWeight: UILegibilityWeight(weight)),
    ])
    switch style {
    case .body: return .preferredFont(forTextStyle: .body, compatibleWith: traits)
    case .headline: return .preferredFont(forTextStyle: .headline, compatibleWith: traits)
    case .footnote: return .preferredFont(forTextStyle: .footnote, compatibleWith: traits)
    }
  }
}
