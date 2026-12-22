import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { LinearGradient } from 'expo-linear-gradient';
import { Text } from './Text';
import { fonts, isDark, space } from '../theme';

const festiveColors = isDark
  ? {
      background: ['#10432B', '#0A2418'] as const,
      wire: '#A8B9A5',
      branch: '#286E3D',
      branchLight: '#39854C',
      title: '#F5FFF6',
      subtitle: '#E0EAE0',
    }
  : {
      background: ['#E6F5E9', '#F3FAF4'] as const,
      wire: '#7D8879',
      branch: '#155B35',
      branchLight: '#287A43',
      title: '#2D9447',
      subtitle: '#28352D',
    };

const bulbs = [
  { x: 8, top: 28, color: '#E94B58' },
  { x: 22, top: 34, color: '#F3BF43' },
  { x: 36, top: 29, color: '#47B35C' },
  { x: 50, top: 21, color: '#E94B58' },
  { x: 64, top: 29, color: '#F3BF43' },
  { x: 78, top: 34, color: '#47B35C' },
  { x: 92, top: 27, color: '#E94B58' },
];

export function ChristmasBanner({ children }: { children?: ReactNode }) {
  return (
    <View style={styles.banner}>
      <LinearGradient colors={festiveColors.background} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={StyleSheet.absoluteFill} />
      <View pointerEvents="none" style={styles.decorations}>
        <Svg width="100%" height={68} viewBox="0 0 360 68" preserveAspectRatio="none">
          <Path d="M0 5 C42 27 77 30 120 12 C160 -5 200 -5 240 13 C284 32 319 29 360 5" fill="none" stroke={festiveColors.wire} strokeWidth={1.5} />
          <Path d="M30 20v10 M79 29v8 M130 16v12 M180 8v9 M230 17v12 M281 29v8 M330 21v9" fill="none" stroke={festiveColors.wire} strokeWidth={1.2} />
          <Path d="M0 0 C18 4 25 16 48 24 M360 0 C342 4 335 16 312 24" fill="none" stroke={festiveColors.branch} strokeWidth={5} />
          <Path d="M4 2l9 1-3 9 12-4-1 11 14-4-1 11 13-4 M356 2l-9 1 3 9-12-4 1 11-14-4 1 11-13-4" fill="none" stroke={festiveColors.branchLight} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />
          <Path d="M9 2l7 2 M20 8l7 2 M31 15l8 1 M351 2l-7 2 M340 8l-7 2 M329 15l-8 1" fill="none" stroke={festiveColors.branchLight} strokeWidth={2} strokeLinecap="round" />
        </Svg>
        {bulbs.map((bulb) => (
          <View key={bulb.x} style={[styles.bulb, { left: `${bulb.x}%`, top: bulb.top, backgroundColor: bulb.color, shadowColor: bulb.color }]} />
        ))}
        <Text style={styles.leftDecor} aria-hidden>
          🎅
        </Text>
        <Text style={styles.rightDecor} aria-hidden>
          🎁
        </Text>
      </View>
      <View style={styles.content}>
        {children ?? (
          <>
            <Text style={[styles.title, { color: festiveColors.title }]} fixedColor>
              Merry Christmas!
            </Text>
            <Text style={[styles.subtitle, { color: festiveColors.subtitle }]} fixedColor>
              Wishing you a bright New Year
            </Text>
          </>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    minHeight: 146,
    marginHorizontal: -space.lg,
    paddingTop: 78,
    paddingHorizontal: space.lg,
    paddingBottom: 14,
    overflow: 'hidden',
  },
  decorations: StyleSheet.absoluteFill,
  bulb: {
    position: 'absolute',
    width: 9,
    height: 11,
    marginLeft: -4,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.82)',
    shadowOpacity: 0.6,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 0 },
    elevation: 3,
  },
  leftDecor: { position: 'absolute', top: 36, left: '7%', fontSize: 24 },
  rightDecor: { position: 'absolute', top: 36, right: '7%', fontSize: 24 },
  content: { justifyContent: 'center', minHeight: 48 },
  title: { fontFamily: fonts.bold, fontSize: 18, lineHeight: 22 },
  subtitle: { fontFamily: fonts.medium, fontSize: 16, lineHeight: 21 },
});
