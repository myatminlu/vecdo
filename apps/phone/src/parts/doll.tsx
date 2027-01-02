import { useEffect, useRef, useState } from 'react'
import { Animated, Easing, PanResponder, View } from 'react-native'
import Svg, { Circle, ClipPath, Defs, Ellipse, G, LinearGradient, Path, Rect, Stop } from 'react-native-svg'
import { useStill } from '@/look/still'
import { BLOCKS } from './blocks'

// The doll of Vecdo, a Pyit Taing Htaung: however it is pushed, it stands up again. Its face says how things are.

export type Mood = 'quiet' | 'asking' | 'working' | 'done' | 'listen' | 'down' | 'sleep'

const MOUTH: Record<Mood, string> = {
  quiet: 'M45.5 54Q50 60 54.5 54',
  listen: 'M46.5 55Q50 58.5 53.5 55',
  done: 'M45.5 54Q50 60 54.5 54',
  working: 'M44 55.5h.1M50 55.5h.1M56 55.5h.1',
  asking: 'M47.7 55.5a2.3 2.3 0 1 0 4.6 0a2.3 2.3 0 1 0-4.6 0',
  down: 'M47 55.5H53',
  sleep: 'M48 55.5H52',
}

const SIGN: Partial<Record<Mood, { ground: string; line: string; back: string; front: string }>> = {
  asking: {
    ground: '#f2a33a',
    line: '#1a0d02',
    back: 'M-6-12H6a6 6 0 0 1 6 6V5a6 6 0 0 1-6 6H-1l-8 6V10a6 6 0 0 1-3-5V-6a6 6 0 0 1 6-6z',
    front: 'M-3.6-4a3.7 3.7 0 1 1 5.4 3.2C.4 0 0 .8 0 2M0 6.4v.1',
  },
  done: {
    ground: '#4cc38a',
    line: '#1a0d02',
    back: 'M-12.5 0a12.5 12.5 0 1 0 25 0a12.5 12.5 0 1 0-25 0z',
    front: 'M-5.5.5-1.5 4.5 5.5-4',
  },
  sleep: { ground: 'none', line: '#9b9ba5', back: 'M0 0', front: 'M-12 8h8l-8 9h8M2-8h7L2 0h7' },
}

/** How it stands, in degrees, with how far it moved and its size where it lies on its side. */
const POSE: Record<Mood, { turn: number; x: number; y: number; size: number }> = {
  quiet: { turn: 0, x: 0, y: 0, size: 1 },
  working: { turn: 0, x: 0, y: 0, size: 1 },
  done: { turn: 0, x: 0, y: 0, size: 1 },
  asking: { turn: -9, x: -0.04, y: 0, size: 1 },
  listen: { turn: -8, x: -0.03, y: 0, size: 1 },
  sleep: { turn: 12, x: 0, y: 0, size: 1 },
  down: { turn: 76, x: -0.09, y: 0.05, size: 0.77 },
}

const HAIR = [13, 9, 11, 7, 9, 6, 8, 6, 9, 7, 11, 9, 13].map((height, i) => ({ x: 20.8 + i * 4.5, height: height + 3 }))
const EGG = 'M50 5C71 5 88 33 88 60 88 83 72 95 50 95S12 83 12 60C12 33 29 5 50 5Z'

function Eye({ x, mood }: { x: number; mood: Mood }) {
  const line = { fill: 'none', stroke: '#ffe2b8', strokeWidth: 3.2, strokeLinecap: 'round' } as const
  if (mood === 'done') return <Path {...line} d={`M${x - 4.8} 46Q${x} 36.5 ${x + 4.8} 46`} />
  if (mood === 'down' || mood === 'sleep') return <Path {...line} d={`M${x - 4.8} 44Q${x} 47.5 ${x + 4.8} 44`} />
  return (
    <G>
      <Rect x={x - 6.5} y={34} width={13} height={19} rx={6.5} fill="#ff9d4d" opacity={0.25} />
      <Rect x={x - 4.6} y={36} width={9.2} height={15} rx={4.6} fill="#ffe2b8" />
      <Circle cx={x + 1.4} cy={40} r={1.8} fill="#fff" />
    </G>
  )
}

