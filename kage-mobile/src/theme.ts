/** KageAmp tokens (Kage design system: near-black surfaces, warm off-white text, gold accent). */
export const colors = {
  frame: '#060607',
  bg: '#0B0B0D',
  surface1: '#141417',
  surface2: '#1C1C21',
  surface3: '#26262D',
  line: '#2E2E36',
  line2: '#3A3A44',
  muted: '#4A4A54',
  text1: '#F2F0EB',
  text2: '#A8A6A0',
  text3: '#85837D',
  accent: '#E8BC5A',
  accentHover: '#F2D07F',
  accentTint: '#E8BC5A33',
  accentTintSoft: '#E8BC5A1f',
  onAccent: '#1A1200',
  danger: '#FF6369',
  white: '#FFFFFF',
  outline: '#ffffff1a',
  /** Dim text, unset stars and checks. */
  text4: '#4A4943',
  /** Synopsis text. */
  body: '#D6D3CC',
  green: '#3DD68C',
  imdb: '#F5C518',
} as const;

/** Embedded with the expo-font plugin (app.json); on Android the family is the file name. */
export const fonts = {
  display: 'BricolageGrotesque_700Bold',
  displayMedium: 'BricolageGrotesque_500Medium',
  ui: 'Geist_400Regular',
  uiMedium: 'Geist_500Medium',
  uiSemi: 'Geist_600SemiBold',
  mono: 'GeistMono_400Regular',
  monoMedium: 'GeistMono_500Medium',
} as const;

/** The bottom tab bar, above the system navigation inset. */
export const TAB_BAR_HEIGHT = 84;
