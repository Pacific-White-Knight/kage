import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { colors, fonts } from '@/theme';

/** The design's toast (bottom centre, 3.5 s, optional Undo). Rendered above everything. */
interface IToast {
  text: string;
  undo?: () => void;
}

interface IToastContext {
  flash: (text: string, undo?: () => void) => void;
  setTop: (top: boolean) => void;
}

const ToastContext = createContext<IToastContext | null>(null);

export const ToastProvider = ({ children }: { children: ReactNode }) => {
  const insets = useSafeAreaInsets();
  const [toast, setToast] = useState<IToast | null>(null);
  // The player keeps its bottom row clear: its toasts show at the top.
  const [top, setTop] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flash = useCallback((text: string, undo?: () => void) => {
    if (timer.current) clearTimeout(timer.current);
    setToast({ text, undo });
    timer.current = setTimeout(() => setToast(null), 3500);
  }, []);
  const value = useMemo(() => ({ flash, setTop }), [flash]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      {toast ? (
        <View pointerEvents="box-none" style={[styles.wrap, top ? { top: 32 } : { bottom: 100 + insets.bottom }]}>
          <View style={styles.toast}>
            <Text style={styles.text}>{toast.text}</Text>
            {toast.undo ? (
              <Pressable
                onPress={() => {
                  const undo = toast.undo;
                  if (timer.current) clearTimeout(timer.current);
                  setToast(null);
                  undo?.();
                }}
                hitSlop={6}
              >
                <Text style={styles.undo}>Undo</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : null}
    </ToastContext.Provider>
  );
};

/** flash('Removed …', () => restore()) */
export const useToast = () => {
  const context = useContext(ToastContext);
  if (!context) throw new Error('useToast must be inside ToastProvider');
  return context.flash;
};

/** While the calling screen is mounted, toasts show at the top (the player's controls fill the bottom). */
export const useToastsAtTop = () => {
  const context = useContext(ToastContext);
  if (!context) throw new Error('useToastsAtTop must be inside ToastProvider');
  const { setTop } = context;
  useEffect(() => {
    setTop(true);
    return () => setTop(false);
  }, [setTop]);
};

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  toast: {
    flexDirection: 'row', alignItems: 'center', gap: 16, paddingVertical: 12, paddingLeft: 18, paddingRight: 14, maxWidth: '80%',
    borderRadius: 12, backgroundColor: colors.surface2, borderWidth: 1, borderColor: colors.line,
    elevation: 16, shadowColor: '#000', shadowOpacity: 0.6, shadowRadius: 20, shadowOffset: { width: 0, height: 16 },
  },
  text: { fontFamily: fonts.ui, fontSize: 14, color: colors.text1, flexShrink: 1 },
  undo: { fontFamily: fonts.uiMedium, fontSize: 14, color: colors.accent, paddingVertical: 6, paddingHorizontal: 8 },
});
