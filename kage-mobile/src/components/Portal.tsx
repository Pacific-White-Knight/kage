import { createContext, ReactNode, useContext, useEffect, useId, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

/**
 * Renders children above the whole app (tab bar and player included), while they stay part of the
 * caller's tree for state: a sheet's checkboxes update live as the caller's state changes.
 * PortalProvider goes in the root layout, after the navigator.
 */
interface IPortalContext {
  set: (key: string, node: ReactNode | null) => void;
}

const PortalContext = createContext<IPortalContext | null>(null);

export const PortalProvider = ({ children }: { children: ReactNode }) => {
  const [nodes, setNodes] = useState<Record<string, ReactNode>>({});
  const value = useMemo<IPortalContext>(() => ({
    set: (key, node) => setNodes((current) => {
      if (node == null) {
        if (!(key in current)) return current;
        const next = { ...current };
        delete next[key];
        return next;
      }
      return { ...current, [key]: node };
    }),
  }), []);
  const keys = Object.keys(nodes);
  return (
    <PortalContext.Provider value={value}>
      {children}
      {keys.length ? (
        <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
          {keys.map((key) => <View key={key} style={StyleSheet.absoluteFill} pointerEvents="box-none">{nodes[key]}</View>)}
        </View>
      ) : null}
    </PortalContext.Provider>
  );
};

/** Its children render in the PortalProvider's layer, above everything. */
export const Portal = ({ children }: { children: ReactNode }) => {
  const context = useContext(PortalContext);
  if (!context) throw new Error('Portal must be inside PortalProvider');
  const key = useId();
  const { set } = context;
  useEffect(() => {
    set(key, children);
  });
  useEffect(() => () => set(key, null), [key, set]);
  return null;
};
