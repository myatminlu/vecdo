import { Image, type StyleProp, View, type ViewStyle } from 'react-native'
import Svg, { Circle, G, Path, Rect } from 'react-native-svg'
import type { Attached, PictureName } from '@/data/world'
import { useLook } from '@/look/look'
import { Say } from './say'
import { Sign } from './sign'

// The pictures of the demo. They are drawn here, so that they are of nobody and sharp on every screen.

function Orders() {
  const rows = [
    { dot: '#f2b36b', name: 82, state: '#cfeedd' },
    { dot: '#7fb3f2', name: 64, state: '#ffe3bf' },
    { dot: '#e58aa8', name: 92, state: '#cfeedd' },
    { dot: '#8fd0a4', name: 70, state: '#ffd3cf' },
  ]
  return (
    <>
      <Path fill="#f7f7f5" d="M0 0h320v158H0z" />
      <Path fill="#1f7a55" d="M0 0h320v26H0z" />
      <Rect x="12" y="9" width="54" height="8" rx="4" fill="#fff" />
      <Rect x="236" y="7" width="72" height="12" rx="6" fill="#fff" opacity={0.3} />
      <Rect x="12" y="36" width="86" height="10" rx="5" fill="#23302a" />
      <Rect x="214" y="34" width="94" height="14" rx="7" fill="#fff" stroke="#d9d9d4" />
      {rows.map(({ dot, name, state }, n) => (
        <G key={dot} transform={`translate(12 ${56 + n * 25})`}>
          <Rect width="296" height="20" rx="6" fill="#fff" />
          <Circle cx="12" cy="10" r="5.5" fill={dot} />
          <Rect x="24" y="6.5" width={name} height="7" rx="3.5" fill="#c9c9c3" />
          <Rect x="150" y="6.5" width="38" height="7" rx="3.5" fill="#e0e0da" />
          <Rect x="242" y="4" width="44" height="12" rx="6" fill={state} />
        </G>
      ))}
    </>
  )
}
function Bag() {
  return (
    <>
      <Path fill="#e3d3bf" d="M0 0h120v104H0z" />
      <Path fill="#cdb799" d="M0 80h120v24H0z" />
      <Path d="M46 46V36a14 14 0 0 1 28 0v10" fill="none" stroke="#7d351b" strokeWidth="4.5" />
      <Path fill="#b5532e" d="M33 42h54l7 48H26z" />
      <Path fill="#d9794f" d="M33 42h54l1.5 10h-57z" />
      <Circle cx="60" cy="68" r="8" fill="#ffd9b8" />
    </>
  )
}
function Pay() {
  return (
    <>
      <Path fill="#3a3d45" d="M0 0h120v104H0z" />
      <Rect x="32" y="8" width="56" height="112" rx="9" fill="#f7f7f5" />
      <Path d="M41 22h26M41 34h38M41 42h38M41 50h24" stroke="#bdbdb6" strokeWidth="4" strokeLinecap="round" />
      <Rect x="40" y="60" width="40" height="18" rx="4" fill="#e6e4de" />
      <Rect x="40" y="92" width="40" height="18" rx="6" fill="#1f7a55" />
    </>
  )
}
function Shop() {
  return (
    <>
      <Path fill="#9cc7e6" d="M0 0h120v104H0z" />
      <Path fill="#8d8478" d="M0 88h120v16H0z" />
      <Path fill="#fff6e6" d="M18 34h84v56H18z" />
      <Path fill="#c9402c" d="M12 24h96l6 20H6z" />
      <Path fill="#fff" d="M27 24h16l-2 20H23zM60 24h16l3 20H61zM93 24h15l6 20H97z" />
      <Path fill="#6f4a2f" d="M68 54h22v36H68z" />
      <Path fill="#7fb3f2" d="M28 54h30v22H28z" />
    </>
  )
}
const DRAWN: Record<PictureName, { box: string; Drawing: () => React.JSX.Element }> = {
  orders: { box: '0 0 320 158', Drawing: Orders },
  bag: { box: '0 0 120 104', Drawing: Bag },
  pay: { box: '0 0 120 104', Drawing: Pay },
  shop: { box: '0 0 120 104', Drawing: Shop },
}