function Body({ mood, size }: { mood: Mood; size: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 100 100">
      <Defs>
        <LinearGradient id="gold" gradientUnits="userSpaceOnUse" x1="0" y1="52" x2="0" y2="98">
          <Stop offset="0" stopColor="#ffe694" />
          <Stop offset="0.5" stopColor="#f2ae33" />
          <Stop offset="1" stopColor="#c4771a" />
        </LinearGradient>
        <LinearGradient id="red" gradientUnits="userSpaceOnUse" x1="0" y1="5" x2="0" y2="78">
          <Stop offset="0" stopColor="#ff6a2b" />
          <Stop offset="0.5" stopColor="#dc2c1c" />
          <Stop offset="1" stopColor="#a81712" />
        </LinearGradient>
        <LinearGradient id="emberOfDoll" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="83">
          <Stop offset="0" stopColor="#ffb25e" />
          <Stop offset="0.5" stopColor="#ff6a2b" />
          <Stop offset="1" stopColor="#e2391a" />
        </LinearGradient>
        <ClipPath id="egg">
          <Path d={EGG} />
        </ClipPath>
        <ClipPath id="face">
          <Rect x="22.5" y="17" width="55" height="46" rx="22.5" />
        </ClipPath>
      </Defs>
      <Path d={EGG} fill="url(#gold)" />
      <G clipPath="url(#egg)">
        <Path d="M14 72 28 80 20 92zM60 84 74 78 70 96zM38 88 50 90 44 97z" fill="#fff" opacity={0.38} />
        <Path d="M0 0H100V57Q78 77 50 77T0 57Z" fill="url(#red)" />
        <Path d="M0 57Q22 77 50 77T100 57" fill="none" stroke="#ffd84a" strokeWidth={2} />
        <Path d="M19 34Q24 18 37 11.5" fill="none" stroke="#fff" opacity={0.45} strokeWidth={3} strokeLinecap="round" />
      </G>
      <Rect x="21" y="15.5" width="58" height="49" rx="24" fill="#ffd84a" />
      <Rect x="22.5" y="17" width="55" height="46" rx="22.5" fill="#101a2e" />
      <G clipPath="url(#face)">
        {HAIR.map(({ x, height }) => (
          <Rect key={x} x={x} y={14} width={4} height={height} rx={1} fill="#2b4270" />
        ))}
      </G>
      <Eye x={38.5} mood={mood} />
      <Eye x={61.5} mood={mood} />
      <Path
        d={MOUTH[mood]}
        fill="none"
        stroke="#ffe2b8"
        strokeWidth={3.2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Path
        d="M28 51.2h6.6M28 54.8h6.6M69 51.2h6.6M69 54.8h6.6"
        stroke="#ff7fb0"
        strokeWidth={3}
        strokeDasharray="3 0.6"
      />
      <Circle cx="50" cy="77.5" r="11.5" fill="#ffd84a" stroke="#8f1410" />
      <Circle cx="50" cy="77.5" r="9.8" fill="#0c0c0e" />
      <G transform="translate(43.6 71.1) scale(0.1542)">
        {BLOCKS.map(([x, y]) => (
          <Rect key={`${x} ${y}`} x={x} y={y} width={23} height={23} rx={4.6} fill="url(#emberOfDoll)" />
        ))}
      </G>
    </Svg>
  )
}

/**
 * `alive`: it rocks, and a finger pushes it. Not where the phone asks for less movement, and not in the small ones,
 * which would only distract.
 */
export function Doll({ mood, size, alive = false }: { mood: Mood; size: number; alive?: boolean }) {
  const still = useStill()
  const moves = alive && !still
  const pose = POSE[mood]
  const stands = useRef(new Animated.Value(pose.turn)).current
  const rocks = useRef(new Animated.Value(0)).current
  const pushed = useRef(new Animated.Value(0)).current

  useEffect(() => {
    if (!moves) stands.setValue(pose.turn)
    else Animated.spring(stands, { toValue: pose.turn, friction: 4, tension: 60, useNativeDriver: true }).start()
  }, [moves, pose.turn, stands])

  useEffect(() => {
    // Nobody rocks who lies on the side.
    if (!moves || mood === 'down') return rocks.setValue(0)
    const half = { duration: 2300, easing: Easing.inOut(Easing.sin), useNativeDriver: true, isInteraction: false }
    const rocking = Animated.loop(
      Animated.sequence([
        Animated.timing(rocks, { toValue: 2.4, ...half }),
        Animated.timing(rocks, { toValue: -2.4, ...half }),
      ]),
    )
    rocking.start()
    return () => rocking.stop()
  }, [moves, mood, rocks])

  const [push] = useState(() => {
    const standsUp = () =>
      Animated.spring(pushed, { toValue: 0, friction: 2.4, tension: 34, useNativeDriver: true }).start()
    return PanResponder.create({
      onMoveShouldSetPanResponder: (_, { dx, dy }) => Math.abs(dx) > 6 && Math.abs(dx) > Math.abs(dy),
      onPanResponderMove: (_, { dx }) => pushed.setValue(Math.max(-34, Math.min(34, dx / 4))),
      onPanResponderRelease: standsUp,
      // The page takes the finger when that moves up or down.
      onPanResponderTerminate: standsUp,
    })
  })

  const turn = Animated.add(Animated.add(stands, rocks), pushed).interpolate({
    inputRange: [-180, 180],
    outputRange: ['-180deg', '180deg'],
  })
  const sign = SIGN[mood]
  return (
    <View
      style={{ width: size, height: size }}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      {...(moves ? push.panHandlers : {})}
    >
      <Svg width={size} height={size} viewBox="0 0 100 100" style={{ position: 'absolute' }}>
        <Ellipse cx="50" cy="96" rx="28" ry="3.5" fill="#000" opacity={0.35} />
      </Svg>
      <Animated.View
        style={{
          transformOrigin: ['50%', '58%', 0],
          transform: [
            { translateX: pose.x * size },
            { translateY: pose.y * size },
            { rotate: turn },
            { scale: pose.size },
          ],
        }}
      >
        <Body mood={mood} size={size} />
      </Animated.View>
      {sign && (
        <Svg
          width={size}
          height={size}
          viewBox="0 0 100 100"
          style={{ position: 'absolute', overflow: 'visible' }}
          pointerEvents="none"
        >
          <G transform="translate(86 20)">
            <Path d={sign.back} fill={sign.ground} />
            <Path
              d={sign.front}
              fill="none"
              stroke={sign.line}
              strokeWidth={2.6}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </G>
        </Svg>
      )}
    </View>
  )
}