/** Fills its place like a photo, and is cut where the place has another shape. */
export function Picture({ name, style }: { name: PictureName; style?: StyleProp<ViewStyle> }) {
  const { box, Drawing } = DRAWN[name]
  return (
    <View style={[{ overflow: 'hidden', borderRadius: 14, borderCurve: 'continuous' }, style]}>
      <Svg width="100%" height="100%" viewBox={box} preserveAspectRatio="xMidYMid slice">
        <Drawing />
      </Svg>
    </View>
  )
}

/** What stands beside an answer, so that nobody has to read all of them. */
export function OptionPicture({ name, height = 52 }: { name: 'button' | 'words' | 'phone'; height?: number }) {
  return (
    <Svg width={(height * 40) / 52} height={height} viewBox="9 0 40 52">
      <Rect x="9" width="40" height="52" rx="7" fill="#f7f7f5" />
      <Circle cx="29" cy="15" r="7" fill="#ffd3cf" />
      <Path d="M26.5 12.5l5 5M31.5 12.5l-5 5" stroke="#d13f37" strokeWidth="2" strokeLinecap="round" />
      {name === 'button' && (
        <>
          <Rect x="15" y="31" width="28" height="11" rx="5.5" fill="#1f7a55" />
          <Path d="M26 36.5h6" stroke="#fff" strokeWidth="2" strokeLinecap="round" />
        </>
      )}
      {name === 'words' && (
        <Path d="M16 30h26M16 37h26M21 44h16" stroke="#a9a9a3" strokeWidth="4" strokeLinecap="round" />
      )}
      {name === 'phone' && (
        <>
          <Rect x="13" y="30" width="32" height="13" rx="6.5" fill="#dbe9ff" />
          <Path d="M18 36.5h22" stroke="#2f6fe4" strokeWidth="2.5" strokeDasharray="3 3" />
        </>
      )}
    </Svg>
  )
}

const isPhoto = ({ name, uri }: Attached) => uri !== null && /\.(png|jpe?g|heic|webp|gif)$/i.test(name)

/** A picture or a file that goes along with words. `wide`: a small one that has its name beside it, unless it is a picture. */
export function File({ file, size, wide = false }: { file: Attached; size: number; wide?: boolean }) {
  const look = useLook()
  const shape = { borderRadius: size * 0.18, borderCurve: 'continuous' } as const
  const square = { ...shape, width: size, height: size }
  if (file.picture) return <Picture name={file.picture} style={square} />
  if (file.uri && isPhoto(file)) {
    return <Image source={{ uri: file.uri }} style={square} accessible accessibilityLabel={file.name} />
  }
  const width = size * 2.5
  const sign = Math.min(26, size * 0.4)
  return (
    <View
      style={[
        { borderWidth: 1, borderColor: look.line, backgroundColor: look.control },
        { alignItems: 'center', justifyContent: 'center' },
        // Large letters make a wide one higher. A square stays one, so its letters grow less.
        wide
          ? [
              shape,
              { flexDirection: 'row', width, minHeight: size, gap: 8 },
              { paddingVertical: 6, paddingHorizontal: 10 },
            ]
          : [square, { gap: 2, padding: 6 }],
      ]}
    >
      <Sign name="file" size={sign} colour={look.soft} />
      {(wide || size > 80) && (
        <Say
          {...{ size: 'small', soft: true, centred: !wide, most: wide ? 1.5 : 1.25, numberOfLines: 2 }}
          room={wide ? width - sign - 30 : size - 14}
          style={{ flexShrink: 1 }}
        >
          {file.name}
        </Say>
      )}
    </View>
  )
}
